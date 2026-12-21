import {
  CoreApp,
  DataQueryRequest,
  DataQueryResponse,
  DataSourceApi,
  DataSourceInstanceSettings,
  LoadingState,
  ScopedVars,
} from '@grafana/data';
import { getTemplateSrv } from '@grafana/runtime';
import { merge, Observable, of } from 'rxjs';
import { appendPointToFrame, bifurcationToDataFrame, createStreamingFrame, trajectoryToDataFrame } from './frames';
import { generateLocalTrajectory, LocalSimulator, normalizeSystemId, SYSTEM_META } from './math/localSimulator';
import {
  BifurcationResponse,
  ChaosDataSourceOptions,
  ChaosQuery,
  DEFAULT_QUERY,
  TrajectoryPoint,
  TrajectoryResponse,
} from './types';

const DEFAULT_HTTP_URL = 'http://127.0.0.1:4100';
const DEFAULT_WS_URL = 'ws://127.0.0.1:4100/ws';

export class DataSource extends DataSourceApi<ChaosQuery, ChaosDataSourceOptions> {
  readonly httpUrl: string;
  readonly wsUrl: string;
  readonly allowLocalFallback: boolean;

  constructor(instanceSettings: DataSourceInstanceSettings<ChaosDataSourceOptions>) {
    super(instanceSettings);
    this.httpUrl = (instanceSettings.jsonData?.httpUrl || DEFAULT_HTTP_URL).replace(/\/+$/, '');
    this.wsUrl = instanceSettings.jsonData?.wsUrl || DEFAULT_WS_URL;
    this.allowLocalFallback = instanceSettings.jsonData?.allowLocalFallback ?? true;
  }

  getDefaultQuery(_app: CoreApp): Partial<ChaosQuery> {
    return DEFAULT_QUERY;
  }

  resolveQuery(raw: ChaosQuery, scopedVars?: ScopedVars): ChaosQuery {
    const merged: ChaosQuery = {
      ...DEFAULT_QUERY,
      ...raw,
    } as ChaosQuery;

    const tpl = getTemplateSrv();
    const system = tpl ? tpl.replace(merged.system || 'lorenz', scopedVars) : merged.system || 'lorenz';
    const param = tpl ? tpl.replace(String(merged.param ?? ''), scopedVars) : String(merged.param ?? '');

    return {
      ...merged,
      system: normalizeSystemId(system),
      param,
      noise: Number.isFinite(Number(merged.noise)) ? Math.max(0, Number(merged.noise)) : 0.05,
      points: Number.isFinite(Number(merged.points)) ? Math.max(40, Math.min(1000, Number(merged.points))) : 240,
      intervalMs: Number.isFinite(Number(merged.intervalMs))
        ? Math.max(80, Math.min(2000, Number(merged.intervalMs)))
        : 180,
    };
  }

  query(options: DataQueryRequest<ChaosQuery>): Observable<DataQueryResponse> {
    const activeTargets = options.targets.filter((t) => !t.hide);
    if (activeTargets.length === 0) {
      return of({ data: [], state: LoadingState.Done });
    }

    const streams = activeTargets.map((target) => {
      const resolved = this.resolveQuery(target, options.scopedVars);
      if (resolved.mode === 'websocket') {
        return this.queryWebSocket(resolved);
      }
      if (resolved.mode === 'bifurcation') {
        return this.queryBifurcation(resolved);
      }
      if (resolved.mode === 'local') {
        return this.queryLocal(resolved);
      }
      return this.queryRest(resolved);
    });

    return streams.length === 1 ? streams[0] : merge(...streams);
  }

  private parseParam(systemRaw: string, paramRaw: string): number {
    const sys = normalizeSystemId(systemRaw);
    const cleaned = (paramRaw || '').trim().toLowerCase();
    if (!cleaned || cleaned === 'auto') {
      return SYSTEM_META[sys].defaultParam;
    }
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : SYSTEM_META[sys].defaultParam;
  }

  private queryLocal(q: ChaosQuery): Observable<DataQueryResponse> {
    const param = this.parseParam(q.system, q.param);
    const res = generateLocalTrajectory(q.system, param, q.noise, q.points, q.intervalMs, q.autoShift);
    const frame = trajectoryToDataFrame(res, q.format, {
      refId: q.refId,
      transport: 'local',
      httpUrl: this.httpUrl,
    });
    return of({ data: [frame], state: LoadingState.Done });
  }

  private queryRest(q: ChaosQuery): Observable<DataQueryResponse> {
    return new Observable<DataQueryResponse>((subscriber) => {
      const controller = new AbortController();
      const param = this.parseParam(q.system, q.param);
      const qs = new URLSearchParams({
        system: q.system,
        param: String(param),
        noise: String(q.noise),
        steps: String(q.points),
        intervalMs: String(q.intervalMs),
        shiftStep: q.autoShift ? String(Math.floor(q.points * 0.65)) : '0',
      });

      fetch(`${this.httpUrl}/api/trajectory?${qs.toString()}`, { signal: controller.signal })
        .then(async (resp) => {
          if (!resp.ok) {
            const text = await resp.text();
            throw new Error(`HTTP ${resp.status}: ${text || resp.statusText}`);
          }
          const payload = (await resp.json()) as TrajectoryResponse;
          const frame = trajectoryToDataFrame(payload, q.format, {
            refId: q.refId,
            transport: 'rest',
            httpUrl: this.httpUrl,
          });
          subscriber.next({ data: [frame], state: LoadingState.Done });
          subscriber.complete();
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) {
            return;
          }
          const message = err instanceof Error ? err.message : 'Failed to reach ChaosLab REST API';
          if (this.allowLocalFallback) {
            const localRes = generateLocalTrajectory(q.system, param, q.noise, q.points, q.intervalMs, q.autoShift);
            const frame = trajectoryToDataFrame(localRes, q.format, {
              refId: q.refId,
              transport: 'local',
              httpUrl: this.httpUrl,
              notice: {
                severity: 'warning',
                text: `ChaosLab REST server unreachable (${message}); using local RK4 fallback.`,
              },
            });
            subscriber.next({ data: [frame], state: LoadingState.Done });
            subscriber.complete();
            return;
          }

          subscriber.next({
            data: [],
            state: LoadingState.Error,
            error: { message: `ChaosLab REST error: ${message}` },
          });
          subscriber.complete();
        });

      return () => controller.abort();
    });
  }

  private queryBifurcation(q: ChaosQuery): Observable<DataQueryResponse> {
    return new Observable<DataQueryResponse>((subscriber) => {
      const controller = new AbortController();
      const targetSys = q.system === 'lorenz' ? 'lorenz' : 'logistic';
      const qs = new URLSearchParams({
        system: targetSys,
        steps: String(Math.min(140, Math.max(40, Math.floor(q.points / 2)))),
      });

      fetch(`${this.httpUrl}/api/bifurcation?${qs.toString()}`, { signal: controller.signal })
        .then(async (resp) => {
          if (!resp.ok) {
            throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
          }
          const payload = (await resp.json()) as BifurcationResponse;
          const frame = bifurcationToDataFrame(payload, q.refId);
          subscriber.next({ data: [frame], state: LoadingState.Done });
          subscriber.complete();
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) {
            return;
          }
          const message = err instanceof Error ? err.message : 'Bifurcation API unreachable';
          subscriber.next({
            data: [],
            state: LoadingState.Error,
            error: { message: `Bifurcation query failed: ${message}` },
          });
          subscriber.complete();
        });

      return () => controller.abort();
    });
  }

  private queryWebSocket(q: ChaosQuery): Observable<DataQueryResponse> {
    return new Observable<DataQueryResponse>((subscriber) => {
      const sys = normalizeSystemId(q.system);
      const meta = SYSTEM_META[sys];
      const param = this.parseParam(sys, q.param);
      const streamKey = `chaoslab-${q.refId}-${sys}-${param}`;

      let fallbackTimer: ReturnType<typeof setInterval> | null = null;
      let closedByUnsubscribe = false;
      let receivedSnapshot = false;

      const startLocalStream = (reason: string) => {
        if (closedByUnsubscribe || fallbackTimer) {
          return;
        }
        const sim = new LocalSimulator(sys, param, q.noise, Date.now() % 100000);
        const frame = createStreamingFrame(q.points, {
          refId: q.refId,
          system: sys,
          label: meta.label,
          paramName: meta.paramName,
          param,
          referenceLyapunov: meta.referenceLyapunov,
          transport: 'local',
          httpUrl: this.httpUrl,
          notice: {
            severity: 'warning',
            text: `WebSocket (${this.wsUrl}) unavailable (${reason}); streaming via local RK4 fallback.`,
          },
        });

        const now = Date.now();
        const seedCount = Math.min(q.points, 180);
        for (let i = 0; i < seedCount; i++) {
          appendPointToFrame(frame, sim.next(now - (seedCount - i) * q.intervalMs));
        }
        subscriber.next({ data: [frame], state: LoadingState.Streaming, key: streamKey });

        let ticks = 0;
        fallbackTimer = setInterval(() => {
          ticks += 1;
          appendPointToFrame(frame, sim.next(Date.now(), q.autoShift && ticks % 90 === 0));
          subscriber.next({ data: [frame], state: LoadingState.Streaming, key: streamKey });
        }, q.intervalMs);
      };

      const qs = new URLSearchParams({
        system: sys,
        param: String(param),
        noise: String(q.noise),
        intervalMs: String(q.intervalMs),
        seedPoints: String(Math.min(q.points, 180)),
        autoShift: q.autoShift ? '1' : '0',
      });

      let socket: WebSocket | null = null;
      try {
        const sep = this.wsUrl.includes('?') ? '&' : '?';
        socket = new WebSocket(`${this.wsUrl}${sep}${qs.toString()}`);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'WebSocket constructor error';
        if (this.allowLocalFallback) {
          startLocalStream(reason);
        } else {
          subscriber.next({ data: [], state: LoadingState.Error, error: { message: reason } });
          subscriber.complete();
        }
        return () => {
          closedByUnsubscribe = true;
          if (fallbackTimer) {
            clearInterval(fallbackTimer);
          }
        };
      }

      const frame = createStreamingFrame(q.points, {
        refId: q.refId,
        system: sys,
        label: meta.label,
        paramName: meta.paramName,
        param,
        referenceLyapunov: meta.referenceLyapunov,
        transport: 'websocket',
        httpUrl: this.httpUrl,
      });

      socket.onmessage = (event: MessageEvent) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'snapshot' && Array.isArray(msg.points)) {
            receivedSnapshot = true;
            for (const pt of msg.points as TrajectoryPoint[]) {
              appendPointToFrame(frame, pt);
            }
            subscriber.next({ data: [frame], state: LoadingState.Streaming, key: streamKey });
          } else if (msg.type === 'tick' && msg.point) {
            appendPointToFrame(frame, msg.point as TrajectoryPoint);
            subscriber.next({ data: [frame], state: LoadingState.Streaming, key: streamKey });
          }
        } catch {
          // Ignore non-JSON frame payloads.
        }
      };

      socket.onerror = () => {
        if (closedByUnsubscribe) {
          return;
        }
        if (this.allowLocalFallback) {
          startLocalStream('connection error');
        } else {
          subscriber.next({
            data: [],
            state: LoadingState.Error,
            error: { message: `Unable to connect to WebSocket at ${this.wsUrl}` },
          });
          subscriber.complete();
        }
      };

      socket.onclose = () => {
        if (closedByUnsubscribe || fallbackTimer) {
          return;
        }
        if (!receivedSnapshot && this.allowLocalFallback) {
          startLocalStream('socket closed');
        } else if (!receivedSnapshot) {
          subscriber.next({
            data: [],
            state: LoadingState.Error,
            error: { message: `WebSocket closed before data arrived (${this.wsUrl})` },
          });
          subscriber.complete();
        }
      };

      return () => {
        closedByUnsubscribe = true;
        if (fallbackTimer) {
          clearInterval(fallbackTimer);
        }
        if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
          socket.close();
        }
      };
    });
  }

  async testDatasource() {
    try {
      const resp = await fetch(`${this.httpUrl}/api/health`);
      if (!resp.ok) {
        return {
          status: 'error',
          message: `Server responded with HTTP ${resp.status} at ${this.httpUrl}/api/health`,
        };
      }
      const data = await resp.json();
      const systems = Array.isArray(data.systems) ? data.systems.join(', ') : 'unknown';
      return {
        status: 'success',
        message: `Connected to ChaosLab server (${systems})`,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'network error';
      return {
        status: 'error',
        message: `Could not reach ${this.httpUrl}/api/health (${reason}). Start server/math-server.mjs or enable Local Fallback.`,
      };
    }
  }
}
