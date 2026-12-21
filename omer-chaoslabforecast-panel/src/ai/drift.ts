export interface DriftEvent {
  index: number;
  time: number;
  value: number;
  predicted: number;
  residual: number;
  zScore: number;
  phScore: number;
  kind: 'shock' | 'regime-drift';
}

/**
 * Runs a combined standardized innovation check and Page-Hinkley cumulative
 * sum test on 1-step ESN residuals to flag sudden shocks and regime shifts.
 */
export function detectResidualDrift(
  times: number[],
  values: number[],
  fitted: Array<number | null>,
  residuals: Array<number | null>,
  sensitivity = 3.2
): DriftEvent[] {
  const validAbs: number[] = [];
  for (const r of residuals) {
    if (r !== null && Number.isFinite(r)) {
      validAbs.push(Math.abs(r));
    }
  }
  if (validAbs.length < 15) {
    return [];
  }

  // Robust scale via median absolute deviation (MAD) so shocks do not mask themselves.
  const sortedAbs = [...validAbs].sort((a, b) => a - b);
  const medianAbs = sortedAbs[Math.floor(sortedAbs.length * 0.5)];
  const robustScale = Math.max(medianAbs * 1.4826, 1e-5);

  const zThreshold = Math.max(2.0, sensitivity);
  const phDelta = 0.6;
  const phLambda = zThreshold * 2.4;

  let runningMean = 0;
  let count = 0;
  let cumSum = 0;
  let minCumSum = 0;
  let lastFlagged = -10;

  const events: DriftEvent[] = [];

  for (let i = 0; i < residuals.length; i++) {
    const r = residuals[i];
    const pred = fitted[i];
    if (r === null || pred === null || !Number.isFinite(r)) {
      continue;
    }

    const z = Math.abs(r) / robustScale;
    count += 1;
    runningMean += (z - runningMean) / count;
    cumSum += z - runningMean - phDelta;
    if (cumSum < minCumSum) {
      minCumSum = cumSum;
    }
    const phScore = cumSum - minCumSum;

    // Require minimum cooldown between markers so a single shock isn't duplicated.
    if (i - lastFlagged < 5) {
      continue;
    }

    const isShock = z >= zThreshold * 1.35;
    const isRegimeDrift = phScore >= phLambda && z >= zThreshold * 0.75;

    if (isShock || isRegimeDrift) {
      events.push({
        index: i,
        time: times[i] ?? i,
        value: values[i],
        predicted: pred,
        residual: r,
        zScore: Number(z.toFixed(2)),
        phScore: Number(phScore.toFixed(2)),
        kind: isShock ? 'shock' : 'regime-drift',
      });
      lastFlagged = i;
      cumSum = 0;
      minCumSum = 0;
    }
  }

  return events;
}
