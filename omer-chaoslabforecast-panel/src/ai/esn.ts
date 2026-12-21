import { createSeededRng, estimateSpectralRadius, fitRidgeRegression } from './linalg';

export interface EsnConfig {
  reservoirSize: number;
  spectralRadius: number;
  leakRate: number;
  ridgeLambda: number;
  forecastHorizon: number;
  conformalConfidence: number;
  seed?: number;
}

export interface ForecastStep {
  step: number;
  time: number;
  esn: number;
  ar: number;
  lower: number;
  upper: number;
}

export interface ModelMetrics {
  esnRmse: number;
  arRmse: number;
  naiveRmse: number;
  esnMae: number;
  skillVsNaive: number;
  skillVsAr: number;
  conformalCoverage: number;
  targetCoverage: number;
  vptSteps: number;
  trainSamples: number;
  calSamples: number;
}

export interface EsnAnalysisResult {
  ready: boolean;
  reason?: string;
  fitted: Array<number | null>;
  arFitted: Array<number | null>;
  residuals: Array<number | null>;
  forecast: ForecastStep[];
  metrics: ModelMetrics;
}

const AR_ORDER = 6;

interface ReservoirWeights {
  n: number;
  wIn: Float64Array;
  wRes: Float64Array;
}

function buildReservoir(n: number, spectralRadius: number, seed: number): ReservoirWeights {
  const rng = createSeededRng(seed);
  const wIn = new Float64Array(n);
  const wRes = new Float64Array(n * n);
  const sparsity = Math.min(0.45, Math.max(0.18, 8 / n));

  for (let i = 0; i < n; i++) {
    wIn[i] = (rng() * 2 - 1) * 0.75;
    for (let j = 0; j < n; j++) {
      if (rng() < sparsity) {
        wRes[i * n + j] = rng() * 2 - 1;
      }
    }
  }

  const currentRadius = estimateSpectralRadius(wRes, n, 32);
  if (currentRadius > 1e-8) {
    const scale = spectralRadius / currentRadius;
    for (let i = 0; i < wRes.length; i++) {
      wRes[i] *= scale;
    }
  }

  return { n, wIn, wRes };
}

function advanceState(
  state: Float64Array,
  u: number,
  weights: ReservoirWeights,
  leakRate: number
): Float64Array {
  const { n, wIn, wRes } = weights;
  const next = new Float64Array(n);
  const oneMinusAlpha = 1 - leakRate;

  for (let i = 0; i < n; i++) {
    let pre = wIn[i] * u;
    const base = i * n;
    for (let j = 0; j < n; j++) {
      const w = wRes[base + j];
      if (w !== 0) {
        pre += w * state[j];
      }
    }
    next[i] = oneMinusAlpha * state[i] + leakRate * Math.tanh(pre);
  }
  return next;
}

function buildFeatureVector(u: number, state: Float64Array): Float64Array {
  const feat = new Float64Array(state.length + 2);
  feat[0] = 1;
  feat[1] = u;
  for (let i = 0; i < state.length; i++) {
    feat[i + 2] = state[i];
  }
  return feat;
}

function dot(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

function conformalQuantile(absErrors: number[], alpha: number): number {
  if (absErrors.length === 0) {
    return 0;
  }
  const sorted = [...absErrors].sort((a, b) => a - b);
  const rank = Math.ceil((1 - alpha) * (sorted.length + 1));
  const idx = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[idx];
}

function fitLinearAr(series: number[], startIdx: number, endIdx: number, lambda: number): Float64Array {
  const rows: Float64Array[] = [];
  const targets: number[] = [];
  const first = Math.max(AR_ORDER, startIdx);

  for (let t = first; t < endIdx; t++) {
    const row = new Float64Array(AR_ORDER + 1);
    row[0] = 1;
    for (let k = 0; k < AR_ORDER; k++) {
      row[k + 1] = series[t - k];
    }
    rows.push(row);
    targets.push(series[t + 1]);
  }
  return fitRidgeRegression(rows, targets, Math.max(1e-4, lambda));
}

function predictArStep(history: number[], idx: number, arWeights: Float64Array): number {
  let pred = arWeights[0];
  for (let k = 0; k < AR_ORDER; k++) {
    pred += arWeights[k + 1] * history[idx - k];
  }
  return pred;
}

function computeRmse(errors: number[]): number {
  if (errors.length === 0) {
    return 0;
  }
  const mse = errors.reduce((acc, e) => acc + e * e, 0) / errors.length;
  return Math.sqrt(mse);
}

function computeMae(errors: number[]): number {
  if (errors.length === 0) {
    return 0;
  }
  return errors.reduce((acc, e) => acc + Math.abs(e), 0) / errors.length;
}

/**
 * Trains an Echo State Network (reservoir computing) + Linear AR(6) baseline on
 * a univariate Grafana time series, calibrates split-conformal prediction bands
 * over rolling out-of-sample rollouts, and generates a closed-loop forecast.
 */
export function runEsnAnalysis(
  times: number[],
  values: number[],
  config: EsnConfig
): EsnAnalysisResult {
  const emptyMetrics: ModelMetrics = {
    esnRmse: 0,
    arRmse: 0,
    naiveRmse: 0,
    esnMae: 0,
    skillVsNaive: 0,
    skillVsAr: 0,
    conformalCoverage: 0,
    targetCoverage: config.conformalConfidence,
    vptSteps: 0,
    trainSamples: 0,
    calSamples: 0,
  };

  if (values.length < 40) {
    return {
      ready: false,
      reason: `Need at least 40 numeric points to fit the Echo State Network (received ${values.length}).`,
      fitted: values.map(() => null),
      arFitted: values.map(() => null),
      residuals: values.map(() => null),
      forecast: [],
      metrics: emptyMetrics,
    };
  }

  const T = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / T;
  const variance = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / T;
  const std = Math.sqrt(variance) > 1e-8 ? Math.sqrt(variance) : 1;
  const norm = values.map((v) => (v - mean) / std);

  const n = Math.max(12, Math.min(72, Math.round(config.reservoirSize)));
  const spectralRadius = Math.max(0.2, Math.min(1.4, config.spectralRadius));
  const leakRate = Math.max(0.05, Math.min(1.0, config.leakRate));
  const lambda = Math.max(1e-6, config.ridgeLambda);
  const horizon = Math.max(4, Math.min(48, Math.round(config.forecastHorizon)));
  const alpha = Math.max(0.02, Math.min(0.4, 1 - config.conformalConfidence));

  const weights = buildReservoir(n, spectralRadius, config.seed ?? 23301);

  // Collect driven reservoir states across the entire observed window.
  const states: Float64Array[] = new Array(T);
  let h: Float64Array = new Float64Array(n);
  for (let t = 0; t < T; t++) {
    h = advanceState(h, norm[t], weights, leakRate);
    states[t] = h;
  }

  const washout = Math.min(20, Math.max(AR_ORDER, Math.floor(T * 0.12)));
  const usableTransitions = T - 1 - washout;
  const calCount = Math.max(10, Math.min(Math.floor(usableTransitions * 0.3), 65));
  const splitIdx = T - 1 - calCount;

  // 1. Fit ESN and AR(6) strictly on [washout, splitIdx) for leak-free evaluation.
  const trainRows: Float64Array[] = [];
  const trainTargets: number[] = [];
  for (let t = washout; t < splitIdx; t++) {
    trainRows.push(buildFeatureVector(norm[t], states[t]));
    trainTargets.push(norm[t + 1]);
  }
  const evalWOut = fitRidgeRegression(trainRows, trainTargets, lambda);
  const evalArW = fitLinearAr(norm, washout, splitIdx, lambda);

  const fitted: Array<number | null> = new Array(T).fill(null);
  const arFitted: Array<number | null> = new Array(T).fill(null);
  const residuals: Array<number | null> = new Array(T).fill(null);

  const esnCalErrors: number[] = [];
  const arCalErrors: number[] = [];
  const naiveCalErrors: number[] = [];

  for (let t = washout; t < T - 1; t++) {
    const predNorm = dot(evalWOut, buildFeatureVector(norm[t], states[t]));
    const predVal = predNorm * std + mean;
    const arVal = predictArStep(norm, t, evalArW) * std + mean;
    const actual = values[t + 1];

    fitted[t + 1] = predVal;
    arFitted[t + 1] = arVal;
    residuals[t + 1] = actual - predVal;

    if (t >= splitIdx) {
      esnCalErrors.push(actual - predVal);
      arCalErrors.push(actual - arVal);
      naiveCalErrors.push(actual - values[t]);
    }
  }

  // 2. Rolling closed-loop multi-step calibration for split conformal intervals & VPT.
  const horizonErrors: number[][] = Array.from({ length: horizon }, () => []);
  const calRolloutStarts: number[] = [];
  const maxOrigin = T - 2;
  const minOrigin = Math.max(washout + 2, splitIdx);
  const stride = Math.max(1, Math.floor((maxOrigin - minOrigin) / 28));
  for (let origin = minOrigin; origin <= maxOrigin; origin += stride) {
    calRolloutStarts.push(origin);
  }

  let totalVpt = 0;
  let vptCount = 0;
  for (const origin of calRolloutStarts) {
    let rollH = states[origin];
    let rollU = norm[origin];
    let vptHere = 0;
    let vptBroken = false;
    const maxK = Math.min(horizon, T - 1 - origin);

    for (let k = 1; k <= maxK; k++) {
      const predNorm = dot(evalWOut, buildFeatureVector(rollU, rollH));
      const predVal = predNorm * std + mean;
      const err = Math.abs(values[origin + k] - predVal);
      horizonErrors[k - 1].push(err);

      if (!vptBroken) {
        if (err <= 0.45 * std) {
          vptHere = k;
        } else {
          vptBroken = true;
        }
      }

      // Clamp autonomous feedback gently to avoid runaway divergence on noisy non-stationary series.
      rollU = Math.max(-5, Math.min(5, predNorm));
      rollH = advanceState(rollH, rollU, weights, leakRate);
    }

    if (maxK >= 4) {
      totalVpt += vptHere;
      vptCount += 1;
    }
  }

  // Compute per-horizon split-conformal radii, enforcing non-decreasing uncertainty envelope.
  const oneStepAbs = esnCalErrors.map((e) => Math.abs(e));
  const baseRadius = conformalQuantile(oneStepAbs, alpha);
  const conformalRadii: number[] = [];
  let runningRadius = baseRadius;
  for (let hIdx = 0; hIdx < horizon; hIdx++) {
    const errs = horizonErrors[hIdx];
    const q = errs.length >= 4 ? conformalQuantile(errs, alpha) : runningRadius * (1 + 0.08 * (hIdx + 1));
    runningRadius = Math.max(runningRadius, q);
    conformalRadii.push(runningRadius);
  }

  // Empirical 1-step coverage on calibration residuals using leave-half-out quantile check.
  const half = Math.max(4, Math.floor(oneStepAbs.length / 2));
  const checkRadius = conformalQuantile(oneStepAbs.slice(0, half), alpha);
  const testTail = oneStepAbs.slice(half);
  const covered = testTail.filter((e) => e <= checkRadius).length;
  const conformalCoverage = testTail.length > 0 ? covered / testTail.length : 1 - alpha;

  // 3. Refit readout on the full observed window for the live future forecast.
  const fullRows: Float64Array[] = [];
  const fullTargets: number[] = [];
  for (let t = washout; t < T - 1; t++) {
    fullRows.push(buildFeatureVector(norm[t], states[t]));
    fullTargets.push(norm[t + 1]);
  }
  const finalWOut = fitRidgeRegression(fullRows, fullTargets, lambda);
  const finalArW = fitLinearAr(norm, washout, T - 1, lambda);

  // Estimate step duration in ms from recent timestamps.
  let dtMs = 200;
  if (times.length >= 2) {
    const diffs: number[] = [];
    for (let i = Math.max(1, times.length - 12); i < times.length; i++) {
      const d = times[i] - times[i - 1];
      if (d > 0) {
        diffs.push(d);
      }
    }
    if (diffs.length > 0) {
      diffs.sort((a, b) => a - b);
      dtMs = diffs[Math.floor(diffs.length / 2)];
    }
  }

  const forecast: ForecastStep[] = [];
  let esnState = states[T - 1];
  let esnU = norm[T - 1];
  const arBuffer = norm.slice(T - AR_ORDER);
  const lastTime = times[T - 1] ?? Date.now();

  for (let k = 1; k <= horizon; k++) {
    const esnPredNorm = dot(finalWOut, buildFeatureVector(esnU, esnState));
    const esnClamped = Math.max(-5, Math.min(5, esnPredNorm));
    const esnVal = esnClamped * std + mean;

    let arPredNorm = finalArW[0];
    for (let j = 0; j < AR_ORDER; j++) {
      arPredNorm += finalArW[j + 1] * arBuffer[arBuffer.length - 1 - j];
    }
    const arClamped = Math.max(-5, Math.min(5, arPredNorm));
    const arVal = arClamped * std + mean;
    arBuffer.push(arClamped);

    const radius = conformalRadii[k - 1] ?? baseRadius;
    forecast.push({
      step: k,
      time: lastTime + k * dtMs,
      esn: esnVal,
      ar: arVal,
      lower: esnVal - radius,
      upper: esnVal + radius,
    });

    esnU = esnClamped;
    esnState = advanceState(esnState, esnU, weights, leakRate);
  }

  const esnRmse = computeRmse(esnCalErrors);
  const arRmse = computeRmse(arCalErrors);
  const naiveRmse = computeRmse(naiveCalErrors);
  const esnMae = computeMae(esnCalErrors);

  return {
    ready: true,
    fitted,
    arFitted,
    residuals,
    forecast,
    metrics: {
      esnRmse,
      arRmse,
      naiveRmse,
      esnMae,
      skillVsNaive: naiveRmse > 1e-9 ? 1 - esnRmse / naiveRmse : 0,
      skillVsAr: arRmse > 1e-9 ? 1 - esnRmse / arRmse : 0,
      conformalCoverage,
      targetCoverage: config.conformalConfidence,
      vptSteps: vptCount > 0 ? Math.round((totalVpt / vptCount) * 10) / 10 : 0,
      trainSamples: trainRows.length,
      calSamples: esnCalErrors.length,
    },
  };
}
