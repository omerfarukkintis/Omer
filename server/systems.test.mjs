import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DynamicalSimulator,
  SYSTEM_DEFAULTS,
  generateBifurcation,
  generateTrajectory,
} from './systems.mjs';

test('Lorenz trajectory stays bounded and shows sensitive dependence', () => {
  const a = generateTrajectory({ system: 'lorenz', param: 28, noise: 0, steps: 500, seed: 7 });
  const simB = new DynamicalSimulator({ system: 'lorenz', param: 28, noise: 0, seed: 7 });
  simB.state[0] += 1e-3;

  let maxDiff = 0;
  for (let i = 0; i < 500; i++) {
    const tickB = simB.nextTick();
    assert.ok(Math.abs(a.points[i].x) < 100);
    maxDiff = Math.max(maxDiff, Math.abs(a.points[i].x - tickB.x));
  }
  assert.ok(maxDiff > 0.1, `Expected chaotic trajectories to diverge, got ${maxDiff}`);
});

test('All four dynamical systems produce valid trajectories', () => {
  for (const name of Object.keys(SYSTEM_DEFAULTS)) {
    const res = generateTrajectory({ system: name, steps: 60, noise: 0.01 });
    assert.equal(res.points.length, 60);
    assert.ok(Number.isFinite(res.points[59].x));
    assert.ok(Number.isFinite(res.points[59].energy));
  }
});

test('Shock injection flags the affected tick and alters state', () => {
  const res = generateTrajectory({
    system: 'lorenz',
    steps: 100,
    noise: 0,
    shiftStep: 50,
    shockMagnitude: 8,
  });
  assert.equal(res.points[50].shocked, true);
  assert.equal(res.points[49].shocked, false);
});

test('Logistic bifurcation diagram stays within [0, 1]', () => {
  const bif = generateBifurcation({ system: 'logistic', steps: 40 });
  assert.ok(bif.points.length > 200);
  for (const pt of bif.points) {
    assert.ok(pt.value >= 0 && pt.value <= 1);
  }
});
