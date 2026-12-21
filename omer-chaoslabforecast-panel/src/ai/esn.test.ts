import { detectResidualDrift } from './drift';
import { runEsnAnalysis } from './esn';
import { estimateSpectralRadius, fitRidgeRegression, solveLinearSystem } from './linalg';

function generateLorenzX(steps: number, dt = 0.018): { times: number[]; values: number[] } {
  let x = -8.0;
  let y = 7.0;
  let z = 27.0;
  const step = () => {
    const d = (a: number, b: number, c: number): [number, number, number] => [
      10 * (b - a),
      a * (28 - c) - b,
      a * b - (8 / 3) * c,
    ];
    const k1 = d(x, y, z);
    const k2 = d(x + 0.5 * dt * k1[0], y + 0.5 * dt * k1[1], z + 0.5 * dt * k1[2]);
    const k3 = d(x + 0.5 * dt * k2[0], y + 0.5 * dt * k2[1], z + 0.5 * dt * k2[2]);
    const k4 = d(x + dt * k3[0], y + dt * k3[1], z + dt * k3[2]);
    x += (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
    y += (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
    z += (dt / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
  };
  for (let i = 0; i < 400; i++) {
    step();
  }
  const times: number[] = [];
  const values: number[] = [];
  const base = 1700000000000;
  for (let i = 0; i < steps; i++) {
    step();
    times.push(base + i * 200);
    values.push(x);
  }
  return { times, values };
}

describe('Linear algebra and Echo State Network', () => {
  it('solves dense linear systems accurately with partial pivoting', () => {
    // 2x + y = 5, 4x - 6y = -2 => x = 1.75, y = 1.5
    const A = new Float64Array([2, 1, 4, -6]);
    const b = new Float64Array([5, -2]);
    const x = solveLinearSystem(A, b, 2);
    expect(x[0]).toBeCloseTo(1.75, 6);
    expect(x[1]).toBeCloseTo(1.5, 6);
  });

  it('recovers linear regression weights via ridge regression', () => {
    const rows: Float64Array[] = [];
    const targets: number[] = [];
    for (let i = 0; i < 40; i++) {
      const x1 = i * 0.1;
      const x2 = Math.sin(i * 0.3);
      rows.push(new Float64Array([1, x1, x2]));
      targets.push(2.5 + 1.2 * x1 - 0.8 * x2);
    }
    const w = fitRidgeRegression(rows, targets, 1e-6);
    expect(w[0]).toBeCloseTo(2.5, 3);
    expect(w[1]).toBeCloseTo(1.2, 3);
    expect(w[2]).toBeCloseTo(-0.8, 3);
  });

  it('estimates spectral radius of a diagonal matrix', () => {
    const W = new Float64Array([0.4, 0, 0, 0, -1.25, 0, 0, 0, 0.7]);
    expect(estimateSpectralRadius(W, 3, 40)).toBeCloseTo(1.25, 2);
  });

  it('outperforms naive persistence on Lorenz chaos and produces valid conformal bands', () => {
    const { times, values } = generateLorenzX(260);
    const res = runEsnAnalysis(times, values, {
      reservoirSize: 32,
      spectralRadius: 0.92,
      leakRate: 0.38,
      ridgeLambda: 1e-4,
      forecastHorizon: 16,
      conformalConfidence: 0.9,
      seed: 23301,
    });

    expect(res.ready).toBe(true);
    expect(res.forecast).toHaveLength(16);
    expect(res.metrics.esnRmse).toBeLessThan(res.metrics.naiveRmse * 0.5);
    expect(res.metrics.skillVsNaive).toBeGreaterThan(0.5);
    expect(res.metrics.vptSteps).toBeGreaterThanOrEqual(4);

    // Conformal bounds should bracket forecast and stay non-decreasing in width.
    let prevWidth = 0;
    for (const step of res.forecast) {
      expect(step.lower).toBeLessThanOrEqual(step.esn);
      expect(step.upper).toBeGreaterThanOrEqual(step.esn);
      const w = step.upper - step.lower;
      expect(w).toBeGreaterThanOrEqual(prevWidth - 1e-9);
      prevWidth = w;
    }
  });

  it('flags injected state shocks via ESN residual drift detection', () => {
    const { times, values } = generateLorenzX(240);
    // Inject an abrupt state jump near index 190.
    for (let i = 190; i < values.length; i++) {
      values[i] += i === 190 ? 11.5 : 0;
    }

    const res = runEsnAnalysis(times, values, {
      reservoirSize: 28,
      spectralRadius: 0.9,
      leakRate: 0.4,
      ridgeLambda: 1e-3,
      forecastHorizon: 12,
      conformalConfidence: 0.9,
    });
    const events = detectResidualDrift(times, values, res.fitted, res.residuals, 3.0);

    expect(events.length).toBeGreaterThanOrEqual(1);
    const nearShock = events.some((ev) => Math.abs(ev.index - 190) <= 3);
    expect(nearShock).toBe(true);
  });

  it('returns not-ready cleanly when series is too short', () => {
    const res = runEsnAnalysis([1, 2, 3], [0.1, 0.2, 0.3], {
      reservoirSize: 24,
      spectralRadius: 0.9,
      leakRate: 0.4,
      ridgeLambda: 1e-3,
      forecastHorizon: 10,
      conformalConfidence: 0.9,
    });
    expect(res.ready).toBe(false);
    expect(res.reason).toContain('40');
  });
});
