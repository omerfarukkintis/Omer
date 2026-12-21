import { DataFrame, FieldType } from '@grafana/data';
import { EmbeddingMode } from '../types';

export interface PhasePoint {
  rawX: number;
  rawY: number;
  rawZ: number;
  nx: number;
  ny: number;
  nz: number;
  speed: number;
  divergence: number;
  time: number;
}

export interface LyapunovEstimate {
  exponent: number;
  regime: 'Chaotic' | 'Periodic / Neutral' | 'Contracting';
  curve: Array<{ k: number; logDiv: number }>;
  pairCount: number;
}

export interface PhaseTrajectory {
  modeUsed: 'direct3d' | 'takens';
  lagUsed: number;
  axisLabels: [string, string, string];
  seriesName: string;
  points: PhasePoint[];
  lyapunov: LyapunovEstimate;
  referenceLyapunov?: number;
}

export function computeAutocorrelation(values: number[], maxLag: number): number[] {
  const n = values.length;
  if (n < 4) {
    return [1];
  }
  const mean = values.reduce((a, b) => a + b, 0) / n;
  let denom = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    denom += d * d;
  }
  if (denom < 1e-12) {
    return [1];
  }

  const limit = Math.min(maxLag, Math.floor(n / 3));
  const acf: number[] = [1];
  for (let lag = 1; lag <= limit; lag++) {
    let num = 0;
    for (let i = 0; i < n - lag; i++) {
      num += (values[i] - mean) * (values[i + lag] - mean);
    }
    acf.push(num / denom);
  }
  return acf;
}

/**
 * Picks Takens embedding lag tau using the first zero-crossing or first local
 * minimum of the sample autocorrelation function.
 */
export function estimateOptimalLag(values: number[]): number {
  const acf = computeAutocorrelation(values, 28);
  if (acf.length <= 2) {
    return 1;
  }
  for (let lag = 1; lag < acf.length - 1; lag++) {
    if (acf[lag] <= 0) {
      return Math.max(1, lag);
    }
    if (acf[lag] < acf[lag - 1] && acf[lag] <= acf[lag + 1]) {
      return Math.max(1, lag);
    }
  }
  return Math.max(1, Math.min(6, Math.floor(acf.length / 3)));
}

function dist3(a: { nx: number; ny: number; nz: number }, b: { nx: number; ny: number; nz: number }): number {
  const dx = a.nx - b.nx;
  const dy = a.ny - b.ny;
  const dz = a.nz - b.nz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Rosenstein finite-time largest Lyapunov exponent estimator in embedded 3D
 * phase space using a Theiler temporal exclusion window.
 */
export function estimateLyapunov(points: PhasePoint[], maxHorizon = 14): LyapunovEstimate {
  const n = points.length;
  if (n < 36) {
    return { exponent: 0, regime: 'Periodic / Neutral', curve: [], pairCount: 0 };
  }

  const horizon = Math.min(maxHorizon, Math.floor(n / 5));
  const theiler = Math.max(5, Math.min(18, Math.floor(n * 0.08)));
  const maxIdx = n - horizon - 1;

  const sumLogDiv = new Float64Array(horizon + 1);
  const countDiv = new Int32Array(horizon + 1);
  let pairCount = 0;

  for (let i = 0; i < maxIdx; i++) {
    let bestJ = -1;
    let bestDist = Infinity;

    for (let j = 0; j < maxIdx; j++) {
      if (Math.abs(i - j) <= theiler) {
        continue;
      }
      const d = dist3(points[i], points[j]);
      if (d > 1e-6 && d < bestDist) {
        bestDist = d;
        bestJ = j;
      }
    }

    if (bestJ < 0) {
      continue;
    }

    pairCount += 1;
    const dNext = dist3(points[i + 1], points[bestJ + 1]);
    points[i].divergence = Math.log(Math.max(1e-6, dNext) / bestDist);

    for (let k = 0; k <= horizon; k++) {
      const dk = dist3(points[i + k], points[bestJ + k]);
      if (dk > 1e-7) {
        sumLogDiv[k] += Math.log(dk);
        countDiv[k] += 1;
      }
    }
  }

  const curve: Array<{ k: number; logDiv: number }> = [];
  for (let k = 0; k <= horizon; k++) {
    if (countDiv[k] > 0) {
      curve.push({ k, logDiv: sumLogDiv[k] / countDiv[k] });
    }
  }

  // Fit slope over the initial linear expansion regime k = 0..fitEnd.
  const fitCount = Math.min(curve.length, Math.max(4, Math.floor(horizon * 0.65)));
  let slope = 0;
  if (fitCount >= 3) {
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumXY = 0;
    for (let i = 0; i < fitCount; i++) {
      const x = curve[i].k;
      const y = curve[i].logDiv;
      sumX += x;
      sumY += y;
      sumXX += x * x;
      sumXY += x * y;
    }
    const denom = fitCount * sumXX - sumX * sumX;
    if (Math.abs(denom) > 1e-9) {
      slope = (fitCount * sumXY - sumX * sumY) / denom;
    }
  }

  const regime: LyapunovEstimate['regime'] =
    slope > 0.03 ? 'Chaotic' : slope < -0.03 ? 'Contracting' : 'Periodic / Neutral';

  return {
    exponent: Number(slope.toFixed(4)),
    regime,
    curve,
    pairCount,
  };
}

export function buildPhaseTrajectory(
  series: DataFrame[],
  requestedMode: EmbeddingMode,
  manualLag: number,
  maxPoints: number
): PhaseTrajectory {
  const empty: PhaseTrajectory = {
    modeUsed: 'takens',
    lagUsed: 1,
    axisLabels: ['x(t)', 'x(t-τ)', 'x(t-2τ)'],
    seriesName: 'No data',
    points: [],
    lyapunov: { exponent: 0, regime: 'Periodic / Neutral', curve: [], pairCount: 0 },
  };

  const frame = series.find(
    (f) => f.length > 10 && f.fields.some((fld) => fld.type === FieldType.number)
  );
  if (!frame) {
    return empty;
  }

  const numFields = frame.fields.filter(
    (f) => f.type === FieldType.number && f.name.toLowerCase() !== 'shocked' && f.name.toLowerCase() !== 'step'
  );
  if (numFields.length === 0) {
    return empty;
  }

  const timeField = frame.fields.find((f) => f.type === FieldType.time);
  const fx = numFields.find((f) => f.name === 'x');
  const fy = numFields.find((f) => f.name === 'y');
  const fz = numFields.find((f) => f.name === 'z');

  const canDirect3D = Boolean(fx && fy && fz) || numFields.length >= 3;
  const modeUsed: 'direct3d' | 'takens' =
    requestedMode === 'takens' ? 'takens' : requestedMode === 'direct3d' && canDirect3D ? 'direct3d' : canDirect3D ? 'direct3d' : 'takens';

  const len = frame.length;
  const rawPts: Array<{ x: number; y: number; z: number; time: number }> = [];
  let lagUsed = 0;
  let axisLabels: [string, string, string] = ['x', 'y', 'z'];

  if (modeUsed === 'direct3d') {
    const f1 = fx || numFields[0];
    const f2 = fy || numFields[1];
    const f3 = fz || numFields[2];
    axisLabels = [f1.name, f2.name, f3.name];

    const start = Math.max(0, len - maxPoints);
    for (let i = start; i < len; i++) {
      const x = Number(f1.values[i]);
      const y = Number(f2.values[i]);
      const z = Number(f3.values[i]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        rawPts.push({ x, y, z, time: timeField ? Number(timeField.values[i]) : i });
      }
    }
  } else {
    const primary = fx || numFields[0];
    const vals: number[] = [];
    const ts: number[] = [];
    for (let i = 0; i < len; i++) {
      const v = Number(primary.values[i]);
      if (Number.isFinite(v)) {
        vals.push(v);
        ts.push(timeField ? Number(timeField.values[i]) : i);
      }
    }
    lagUsed = manualLag > 0 ? Math.min(25, Math.round(manualLag)) : estimateOptimalLag(vals);
    axisLabels = [`${primary.name}(t)`, `${primary.name}(t-${lagUsed})`, `${primary.name}(t-${2 * lagUsed})`];

    const minI = 2 * lagUsed;
    const start = Math.max(minI, vals.length - maxPoints);
    for (let i = start; i < vals.length; i++) {
      rawPts.push({
        x: vals[i],
        y: vals[i - lagUsed],
        z: vals[i - 2 * lagUsed],
        time: ts[i],
      });
    }
  }

  if (rawPts.length < 4) {
    return empty;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const p of rawPts) {
    if (p.x < minX) {
      minX = p.x;
    }
    if (p.x > maxX) {
      maxX = p.x;
    }
    if (p.y < minY) {
      minY = p.y;
    }
    if (p.y > maxY) {
      maxY = p.y;
    }
    if (p.z < minZ) {
      minZ = p.z;
    }
    if (p.z > maxZ) {
      maxZ = p.z;
    }
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const halfSpan = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6) / 2;

  const points: PhasePoint[] = rawPts.map((p, idx) => {
    const nx = (p.x - cx) / halfSpan;
    const ny = (p.y - cy) / halfSpan;
    const nz = (p.z - cz) / halfSpan;
    let speed = 0;
    if (idx > 0) {
      const prev = rawPts[idx - 1];
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      const dz = p.z - prev.z;
      speed = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    return {
      rawX: p.x,
      rawY: p.y,
      rawZ: p.z,
      nx,
      ny,
      nz,
      speed,
      divergence: 0,
      time: p.time,
    };
  });

  const lyapunov = estimateLyapunov(points);
  const custom = (frame.meta?.custom || {}) as Record<string, unknown>;

  return {
    modeUsed,
    lagUsed,
    axisLabels,
    seriesName: frame.name || axisLabels[0],
    points,
    lyapunov,
    referenceLyapunov: typeof custom.referenceLyapunov === 'number' ? custom.referenceLyapunov : undefined,
  };
}

export interface Projected2D {
  x: number;
  y: number;
  depth: number;
}

export function projectPoint3D(
  nx: number,
  ny: number,
  nz: number,
  yaw: number,
  pitch: number,
  cx: number,
  cy: number,
  scale: number
): Projected2D {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const rx = nx * cosY - nz * sinY;
  const rz1 = nx * sinY + nz * cosY;
  const ry = ny * cosP - rz1 * sinP;
  const rz = ny * sinP + rz1 * cosP;

  const camDist = 3.4;
  const persp = camDist / Math.max(0.7, camDist - rz * 0.65);

  return {
    x: cx + rx * scale * persp,
    y: cy - ry * scale * persp,
    depth: rz,
  };
}
