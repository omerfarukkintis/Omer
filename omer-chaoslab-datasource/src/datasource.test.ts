import { DataQueryRequest, DataSourceInstanceSettings, LoadingState } from '@grafana/data';
import { firstValueFrom, take, toArray } from 'rxjs';
import { DataSource } from './datasource';
import { ChaosDataSourceOptions, ChaosQuery } from './types';

jest.mock('@grafana/runtime', () => ({
  getTemplateSrv: () => ({
    replace: (value: string) =>
      value.replace('$system', 'rossler').replace('$param', '5.7'),
  }),
}));

function makeSettings(overrides: Partial<ChaosDataSourceOptions> = {}): DataSourceInstanceSettings<ChaosDataSourceOptions> {
  return {
    id: 1,
    uid: 'chaoslab-ds',
    type: 'omer-chaoslab-datasource',
    name: 'ChaosLab Math Stream',
    meta: {} as any,
    access: 'direct',
    readOnly: false,
    jsonData: {
      httpUrl: 'http://127.0.0.1:4100',
      wsUrl: 'ws://127.0.0.1:4100/ws',
      allowLocalFallback: false,
      ...overrides,
    },
  };
}

function makeRequest(target: Partial<ChaosQuery>): DataQueryRequest<ChaosQuery> {
  return {
    requestId: 'req-1',
    interval: '1s',
    intervalMs: 1000,
    range: {} as any,
    scopedVars: {},
    timezone: 'browser',
    app: 'dashboard',
    startTime: Date.now(),
    targets: [
      {
        refId: 'A',
        mode: 'local',
        system: 'lorenz',
        param: '28',
        noise: 0.05,
        points: 80,
        intervalMs: 150,
        format: 'timeseries',
        autoShift: false,
        ...target,
      },
    ],
  };
}

describe('ChaosLab DataSource', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('interpolates Grafana template variables in system and param', () => {
    const ds = new DataSource(makeSettings());
    const resolved = ds.resolveQuery({
      refId: 'A',
      mode: 'rest',
      system: '$system',
      param: '$param',
      noise: 0.1,
      points: 120,
      intervalMs: 200,
      format: 'timeseries',
      autoShift: false,
    });
    expect(resolved.system).toBe('rossler');
    expect(resolved.param).toBe('5.7');
  });

  it('produces valid time-series and table DataFrames in local mode', async () => {
    const ds = new DataSource(makeSettings());
    const tsResp = await firstValueFrom(ds.query(makeRequest({ mode: 'local', format: 'timeseries', points: 60 })));
    expect(tsResp.state).toBe(LoadingState.Done);
    expect(tsResp.data).toHaveLength(1);
    expect(tsResp.data[0].length).toBe(60);
    expect(tsResp.data[0].fields.map((f: any) => f.name)).toContain('x');

    const tblResp = await firstValueFrom(ds.query(makeRequest({ mode: 'local', format: 'table', points: 45 })));
    expect(tblResp.data[0].fields.map((f: any) => f.name)).toEqual(
      expect.arrayContaining(['Step', 'System', 'x', 'Energy'])
    );
  });

  it('returns LoadingState.Error when REST API fails and fallback is disabled', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as any;
    const ds = new DataSource(makeSettings({ allowLocalFallback: false }));

    const resp = await firstValueFrom(ds.query(makeRequest({ mode: 'rest' })));
    expect(resp.state).toBe(LoadingState.Error);
    expect(resp.error?.message).toContain('ECONNREFUSED');
  });

  it('streams snapshot and live ticks over WebSocket and cleans up on unsubscribe', async () => {
    const closeMock = jest.fn();
    let wsInstance: any = null;

    class MockWebSocket {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 1;
      onmessage: ((ev: any) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      url: string;
      close = closeMock;
      constructor(url: string) {
        this.url = url;
        wsInstance = this;
      }
    }
    (global as any).WebSocket = MockWebSocket;

    const ds = new DataSource(makeSettings({ allowLocalFallback: false }));
    const emissionsPromise = firstValueFrom(
      ds.query(makeRequest({ mode: 'websocket', system: 'lorenz', points: 50 })).pipe(take(2), toArray())
    );

    wsInstance.onmessage({
      data: JSON.stringify({
        type: 'snapshot',
        points: [
          { ts: 1000, step: 1, system: 'lorenz', param: 28, x: 1, y: 2, z: 3, speed: 5, energy: 7, shocked: false },
          { ts: 1200, step: 2, system: 'lorenz', param: 28, x: 1.5, y: 2.2, z: 3.1, speed: 6, energy: 8, shocked: false },
        ],
      }),
    });

    wsInstance.onmessage({
      data: JSON.stringify({
        type: 'tick',
        point: { ts: 1400, step: 3, system: 'lorenz', param: 28, x: 2.1, y: 2.5, z: 3.4, speed: 7, energy: 9, shocked: true },
      }),
    });

    const emissions = await emissionsPromise;
    expect(emissions).toHaveLength(2);
    expect(emissions[0].state).toBe(LoadingState.Streaming);
    expect(emissions[1].data[0].length).toBe(3);
    expect(closeMock).toHaveBeenCalledTimes(1);
  });

  it('checks /api/health in testDatasource', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'ok', systems: ['lorenz', 'rossler'] }),
    }) as any;

    const ds = new DataSource(makeSettings());
    const result = await ds.testDatasource();
    expect(result.status).toBe('success');
    expect(result.message).toContain('lorenz');
  });
});
