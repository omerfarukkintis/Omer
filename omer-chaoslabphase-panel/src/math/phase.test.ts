import { createDataFrame, FieldType } from '@grafana/data';
import { buildPhaseTrajectory, computeAutocorrelation, estimateOptimalLag } from './phase';

function makeLorenzFrame(steps = 260) {
  let x = -8;
  let y = 7;
  let z = 27;
  const dt = 0.018;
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
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const ts: number[] = [];
  for (let i = 0; i < steps; i++) {
    step();
    xs.push(x);
    ys.push(y);
    zs.push(z);
    ts.push(1700000000000 + i * 200);
  }
  return createDataFrame({
    name: 'Lorenz',
    fields: [
      { name: 'time', type: FieldType.time, values: ts },
      { name: 'x', type: FieldType.number, values: xs },
      { name: 'y', type: FieldType.number, values: ys },
      { name: 'z', type: FieldType.number, values: zs },
    ],
  });
}

describe('Phase space and Lyapunov analysis', () => {
  it('computes autocorrelation and picks quarter-period lag for a sine wave', () => {
    const vals = Array.from({ length: 160 }, (_, i) => Math.sin((2 * Math.PI * i) / 24));
    const acf = computeAutocorrelation(vals, 16);
    expect(acf[0]).toBeCloseTo(1, 5);
    // Quarter period of 24 is 6, where cos(pi/2) = 0.
    const lag = estimateOptimalLag(vals);
    expect(lag).toBeGreaterThanOrEqual(5);
    expect(lag).toBeLessThanOrEqual(7);
  });

  it('uses direct 3D coordinates when x, y, z exist and estimates positive Lyapunov exponent on Lorenz', () => {
    const frame = makeLorenzFrame(260);
    const traj = buildPhaseTrajectory([frame], 'auto', 0, 260);
    expect(traj.modeUsed).toBe('direct3d');
    expect(traj.points.length).toBe(260);
    expect(traj.lyapunov.exponent).toBeGreaterThan(0.01);
    expect(traj.lyapunov.curve.length).toBeGreaterThan(4);
  });

  it('falls back to Takens delay embedding for univariate Grafana TestData frames', () => {
    const vals = Array.from({ length: 140 }, (_, i) => Math.sin(i * 0.25));
    const frame = createDataFrame({
      name: 'Sine Wave',
      fields: [
        { name: 'time', type: FieldType.time, values: vals.map((_, i) => 1700000000000 + i * 100) },
        { name: 'value', type: FieldType.number, values: vals },
      ],
    });
    const traj = buildPhaseTrajectory([frame], 'auto', 0, 140);
    expect(traj.modeUsed).toBe('takens');
    expect(traj.lagUsed).toBeGreaterThanOrEqual(1);
    expect(traj.points.length).toBeGreaterThan(100);
    expect(Math.abs(traj.lyapunov.exponent)).toBeLessThan(0.08);
  });
});
