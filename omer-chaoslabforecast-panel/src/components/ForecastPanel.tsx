import React, { useCallback, useMemo, useState } from 'react';
import { DataFrame, Field, FieldType, LoadingState, PanelProps } from '@grafana/data';
import { useTheme2 } from '@grafana/ui';
import { detectResidualDrift, DriftEvent } from '../ai/drift';
import { runEsnAnalysis } from '../ai/esn';
import { AccentTheme, DEFAULT_FORECAST_OPTIONS, ForecastPanelOptions } from '../types';

type Props = PanelProps<ForecastPanelOptions>;

interface Palette {
  observed: string;
  esn: string;
  band: string;
  ar: string;
  drift: string;
}

const PALETTES: Record<AccentTheme, Palette> = {
  ocean: {
    observed: '#5794F2',
    esn: '#73BF69',
    band: 'rgba(115, 191, 105, 0.20)',
    ar: '#FF9830',
    drift: '#F2495C',
  },
  emerald: {
    observed: '#37872D',
    esn: '#56A64B',
    band: 'rgba(86, 166, 75, 0.22)',
    ar: '#5794F2',
    drift: '#E02F44',
  },
  amber: {
    observed: '#FADE2A',
    esn: '#FF9830',
    band: 'rgba(255, 152, 48, 0.22)',
    ar: '#5794F2',
    drift: '#F2495C',
  },
  violet: {
    observed: '#B877D9',
    esn: '#73BF69',
    band: 'rgba(184, 119, 217, 0.20)',
    ar: '#FADE2A',
    drift: '#F2495C',
  },
};

interface ExtractedSeries {
  times: number[];
  values: number[];
  numericFields: string[];
  activeField: string;
  seriesName: string;
  transport: string;
  httpUrl?: string;
  referenceLyapunov?: number;
}

function getNumericFields(frame?: DataFrame): Field[] {
  if (!frame) {
    return [];
  }
  return frame.fields.filter(
    (f) => f.type === FieldType.number && f.name.toLowerCase() !== 'shocked' && f.name.toLowerCase() !== 'step'
  );
}

function extractSeries(series: DataFrame[], preferredField: string): ExtractedSeries {
  const frame = series.find((f) => f.length > 0 && getNumericFields(f).length > 0);
  if (!frame) {
    return {
      times: [],
      values: [],
      numericFields: [],
      activeField: '',
      seriesName: 'No series',
      transport: 'none',
    };
  }

  const numFields = getNumericFields(frame);
  const names = numFields.map((f) => f.name);
  const chosen =
    numFields.find((f) => f.name === preferredField) ||
    numFields.find((f) => f.name === 'x') ||
    numFields[0];

  const timeField = frame.fields.find((f) => f.type === FieldType.time);
  const rawVals = chosen.values;
  const rawTimes = timeField?.values;
  const len = frame.length;
  const baseTime = Date.now() - len * 200;

  const times: number[] = [];
  const values: number[] = [];
  for (let i = 0; i < len; i++) {
    const v = Number(rawVals[i]);
    if (!Number.isFinite(v)) {
      continue;
    }
    const t = rawTimes ? Number(rawTimes[i]) : baseTime + i * 200;
    times.push(Number.isFinite(t) ? t : baseTime + i * 200);
    values.push(v);
  }

  const custom = (frame.meta?.custom || {}) as Record<string, unknown>;
  const transport = typeof custom.transport === 'string' ? custom.transport : 'grafana';

  return {
    times,
    values,
    numericFields: names,
    activeField: chosen.name,
    seriesName: frame.name || chosen.name,
    transport,
    httpUrl: typeof custom.httpUrl === 'string' ? custom.httpUrl : undefined,
    referenceLyapunov: typeof custom.referenceLyapunov === 'number' ? custom.referenceLyapunov : undefined,
  };
}

function fmtNum(n: number | null | undefined, digits = 3): string {
  if (n === null || n === undefined || !Number.isFinite(n)) {
    return '—';
  }
  return n.toFixed(digits);
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) {
    return String(ts);
  }
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export const ForecastPanel: React.FC<Props> = ({ options, data, width, height }) => {
  const theme = useTheme2();
  const opts: ForecastPanelOptions = { ...DEFAULT_FORECAST_OPTIONS, ...options };
  const palette = PALETTES[opts.accentTheme] || PALETTES.ocean;

  const [selectedField, setSelectedField] = useState<string>('x');
  const [frozenSeries, setFrozenSeries] = useState<ExtractedSeries | null>(null);
  const [seedBump, setSeedBump] = useState<number>(0);
  const [shockNotice, setShockNotice] = useState<string>('');
  const [selectedDrift, setSelectedDrift] = useState<DriftEvent | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const liveSeries = useMemo(() => extractSeries(data.series, selectedField), [data.series, selectedField]);
  const paused = frozenSeries !== null;
  const activeSeries = frozenSeries ?? liveSeries;

  const analysis = useMemo(
    () =>
      runEsnAnalysis(activeSeries.times, activeSeries.values, {
        reservoirSize: opts.reservoirSize,
        spectralRadius: opts.spectralRadius,
        leakRate: opts.leakRate,
        ridgeLambda: opts.ridgeLambda,
        forecastHorizon: opts.forecastHorizon,
        conformalConfidence: opts.conformalConfidence,
        seed: 23301 + seedBump * 97,
      }),
    [
      activeSeries.times,
      activeSeries.values,
      opts.reservoirSize,
      opts.spectralRadius,
      opts.leakRate,
      opts.ridgeLambda,
      opts.forecastHorizon,
      opts.conformalConfidence,
      seedBump,
    ]
  );

  const driftEvents = useMemo(
    () =>
      analysis.ready
        ? detectResidualDrift(
            activeSeries.times,
            activeSeries.values,
            analysis.fitted,
            analysis.residuals,
            opts.driftSensitivity
          )
        : [],
    [analysis, activeSeries.times, activeSeries.values, opts.driftSensitivity]
  );

  const isStreaming = data.state === LoadingState.Streaming;
  const hasError = data.state === LoadingState.Error;
  const isCompact = width < 420 || height < 260;
  const isMedium = width < 760;

  const handleInjectShock = async () => {
    if (!activeSeries.httpUrl) {
      return;
    }
    try {
      const resp = await fetch(`${activeSeries.httpUrl}/api/shock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ magnitude: 6.5 }),
      });
      if (resp.ok) {
        setShockNotice('Perturbation injected');
        setTimeout(() => setShockNotice(''), 2200);
      }
    } catch {
      setShockNotice('Server unreachable');
      setTimeout(() => setShockNotice(''), 2200);
    }
  };

  const handleExportCsv = () => {
    const lines = ['kind,index,timestamp,observed,esn_pred,ar_pred,lower_bound,upper_bound'];
    for (let i = 0; i < activeSeries.values.length; i++) {
      lines.push(
        [
          'history',
          i,
          activeSeries.times[i],
          activeSeries.values[i],
          analysis.fitted[i] ?? '',
          analysis.arFitted[i] ?? '',
          '',
          '',
        ].join(',')
      );
    }
    for (const step of analysis.forecast) {
      lines.push(
        [
          'forecast',
          activeSeries.values.length + step.step - 1,
          step.time,
          '',
          step.esn.toFixed(5),
          step.ar.toFixed(5),
          step.lower.toFixed(5),
          step.upper.toFixed(5),
        ].join(',')
      );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chaoslab-${activeSeries.activeField || 'series'}-esn.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const headerH = isCompact ? 32 : 36;
  const footerH = isMedium ? 44 : 38;
  const drawerH = selectedDrift ? 32 : 0;
  const chartW = Math.max(160, width - 16);
  const chartH = Math.max(100, height - headerH - footerH - drawerH - 12);

  const pad = { top: 14, right: 16, bottom: 22, left: 46 };
  const plotW = Math.max(40, chartW - pad.left - pad.right);
  const plotH = Math.max(40, chartH - pad.top - pad.bottom);

  const obsLen = activeSeries.values.length;
  const totalSlots = Math.max(2, obsLen + analysis.forecast.length);

  const { yMin, yMax } = useMemo(() => {
    const nums: number[] = [...activeSeries.values];
    for (const f of analysis.forecast) {
      nums.push(f.esn);
      if (opts.showConformalBand) {
        nums.push(f.lower, f.upper);
      }
      if (opts.showArBaseline) {
        nums.push(f.ar);
      }
    }
    if (nums.length === 0) {
      return { yMin: -1, yMax: 1 };
    }
    let min = Math.min(...nums);
    let max = Math.max(...nums);
    const span = max - min;
    const margin = span > 1e-6 ? span * 0.12 : 1;
    min -= margin;
    max += margin;
    return { yMin: min, yMax: max };
  }, [activeSeries.values, analysis.forecast, opts.showConformalBand, opts.showArBaseline]);

  const xScale = useCallback(
    (idx: number) => pad.left + (idx / Math.max(1, totalSlots - 1)) * plotW,
    [pad.left, totalSlots, plotW]
  );
  const yScale = useCallback(
    (val: number) => pad.top + (1 - (val - yMin) / Math.max(1e-9, yMax - yMin)) * plotH,
    [pad.top, yMin, yMax, plotH]
  );

  const observedPath = useMemo(() => {
    if (obsLen === 0) {
      return '';
    }
    return activeSeries.values
      .map((v, i) => `${i === 0 ? 'M' : 'L'}${xScale(i).toFixed(1)},${yScale(v).toFixed(1)}`)
      .join(' ');
  }, [activeSeries.values, obsLen, xScale, yScale]);

  const esnHistoryPath = useMemo(() => {
    const parts: string[] = [];
    for (let i = 0; i < analysis.fitted.length; i++) {
      const v = analysis.fitted[i];
      if (v === null || !Number.isFinite(v)) {
        continue;
      }
      parts.push(`${parts.length === 0 ? 'M' : 'L'}${xScale(i).toFixed(1)},${yScale(v).toFixed(1)}`);
    }
    return parts.join(' ');
  }, [analysis.fitted, xScale, yScale]);

  const esnForecastPath = useMemo(() => {
    if (!analysis.ready || analysis.forecast.length === 0 || obsLen === 0) {
      return '';
    }
    const start = `M${xScale(obsLen - 1).toFixed(1)},${yScale(activeSeries.values[obsLen - 1]).toFixed(1)}`;
    const rest = analysis.forecast
      .map((f, k) => `L${xScale(obsLen + k).toFixed(1)},${yScale(f.esn).toFixed(1)}`)
      .join(' ');
    return `${start} ${rest}`;
  }, [analysis, activeSeries.values, obsLen, xScale, yScale]);

  const arForecastPath = useMemo(() => {
    if (!analysis.ready || !opts.showArBaseline || analysis.forecast.length === 0 || obsLen === 0) {
      return '';
    }
    const start = `M${xScale(obsLen - 1).toFixed(1)},${yScale(activeSeries.values[obsLen - 1]).toFixed(1)}`;
    const rest = analysis.forecast
      .map((f, k) => `L${xScale(obsLen + k).toFixed(1)},${yScale(f.ar).toFixed(1)}`)
      .join(' ');
    return `${start} ${rest}`;
  }, [analysis, opts.showArBaseline, activeSeries.values, obsLen, xScale, yScale]);

  const conformalPolygon = useMemo(() => {
    if (!analysis.ready || !opts.showConformalBand || analysis.forecast.length === 0 || obsLen === 0) {
      return '';
    }
    const anchorX = xScale(obsLen - 1).toFixed(1);
    const anchorY = yScale(activeSeries.values[obsLen - 1]).toFixed(1);
    const upper = analysis.forecast.map((f, k) => `${xScale(obsLen + k).toFixed(1)},${yScale(f.upper).toFixed(1)}`);
    const lower = [...analysis.forecast]
      .reverse()
      .map((f, revIdx) => {
        const k = analysis.forecast.length - 1 - revIdx;
        return `${xScale(obsLen + k).toFixed(1)},${yScale(f.lower).toFixed(1)}`;
      });
    return [`${anchorX},${anchorY}`, ...upper, ...lower].join(' ');
  }, [analysis, opts.showConformalBand, activeSeries.values, obsLen, xScale, yScale]);

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left - pad.left;
    if (relX < 0 || relX > plotW) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.round((relX / plotW) * (totalSlots - 1));
    setHoverIdx(Math.max(0, Math.min(totalSlots - 1, idx)));
  };

  const hoverInfo = useMemo(() => {
    if (hoverIdx === null || obsLen === 0) {
      return null;
    }
    if (hoverIdx < obsLen) {
      return {
        isForecast: false,
        x: xScale(hoverIdx),
        y: yScale(activeSeries.values[hoverIdx]),
        time: activeSeries.times[hoverIdx],
        observed: activeSeries.values[hoverIdx],
        esn: analysis.fitted[hoverIdx],
        ar: analysis.arFitted[hoverIdx],
        residual: analysis.residuals[hoverIdx],
      };
    }
    const step = analysis.forecast[hoverIdx - obsLen];
    if (!step) {
      return null;
    }
    return {
      isForecast: true,
      x: xScale(hoverIdx),
      y: yScale(step.esn),
      time: step.time,
      stepNum: step.step,
      esn: step.esn,
      ar: step.ar,
      lower: step.lower,
      upper: step.upper,
    };
  }, [hoverIdx, obsLen, activeSeries, analysis, xScale, yScale]);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
    const val = yMin + (1 - frac) * (yMax - yMin);
    return { val, y: pad.top + frac * plotH };
  });

  const transportBadge =
    activeSeries.transport === 'websocket'
      ? isStreaming
        ? 'WS LIVE'
        : 'WS'
      : activeSeries.transport === 'rest'
        ? 'REST'
        : activeSeries.transport === 'local'
          ? 'LOCAL RK4'
          : 'GRAFANA DS';

  const borderCol = theme.colors.border.weak;
  const mutedText = theme.colors.text.secondary;
  const panelBg = theme.colors.background.primary;
  const cardBg = theme.colors.background.secondary;

  const btnStyle: React.CSSProperties = {
    background: cardBg,
    color: theme.colors.text.primary,
    border: `1px solid ${borderCol}`,
    borderRadius: 4,
    padding: '2px 7px',
    fontSize: 11,
    cursor: 'pointer',
    lineHeight: '18px',
  };

  return (
    <div
      style={{
        width,
        height,
        display: 'flex',
        flexDirection: 'column',
        padding: '6px 8px',
        boxSizing: 'border-box',
        background: panelBg,
        color: theme.colors.text.primary,
        fontFamily: theme.typography.fontFamily,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          height: headerH,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          borderBottom: `1px solid ${borderCol}`,
          paddingBottom: 4,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '1px 6px',
              borderRadius: 3,
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: 0.4,
              background:
                activeSeries.transport === 'websocket' ? 'rgba(115, 191, 105, 0.18)' : 'rgba(87, 148, 242, 0.16)',
              color: activeSeries.transport === 'websocket' ? '#73BF69' : '#5794F2',
              flexShrink: 0,
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: activeSeries.transport === 'websocket' ? '#73BF69' : '#5794F2',
              }}
            />
            {transportBadge}
          </span>
          <span
            style={{
              fontSize: 12,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
            title={activeSeries.seriesName}
          >
            {activeSeries.seriesName}
          </span>
          {!isCompact && (
            <span style={{ fontSize: 11, color: mutedText, flexShrink: 0 }}>
              ESN(N={opts.reservoirSize}, ρ={opts.spectralRadius})
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
          {activeSeries.numericFields.length > 1 && (
            <select
              aria-label="Target field"
              value={activeSeries.activeField}
              onChange={(e) => setSelectedField(e.target.value)}
              style={{ ...btnStyle, width: 'auto', maxWidth: 82, padding: '2px 6px' }}
            >
              {activeSeries.numericFields.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            style={btnStyle}
            onClick={() => setFrozenSeries((prev) => (prev ? null : liveSeries))}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
          {!isCompact && (
            <button type="button" style={btnStyle} onClick={() => setSeedBump((s) => s + 1)}>
              Reseed
            </button>
          )}
          {activeSeries.httpUrl && activeSeries.transport === 'websocket' && (
            <button
              type="button"
              style={{ ...btnStyle, borderColor: palette.drift, color: palette.drift }}
              onClick={handleInjectShock}
            >
              {shockNotice || 'Inject Shock'}
            </button>
          )}
          {!isCompact && analysis.ready && (
            <button type="button" style={btnStyle} onClick={handleExportCsv}>
              CSV
            </button>
          )}
        </div>
      </div>

      <div style={{ flex: 1, position: 'relative', minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {hasError ? (
          <div style={{ fontSize: 12, color: theme.colors.error.text, textAlign: 'center', padding: 12 }}>
            Data source error: {data.errors?.[0]?.message || 'Unable to load series.'}
          </div>
        ) : !analysis.ready ? (
          <div style={{ fontSize: 12, color: mutedText, textAlign: 'center', padding: 12 }}>
            {analysis.reason || 'Waiting for numeric time-series data...'}
          </div>
        ) : (
          <>
            <svg
              width={chartW}
              height={chartH}
              onMouseMove={handleMouseMove}
              onMouseLeave={() => setHoverIdx(null)}
              style={{ display: 'block', userSelect: 'none' }}
            >
              {yTicks.map((t, i) => (
                <g key={i}>
                  <line
                    x1={pad.left}
                    x2={pad.left + plotW}
                    y1={t.y}
                    y2={t.y}
                    stroke={borderCol}
                    strokeWidth={1}
                    strokeDasharray="2 3"
                  />
                  <text
                    x={pad.left - 6}
                    y={t.y + 3}
                    textAnchor="end"
                    fontSize={10}
                    fill={mutedText}
                  >
                    {t.val.toFixed(1)}
                  </text>
                </g>
              ))}

              {/* Forecast zone highlight */}
              <rect
                x={xScale(obsLen - 1)}
                y={pad.top}
                width={Math.max(0, pad.left + plotW - xScale(obsLen - 1))}
                height={plotH}
                fill={theme.isDark ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.025)'}
              />

              {/* Split-conformal prediction cone */}
              {conformalPolygon && <polygon points={conformalPolygon} fill={palette.band} />}

              {/* Vertical NOW boundary */}
              <line
                x1={xScale(obsLen - 1)}
                x2={xScale(obsLen - 1)}
                y1={pad.top}
                y2={pad.top + plotH}
                stroke={mutedText}
                strokeWidth={1}
                strokeDasharray="4 3"
              />
              <text
                x={pad.left + plotW - 2}
                y={pad.top + 10}
                textAnchor="end"
                fontSize={9}
                fill={mutedText}
              >
                Forecast (+{analysis.forecast.length})
              </text>

              {/* Drift / shock clickable markers */}
              {driftEvents.map((ev) => {
                const cx = xScale(ev.index);
                const cy = yScale(ev.value);
                const isSel = selectedDrift?.index === ev.index;
                return (
                  <g
                    key={ev.index}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedDrift(isSel ? null : ev)}
                  >
                    <line
                      x1={cx}
                      x2={cx}
                      y1={pad.top}
                      y2={pad.top + plotH}
                      stroke={palette.drift}
                      strokeWidth={isSel ? 1.8 : 1}
                      strokeOpacity={isSel ? 0.9 : 0.42}
                      strokeDasharray="2 2"
                    />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isSel ? 5 : 3.6}
                      fill={palette.drift}
                      stroke={panelBg}
                      strokeWidth={1.2}
                    />
                  </g>
                );
              })}

              {/* 1-step ESN historical fit */}
              {esnHistoryPath && (
                <path
                  d={esnHistoryPath}
                  fill="none"
                  stroke={palette.esn}
                  strokeWidth={1.1}
                  strokeOpacity={0.45}
                />
              )}

              {/* Observed Grafana time series */}
              <path d={observedPath} fill="none" stroke={palette.observed} strokeWidth={1.9} />

              {/* Linear AR(6) baseline forecast */}
              {arForecastPath && (
                <path
                  d={arForecastPath}
                  fill="none"
                  stroke={palette.ar}
                  strokeWidth={1.4}
                  strokeDasharray="5 3"
                />
              )}

              {/* Autonomous ESN multi-step forecast */}
              <path d={esnForecastPath} fill="none" stroke={palette.esn} strokeWidth={2.2} />

              {/* Hover crosshair */}
              {hoverInfo && (
                <g>
                  <line
                    x1={hoverInfo.x}
                    x2={hoverInfo.x}
                    y1={pad.top}
                    y2={pad.top + plotH}
                    stroke={theme.colors.text.primary}
                    strokeOpacity={0.35}
                    strokeWidth={1}
                  />
                  <circle
                    cx={hoverInfo.x}
                    cy={hoverInfo.y}
                    r={4}
                    fill={hoverInfo.isForecast ? palette.esn : palette.observed}
                    stroke={panelBg}
                    strokeWidth={1.5}
                  />
                </g>
              )}

              {/* X-axis endpoints */}
              <text x={pad.left} y={chartH - 5} fontSize={10} fill={mutedText}>
                {fmtTime(activeSeries.times[0])}
              </text>
              {analysis.forecast.length > 0 && (
                <text x={pad.left + plotW} y={chartH - 5} textAnchor="end" fontSize={10} fill={mutedText}>
                  {fmtTime(analysis.forecast[analysis.forecast.length - 1].time)}
                </text>
              )}

              {/* Compact legend */}
              <g transform={`translate(${pad.left + 8}, ${pad.top + 2})`}>
                <rect x={0} y={2} width={10} height={3} fill={palette.observed} />
                <text x={14} y={7} fontSize={10} fill={mutedText}>
                  Observed
                </text>
                <rect x={76} y={2} width={10} height={3} fill={palette.esn} />
                <text x={90} y={7} fontSize={10} fill={mutedText}>
                  ESN Forecast
                </text>
                {opts.showArBaseline && !isCompact && (
                  <>
                    <line x1={170} y1={3.5} x2={182} y2={3.5} stroke={palette.ar} strokeWidth={1.6} strokeDasharray="4 2" />
                    <text x={186} y={7} fontSize={10} fill={mutedText}>
                      AR(6) Baseline
                    </text>
                  </>
                )}
              </g>
            </svg>

            {hoverInfo && (
              <div
                style={{
                  position: 'absolute',
                  top: 12,
                  left: hoverInfo.x > chartW * 0.58 ? 54 : Math.min(chartW - 185, hoverInfo.x + 12),
                  background: cardBg,
                  border: `1px solid ${borderCol}`,
                  borderRadius: 4,
                  padding: '5px 8px',
                  fontSize: 11,
                  pointerEvents: 'none',
                  boxShadow: theme.shadows.z2,
                  minWidth: 155,
                }}
              >
                <div style={{ fontWeight: 600, marginBottom: 2 }}>
                  {hoverInfo.isForecast ? `Forecast +${hoverInfo.stepNum}` : fmtTime(hoverInfo.time)}
                </div>
                {!hoverInfo.isForecast ? (
                  <>
                    <div>Observed: {fmtNum(hoverInfo.observed)}</div>
                    <div style={{ color: palette.esn }}>ESN 1-step: {fmtNum(hoverInfo.esn)}</div>
                    {opts.showArBaseline && <div style={{ color: palette.ar }}>AR(6): {fmtNum(hoverInfo.ar)}</div>}
                    <div style={{ color: mutedText }}>Residual: {fmtNum(hoverInfo.residual)}</div>
                  </>
                ) : (
                  <>
                    <div style={{ color: palette.esn }}>ESN: {fmtNum(hoverInfo.esn)}</div>
                    {opts.showArBaseline && <div style={{ color: palette.ar }}>AR(6): {fmtNum(hoverInfo.ar)}</div>}
                    {opts.showConformalBand && (
                      <div style={{ color: mutedText }}>
                        {Math.round(opts.conformalConfidence * 100)}% Band: [{fmtNum(hoverInfo.lower, 2)},{' '}
                        {fmtNum(hoverInfo.upper, 2)}]
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {selectedDrift && (
        <div
          style={{
            height: drawerH,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'rgba(242, 73, 92, 0.12)',
            border: `1px solid ${palette.drift}`,
            borderRadius: 4,
            padding: '0 8px',
            fontSize: 11,
            marginBottom: 4,
            flexShrink: 0,
          }}
        >
          <span>
            <strong>{selectedDrift.kind === 'shock' ? 'Shock' : 'Regime Drift'}</strong> @ {fmtTime(selectedDrift.time)}
            {' · '}obs={fmtNum(selectedDrift.value, 2)} vs pred={fmtNum(selectedDrift.predicted, 2)}
            {' · '}z={selectedDrift.zScore} · PH={selectedDrift.phScore}
          </span>
          <button type="button" style={btnStyle} onClick={() => setSelectedDrift(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div
        style={{
          height: footerH,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 2,
          borderTop: `1px solid ${borderCol}`,
          paddingTop: 3,
          fontSize: 10.5,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: isMedium ? 8 : 12 }}>
            <span>
              <span style={{ color: mutedText }}>ESN RMSE: </span>
              <strong>{analysis.ready ? fmtNum(analysis.metrics.esnRmse, 3) : '—'}</strong>
              {analysis.ready && !isMedium && (
                <span style={{ color: analysis.metrics.skillVsNaive >= 0 ? '#73BF69' : palette.drift, marginLeft: 4 }}>
                  ({analysis.metrics.skillVsNaive >= 0 ? '+' : ''}
                  {Math.round(analysis.metrics.skillVsNaive * 100)}% vs Naive)
                </span>
              )}
            </span>
            {!isCompact && (
              <span>
                <span style={{ color: mutedText }}>AR(6): </span>
                <strong>{analysis.ready ? fmtNum(analysis.metrics.arRmse, 3) : '—'}</strong>
              </span>
            )}
            <span>
              <span style={{ color: mutedText }}>Cov: </span>
              <strong>
                {analysis.ready
                  ? `${Math.round(analysis.metrics.conformalCoverage * 100)}%/${Math.round(opts.conformalConfidence * 100)}%`
                  : '—'}
              </strong>
            </span>
            <span>
              <span style={{ color: mutedText }}>VPT: </span>
              <strong>{analysis.ready ? `${analysis.metrics.vptSteps}` : '—'}</strong>
            </span>
            <span>
              <span style={{ color: mutedText }}>Drift: </span>
              <strong style={{ color: driftEvents.length > 0 ? palette.drift : undefined }}>{driftEvents.length}</strong>
            </span>
          </div>
          {!isMedium && (
            <div style={{ fontSize: 10.5, fontWeight: 600, color: theme.colors.text.secondary, flexShrink: 0 }}>
              {opts.authorCredit}
            </div>
          )}
        </div>
        {isMedium && (
          <div style={{ fontSize: 10.5, fontWeight: 600, color: theme.colors.text.secondary, textAlign: 'right' }}>
            {opts.authorCredit}
          </div>
        )}
      </div>
    </div>
  );
};
