import { SystemId, TrajectoryPoint, TrajectoryResponse } from '../types';

export interface SystemMeta {
  label: string;
  paramName: string;
  defaultParam: number;
  defaultDt: number;
  initialState: [number, number, number];
  warmupSteps: number;
  referenceLyapunov: number;
}

export const SYSTEM_META: Record<SystemId, SystemMeta> = {
  lorenz: {
    label: 'Lorenz Attractor',
    paramName: 'rho',
    defaultParam: 28,
    defaultDt: 0.018,
    initialState: [-8.0, 7.0, 27.0],
    warmupSteps: 400,
    referenceLyapunov: 0.906,
  },
  rossler: {
    label: 'Rossler Attractor',
    paramName: 'c',
    defaultParam: 5.7,
    defaultDt: 0.08,
    initialState: [0.5, 0.5, 0.5],
    warmupSteps: 250,
    referenceLyapunov: 0.071,
  },
  duffing: {
    label: 'Driven Duffing Oscillator',
    paramName: 'gamma',
    defaultParam: 0.4,
    defaultDt: 0.06,
    initialState: [0.2, 0.1, 0.0],
    warmupSteps: 180,
    referenceLyapunov: 0.12,
  },
  logistic: {
    label: 'Logistic Map',
    paramName: 'r',
    defaultParam: 3.9,
    defaultDt: 1.0,
    initialState: [0.37, 0.37, 0.37],
    warmupSteps: 80,
    referenceLyapunov: 0.5,
  },
};

export function normalizeSystemId(raw?: string): SystemId {
  const key = (raw || 'lorenz').trim().toLowerCase();
  if (key === 'rossler' || key === 'duffing' || key === 'logistic') {
    return key;
  }
  return 'lorenz';
}

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianNoise(rng: () => number, sigma: number): number {
  if (sigma <= 0) {
    return 0;
  }
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * sigma;
}

function deriv(system: SystemId, s: [number, number, number], param: number): [number, number, number] {
  const [x, y, z] = s;
  if (system === 'lorenz') {
    return [10 * (y - x), x * (param - z) - y, x * y - (8 / 3) * z];
  }
  if (system === 'rossler') {
    return [-y - z, x + 0.2 * y, 0.2 + z * (x - param)];
  }
  if (system === 'duffing') {
    return [y, x - x * x * x - 0.25 * y + param * Math.cos(z), 1.0];
  }
  return [0, 0, 0];
}

function rk4Step(
  system: SystemId,
  state: [number, number, number],
  param: number,
  dt: number
): { state: [number, number, number]; speed: number } {
  if (system === 'logistic') {
    const r = Math.max(0.5, Math.min(3.999, param));
    const nextX = r * state[0] * (1 - state[0]);
    return {
      state: [nextX, state[0], state[1]],
      speed: Math.abs(nextX - state[0]),
    };
  }

  const k1 = deriv(system, state, param);
  const s2: [number, number, number] = [
    state[0] + 0.5 * dt * k1[0],
    state[1] + 0.5 * dt * k1[1],
    state[2] + 0.5 * dt * k1[2],
  ];
  const k2 = deriv(system, s2, param);
  const s3: [number, number, number] = [
    state[0] + 0.5 * dt * k2[0],
    state[1] + 0.5 * dt * k2[1],
    state[2] + 0.5 * dt * k2[2],
  ];
  const k3 = deriv(system, s3, param);
  const s4: [number, number, number] = [
    state[0] + dt * k3[0],
    state[1] + dt * k3[1],
    state[2] + dt * k3[2],
  ];
  const k4 = deriv(system, s4, param);

  const next: [number, number, number] = [
    state[0] + (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
    state[1] + (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]),
    state[2] + (dt / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]),
  ];

  if (!Number.isFinite(next[0]) || Math.abs(next[0]) > 1e5) {
    return { state: [...SYSTEM_META[system].initialState], speed: 0 };
  }

  const vx = (next[0] - state[0]) / dt;
  const vy = (next[1] - state[1]) / dt;
  const vz = (next[2] - state[2]) / dt;
  return { state: next, speed: Math.sqrt(vx * vx + vy * vy + vz * vz) };
}

export class LocalSimulator {
  readonly system: SystemId;
  readonly meta: SystemMeta;
  param: number;
  readonly dt: number;
  readonly noise: number;
  private rng: () => number;
  private state: [number, number, number];
  private stepCount = 0;

  constructor(systemRaw: string, param?: number, noise = 0.05, seed = 1337) {
    this.system = normalizeSystemId(systemRaw);
    this.meta = SYSTEM_META[this.system];
    this.param = param !== undefined && Number.isFinite(param) ? param : this.meta.defaultParam;
    this.dt = this.meta.defaultDt;
    this.noise = Math.max(0, noise);
    this.rng = createRng(seed);
    this.state = [...this.meta.initialState];

    for (let i = 0; i < this.meta.warmupSteps; i++) {
      this.state = rk4Step(this.system, this.state, this.param, this.dt).state;
    }
  }

  next(ts: number, applyShock = false): TrajectoryPoint {
    if (applyShock) {
      if (this.system === 'logistic') {
        this.state[0] = this.state[0] > 0.5 ? Math.max(0.05, this.state[0] - 0.35) : Math.min(0.95, this.state[0] + 0.35);
      } else {
        this.state[0] += this.system === 'duffing' ? 1.4 : 6.0;
      }
    }

    const { state, speed } = rk4Step(this.system, this.state, this.param, this.dt);
    this.state = state;
    this.stepCount += 1;

    const x = this.state[0] + gaussianNoise(this.rng, this.noise);
    const y = this.state[1] + gaussianNoise(this.rng, this.noise);
    const z = this.state[2] + gaussianNoise(this.rng, this.noise);
    const energy = 0.5 * (x * x + y * y + (this.system === 'duffing' ? 0 : z * z));

    return {
      ts,
      step: this.stepCount,
      system: this.system,
      param: this.param,
      x: Number(x.toFixed(5)),
      y: Number(y.toFixed(5)),
      z: Number(z.toFixed(5)),
      speed: Number(speed.toFixed(4)),
      energy: Number(energy.toFixed(4)),
      shocked: applyShock,
    };
  }
}

export function generateLocalTrajectory(
  systemRaw: string,
  param: number | undefined,
  noise: number,
  steps: number,
  intervalMs: number,
  autoShift: boolean
): TrajectoryResponse {
  const sim = new LocalSimulator(systemRaw, param, noise, 2026);
  const count = Math.max(30, Math.min(1000, steps));
  const now = Date.now();
  const start = now - count * intervalMs;
  const shiftIdx = autoShift ? Math.floor(count * 0.65) : -1;
  const points: TrajectoryPoint[] = [];

  for (let i = 0; i < count; i++) {
    points.push(sim.next(start + i * intervalMs, i === shiftIdx));
  }

  return {
    system: sim.system,
    label: sim.meta.label,
    paramName: sim.meta.paramName,
    param: sim.param,
    dt: sim.dt,
    noise: sim.noise,
    referenceLyapunov: sim.meta.referenceLyapunov,
    points,
  };
}
