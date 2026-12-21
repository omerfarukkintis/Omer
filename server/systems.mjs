export const SYSTEM_DEFAULTS = {
  lorenz: {
    label: 'Lorenz Attractor',
    paramName: 'rho',
    defaultParam: 28,
    minParam: 10,
    maxParam: 45,
    defaultDt: 0.018,
    initialState: [-8.0, 7.0, 27.0],
    warmupSteps: 400,
    referenceLyapunov: 0.906,
  },
  rossler: {
    label: 'Rossler Attractor',
    paramName: 'c',
    defaultParam: 5.7,
    minParam: 2.0,
    maxParam: 10.0,
    defaultDt: 0.08,
    initialState: [0.5, 0.5, 0.5],
    warmupSteps: 250,
    referenceLyapunov: 0.071,
  },
  duffing: {
    label: 'Driven Duffing Oscillator',
    paramName: 'gamma',
    defaultParam: 0.4,
    minParam: 0.1,
    maxParam: 0.8,
    defaultDt: 0.06,
    initialState: [0.2, 0.1, 0.0],
    warmupSteps: 180,
    referenceLyapunov: 0.12,
  },
  logistic: {
    label: 'Logistic Map',
    paramName: 'r',
    defaultParam: 3.9,
    minParam: 2.5,
    maxParam: 3.99,
    defaultDt: 1.0,
    initialState: [0.37, 0.37, 0.37],
    warmupSteps: 80,
    referenceLyapunov: 0.5,
  },
};

export function createRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussianNoise(rng, sigma) {
  if (!sigma || sigma <= 0) {
    return 0;
  }
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * sigma;
}

function deriv(system, s, param) {
  const [x, y, z] = s;
  if (system === 'lorenz') {
    const sigma = 10;
    const beta = 8 / 3;
    return [sigma * (y - x), x * (param - z) - y, x * y - beta * z];
  }
  if (system === 'rossler') {
    const a = 0.2;
    const b = 0.2;
    return [-y - z, x + a * y, b + z * (x - param)];
  }
  if (system === 'duffing') {
    const delta = 0.25;
    const omega = 1.0;
    return [y, x - x * x * x - delta * y + param * Math.cos(z), omega];
  }
  return [0, 0, 0];
}

export function stepSystem(system, state, param, dt) {
  if (system === 'logistic') {
    const r = Math.max(0.5, Math.min(3.999, param));
    const nextX = r * state[0] * (1 - state[0]);
    const dx = nextX - state[0];
    return {
      state: [nextX, state[0], state[1]],
      speed: Math.abs(dx),
    };
  }

  const k1 = deriv(system, state, param);
  const s2 = [state[0] + 0.5 * dt * k1[0], state[1] + 0.5 * dt * k1[1], state[2] + 0.5 * dt * k1[2]];
  const k2 = deriv(system, s2, param);
  const s3 = [state[0] + 0.5 * dt * k2[0], state[1] + 0.5 * dt * k2[1], state[2] + 0.5 * dt * k2[2]];
  const k3 = deriv(system, s3, param);
  const s4 = [state[0] + dt * k3[0], state[1] + dt * k3[1], state[2] + dt * k3[2]];
  const k4 = deriv(system, s4, param);

  const next = [
    state[0] + (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
    state[1] + (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]),
    state[2] + (dt / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]),
  ];

  // Guard against numerical blow-up for extreme user parameters.
  if (!Number.isFinite(next[0]) || Math.abs(next[0]) > 1e5) {
    const def = SYSTEM_DEFAULTS[system] || SYSTEM_DEFAULTS.lorenz;
    return { state: [...def.initialState], speed: 0 };
  }

  const vx = (next[0] - state[0]) / dt;
  const vy = (next[1] - state[1]) / dt;
  const vz = (next[2] - state[2]) / dt;
  return {
    state: next,
    speed: Math.sqrt(vx * vx + vy * vy + vz * vz),
  };
}

export class DynamicalSimulator {
  constructor(options = {}) {
    const key = SYSTEM_DEFAULTS[options.system] ? options.system : 'lorenz';
    this.system = key;
    this.meta = SYSTEM_DEFAULTS[key];
    this.param = Number.isFinite(options.param) ? options.param : this.meta.defaultParam;
    this.dt = Number.isFinite(options.dt) && options.dt > 0 ? options.dt : this.meta.defaultDt;
    this.noise = Number.isFinite(options.noise) && options.noise >= 0 ? options.noise : 0;
    this.rng = createRng(options.seed ?? 1337);
    this.state = [...this.meta.initialState];
    this.stepCount = 0;
    this.pendingShock = false;

    const warmup = options.warmup ?? this.meta.warmupSteps;
    for (let i = 0; i < warmup; i++) {
      this.state = stepSystem(this.system, this.state, this.param, this.dt).state;
    }
  }

  applyShock(magnitude = 6.0) {
    if (this.system === 'logistic') {
      this.state[0] = Math.min(0.95, Math.max(0.05, this.state[0] + (this.state[0] > 0.5 ? -0.35 : 0.35)));
    } else if (this.system === 'duffing') {
      this.state[0] += magnitude * 0.25;
      this.state[1] += magnitude * 0.3;
    } else {
      this.state[0] += magnitude;
      this.state[1] -= magnitude * 0.5;
    }
    this.pendingShock = true;
  }

  setParam(newParam) {
    if (Number.isFinite(newParam)) {
      this.param = newParam;
    }
  }

  nextTick(timestampMs = Date.now()) {
    const { state, speed } = stepSystem(this.system, this.state, this.param, this.dt);
    this.state = state;
    this.stepCount += 1;

    const nx = gaussianNoise(this.rng, this.noise);
    const ny = gaussianNoise(this.rng, this.noise);
    const nz = gaussianNoise(this.rng, this.noise);

    const x = this.state[0] + nx;
    const y = this.state[1] + ny;
    const z = this.state[2] + nz;
    const energy = 0.5 * (x * x + y * y + (this.system === 'duffing' ? 0 : z * z));
    const shocked = this.pendingShock;
    this.pendingShock = false;

    return {
      ts: timestampMs,
      step: this.stepCount,
      system: this.system,
      param: this.param,
      x: Number(x.toFixed(5)),
      y: Number(y.toFixed(5)),
      z: Number(z.toFixed(5)),
      speed: Number(speed.toFixed(4)),
      energy: Number(energy.toFixed(4)),
      shocked,
    };
  }
}

export function generateTrajectory(options = {}) {
  const steps = Math.max(20, Math.min(1500, Number(options.steps) || 260));
  const intervalMs = Math.max(50, Math.min(5000, Number(options.intervalMs) || 200));
  const shiftAt = Number(options.shiftStep) || 0;
  const shiftDelta = Number(options.shiftDelta) || 0;
  const sim = new DynamicalSimulator(options);

  const now = options.endTimeMs || Date.now();
  const start = now - steps * intervalMs;
  const points = [];

  for (let i = 0; i < steps; i++) {
    if (shiftAt > 0 && i === shiftAt) {
      if (shiftDelta !== 0) {
        sim.setParam(sim.param + shiftDelta);
      }
      sim.applyShock(options.shockMagnitude ?? 6.5);
    }
    points.push(sim.nextTick(start + i * intervalMs));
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

export function generateBifurcation(options = {}) {
  const system = options.system === 'lorenz' ? 'lorenz' : 'logistic';
  const count = Math.max(20, Math.min(200, Number(options.steps) || 90));
  const points = [];

  if (system === 'logistic') {
    const rMin = Number.isFinite(options.rMin) ? options.rMin : 2.7;
    const rMax = Number.isFinite(options.rMax) ? options.rMax : 3.99;
    for (let i = 0; i < count; i++) {
      const r = rMin + (i / (count - 1)) * (rMax - rMin);
      let x = 0.37;
      for (let t = 0; t < 180; t++) {
        x = r * x * (1 - x);
      }
      for (let t = 0; t < 16; t++) {
        x = r * x * (1 - x);
        points.push({ param: Number(r.toFixed(4)), value: Number(x.toFixed(5)) });
      }
    }
    return { system: 'logistic', paramName: 'r', points };
  }

  // Lorenz local maxima of z across rho in [18, 36]
  const rhoMin = Number.isFinite(options.rMin) ? options.rMin : 18;
  const rhoMax = Number.isFinite(options.rMax) ? options.rMax : 36;
  for (let i = 0; i < count; i++) {
    const rho = rhoMin + (i / (count - 1)) * (rhoMax - rhoMin);
    const sim = new DynamicalSimulator({ system: 'lorenz', param: rho, dt: 0.015, warmup: 400 });
    let prev = sim.nextTick().z;
    let curr = sim.nextTick().z;
    let peaks = 0;
    for (let t = 0; t < 350 && peaks < 8; t++) {
      const next = sim.nextTick().z;
      if (curr > prev && curr > next) {
        points.push({ param: Number(rho.toFixed(3)), value: Number(curr.toFixed(4)) });
        peaks++;
      }
      prev = curr;
      curr = next;
    }
  }
  return { system: 'lorenz', paramName: 'rho', points };
}
