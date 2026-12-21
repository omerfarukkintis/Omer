import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LoadingState, PanelProps } from '@grafana/data';
import { useTheme2 } from '@grafana/ui';
import { buildPhaseTrajectory, projectPoint3D } from '../math/phase';
import { ColorByMode, DEFAULT_PHASE_OPTIONS, EmbeddingMode, PhasePanelOptions } from '../types';

type Props = PanelProps<PhasePanelOptions>;

function lerpColor(t: number, mode: ColorByMode): string {
  const c = Math.max(0, Math.min(1, t));
  if (mode === 'time') {
    const r = Math.round(55 + 195 * c);
    const g = Math.round(135 + 65 * (1 - Math.abs(c - 0.5) * 2));
    const b = Math.round(240 - 155 * c);
    return `rgb(${r},${g},${b})`;
  }
  if (mode === 'divergence') {
    const r = Math.round(80 + 170 * c);
    const g = Math.round(190 - 135 * c);
    const b = Math.round(125 - 60 * c);
    return `rgb(${r},${g},${b})`;
  }
  // Speed gradient: blue -> emerald -> amber
  const r = Math.round(70 + 185 * c);
  const g = Math.round(145 + 60 * Math.sin(c * Math.PI));
  const b = Math.round(240 - 190 * c);
  return `rgb(${r},${g},${b})`;
}

export const PhasePanel: React.FC<Props> = ({ options, data, width, height }) => {
  const theme = useTheme2();
  const opts: PhasePanelOptions = { ...DEFAULT_PHASE_OPTIONS, ...options };

  const [yaw, setYaw] = useState<number>(0.68);
  const [pitch, setPitch] = useState<number>(0.42);
  const [zoom, setZoom] = useState<number>(1.0);
  const [orbitOverride, setOrbitOverride] = useState<boolean | null>(null);
  const [modeOverride, setModeOverride] = useState<EmbeddingMode | null>(null);
  const [colorOverride, setColorOverride] = useState<ColorByMode | null>(null);
  const [hoverText, setHoverText] = useState<string>('');

  const orbiting = orbitOverride ?? opts.autoRotate;
  const activeMode = modeOverride ?? opts.embeddingMode;
  const activeColor = colorOverride ?? opts.colorBy;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const projectedRef = useRef<Array<{ x: number; y: number; idx: number }>>([]);

  useEffect(() => {
    if (!orbiting) {
      return;
    }
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.08, (now - last) / 1000);
      last = now;
      if (!dragRef.current.active) {
        setYaw((y) => y + dt * 0.32);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [orbiting]);

  const trajectory = useMemo(
    () => buildPhaseTrajectory(data.series, activeMode, opts.manualLag, opts.trailPoints),
    [data.series, activeMode, opts.manualLag, opts.trailPoints]
  );

  const isCompact = width < 310 || height < 240;
  const headerH = 34;
  const footerH = 42;
  const canvasW = Math.max(140, width - 16);
  const canvasH = Math.max(100, height - headerH - footerH - 12);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(canvasW * dpr);
    canvas.height = Math.floor(canvasH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, canvasW, canvasH);

    const cx = canvasW * 0.48;
    const cy = canvasH * 0.52;
    const scale = Math.min(canvasW, canvasH) * 0.34 * zoom;

    // Draw subtle 3D coordinate axes
    const origin = projectPoint3D(0, 0, 0, yaw, pitch, cx, cy, scale);
    const axes: Array<[number, number, number, string]> = [
      [1.15, 0, 0, trajectory.axisLabels[0]],
      [0, 1.15, 0, trajectory.axisLabels[1]],
      [0, 0, 1.15, trajectory.axisLabels[2]],
    ];
    ctx.strokeStyle = theme.isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.16)';
    ctx.fillStyle = theme.colors.text.secondary;
    ctx.lineWidth = 1;
    ctx.font = '10px sans-serif';
    for (const [ax, ay, az, label] of axes) {
      const tip = projectPoint3D(ax, ay, az, yaw, pitch, cx, cy, scale);
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
      ctx.fillText(label, tip.x + 4, tip.y + 3);
    }

    const pts = trajectory.points;
    if (pts.length < 2) {
      projectedRef.current = [];
      return;
    }

    let maxSpeed = 1e-6;
    let minDiv = Infinity;
    let maxDiv = -Infinity;
    for (const p of pts) {
      if (p.speed > maxSpeed) {
        maxSpeed = p.speed;
      }
      if (p.divergence < minDiv) {
        minDiv = p.divergence;
      }
      if (p.divergence > maxDiv) {
        maxDiv = p.divergence;
      }
    }
    const divSpan = Math.max(1e-5, maxDiv - minDiv);

    const projected = pts.map((p, idx) => {
      const proj = projectPoint3D(p.nx, p.ny, p.nz, yaw, pitch, cx, cy, scale);
      return { ...proj, idx };
    });
    projectedRef.current = projected;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < projected.length; i++) {
      const prev = projected[i - 1];
      const curr = projected[i];
      const ageFrac = i / (projected.length - 1);
      const tMetric =
        activeColor === 'time'
          ? ageFrac
          : activeColor === 'divergence'
            ? (pts[i].divergence - minDiv) / divSpan
            : pts[i].speed / maxSpeed;

      ctx.strokeStyle = lerpColor(tMetric, activeColor);
      ctx.globalAlpha = 0.25 + 0.72 * ageFrac;
      ctx.lineWidth = 1.1 + 1.3 * ageFrac;
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.stroke();
    }

    // Highlight current live state head
    const head = projected[projected.length - 1];
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#FADE2A';
    ctx.beginPath();
    ctx.arc(head.x, head.y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = theme.colors.background.primary;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }, [trajectory, yaw, pitch, zoom, canvasW, canvasH, activeColor, theme]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.x;
      const dy = e.clientY - dragRef.current.y;
      dragRef.current.x = e.clientX;
      dragRef.current.y = e.clientY;
      setYaw((y) => y + dx * 0.01);
      setPitch((p) => Math.max(-1.35, Math.min(1.35, p + dy * 0.01)));
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let bestIdx = -1;
    let bestD2 = 160;
    for (const p of projectedRef.current) {
      const d2 = (p.x - mx) * (p.x - mx) + (p.y - my) * (p.y - my);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = p.idx;
      }
    }
    if (bestIdx >= 0 && trajectory.points[bestIdx]) {
      const pt = trajectory.points[bestIdx];
      setHoverText(
        `(${pt.rawX.toFixed(2)}, ${pt.rawY.toFixed(2)}, ${pt.rawZ.toFixed(2)}) · |v|=${pt.speed.toFixed(2)}`
      );
    } else {
      setHoverText('');
    }
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const borderCol = theme.colors.border.weak;
  const mutedText = theme.colors.text.secondary;
  const cardBg = theme.colors.background.secondary;
  const btnStyle: React.CSSProperties = {
    background: cardBg,
    color: theme.colors.text.primary,
    border: `1px solid ${borderCol}`,
    borderRadius: 4,
    padding: '2px 6px',
    fontSize: 11,
    cursor: 'pointer',
    lineHeight: '18px',
  };

  const regimeColor =
    trajectory.lyapunov.regime === 'Chaotic'
      ? '#FF9830'
      : trajectory.lyapunov.regime === 'Contracting'
        ? '#5794F2'
        : '#73BF69';

  const divCurvePath = useMemo(() => {
    const c = trajectory.lyapunov.curve;
    if (c.length < 2) {
      return '';
    }
    const minV = Math.min(...c.map((p) => p.logDiv));
    const maxV = Math.max(...c.map((p) => p.logDiv));
    const span = Math.max(1e-5, maxV - minV);
    const w = 104;
    const h = 38;
    return c
      .map((p, i) => {
        const px = 4 + (i / (c.length - 1)) * (w - 8);
        const py = h - 4 - ((p.logDiv - minV) / span) * (h - 8);
        return `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
      })
      .join(' ');
  }, [trajectory.lyapunov.curve]);

  return (
    <div
      style={{
        width,
        height,
        display: 'flex',
        flexDirection: 'column',
        padding: '6px 8px',
        boxSizing: 'border-box',
        background: theme.colors.background.primary,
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
          gap: 6,
          borderBottom: `1px solid ${borderCol}`,
          paddingBottom: 4,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span
            style={{
              padding: '1px 6px',
              borderRadius: 3,
              fontSize: 10,
              fontWeight: 600,
              background: 'rgba(87, 148, 242, 0.16)',
              color: '#5794F2',
              flexShrink: 0,
            }}
          >
            {trajectory.modeUsed === 'direct3d' ? '3D PHASE' : `TAKENS τ=${trajectory.lagUsed}`}
          </span>
          <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {trajectory.seriesName}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <select
            aria-label="Embedding mode"
            value={activeMode}
            onChange={(e) => setModeOverride(e.target.value as EmbeddingMode)}
            style={{ ...btnStyle, width: 'auto', maxWidth: 88 }}
          >
            <option value="auto">Auto</option>
            <option value="direct3d">3D</option>
            <option value="takens">Takens</option>
          </select>
          {width >= 430 && (
            <select
              aria-label="Color mapping"
              value={activeColor}
              onChange={(e) => setColorOverride(e.target.value as ColorByMode)}
              style={{ ...btnStyle, width: 'auto', maxWidth: 88 }}
            >
              <option value="speed">Speed</option>
              <option value="time">Time</option>
              <option value="divergence">Divergence</option>
            </select>
          )}
          <button type="button" style={btnStyle} onClick={() => setOrbitOverride(!orbiting)}>
            {orbiting ? 'Stop' : 'Orbit'}
          </button>
          <button type="button" style={btnStyle} onClick={() => setZoom((z) => Math.min(1.8, z + 0.15))}>
            +
          </button>
          <button type="button" style={btnStyle} onClick={() => setZoom((z) => Math.max(0.6, z - 0.15))}>
            -
          </button>
        </div>
      </div>

      <div style={{ flex: 1, position: 'relative', minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {data.state === LoadingState.Error ? (
          <div style={{ fontSize: 12, color: theme.colors.error.text }}>
            Error: {data.errors?.[0]?.message || 'Data source failed'}
          </div>
        ) : trajectory.points.length < 4 ? (
          <div style={{ fontSize: 12, color: mutedText }}>Waiting for trajectory points...</div>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              style={{ width: canvasW, height: canvasH, cursor: 'grab', display: 'block' }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={() => {
                dragRef.current.active = false;
                setHoverText('');
              }}
            />

            {opts.showDivergenceCurve && !isCompact && divCurvePath && (
              <div
                style={{
                  position: 'absolute',
                  top: 8,
                  right: 8,
                  background: cardBg,
                  border: `1px solid ${borderCol}`,
                  borderRadius: 4,
                  padding: '4px 6px',
                  fontSize: 10,
                }}
              >
                <div style={{ color: mutedText, marginBottom: 2 }}>Rosenstein ⟨ln d(k)⟩</div>
                <svg width={104} height={38} style={{ display: 'block' }}>
                  <path d={divCurvePath} fill="none" stroke={regimeColor} strokeWidth={1.6} />
                </svg>
                <div style={{ color: regimeColor, fontWeight: 600 }}>
                  λ̂₁ = {trajectory.lyapunov.exponent.toFixed(3)} / step
                </div>
              </div>
            )}

            {hoverText && (
              <div
                style={{
                  position: 'absolute',
                  bottom: 6,
                  left: 8,
                  background: cardBg,
                  border: `1px solid ${borderCol}`,
                  borderRadius: 4,
                  padding: '2px 7px',
                  fontSize: 10,
                  pointerEvents: 'none',
                }}
              >
                {hoverText}
              </div>
            )}
          </>
        )}
      </div>

      <div
        style={{
          height: footerH,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          borderTop: `1px solid ${borderCol}`,
          paddingTop: 4,
          fontSize: 11,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span>
            <span style={{ color: mutedText }}>Regime: </span>
            <strong style={{ color: regimeColor }}>{trajectory.lyapunov.regime}</strong>
          </span>
          <span>
            <span style={{ color: mutedText }}>λ̂₁: </span>
            <strong>{trajectory.lyapunov.exponent.toFixed(3)}</strong>
          </span>
          {!isCompact && (
            <span style={{ color: mutedText }}>Drag to rotate · {trajectory.points.length} pts</span>
          )}
        </div>

        <div style={{ fontSize: 11, fontWeight: 600, color: theme.colors.text.secondary }}>
          {opts.authorCredit}
        </div>
      </div>
    </div>
  );
};
