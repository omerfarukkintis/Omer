#!/usr/bin/env node
/**
 * Runs the client-side Echo State Network, Linear AR(6), Naive persistence,
 * split-conformal calibration, and Page-Hinkley shock detection across all four
 * dynamical systems using the exact TypeScript source from the plugins.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const require = createRequire(path.join(root, 'omer-chaoslabforecast-panel', 'package.json'));
const ts = require('typescript');

const moduleCache = new Map();
function loadTs(filePath) {
  const abs = path.resolve(filePath);
  if (moduleCache.has(abs)) {
    return moduleCache.get(abs);
  }
  const source = fs.readFileSync(abs, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const mod = { exports: {} };
  moduleCache.set(abs, mod.exports);
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(
    mod.exports,
    (id) => (id.startsWith('.') ? loadTs(path.resolve(path.dirname(abs), `${id}.ts`)) : require(id)),
    mod
  );
  moduleCache.set(abs, mod.exports);
  return mod.exports;
}

const { runEsnAnalysis } = loadTs(path.join(root, 'omer-chaoslabforecast-panel/src/ai/esn.ts'));
const { detectResidualDrift } = loadTs(path.join(root, 'omer-chaoslabforecast-panel/src/ai/drift.ts'));
const { generateLocalTrajectory } = loadTs(path.join(root, 'omer-chaoslab-datasource/src/math/localSimulator.ts'));

const systems = ['lorenz', 'rossler', 'duffing', 'logistic'];
const config = {
  reservoirSize: 32,
  spectralRadius: 0.92,
  leakRate: 0.38,
  ridgeLambda: 0.001,
  forecastHorizon: 20,
  conformalConfidence: 0.9,
  seed: 23301,
};

console.log('System    | ESN RMSE | AR(6) RMSE | Naive RMSE | vs Naive | vs AR(6) | Cov (90%) | VPT (steps) | Shock Caught');
console.log('----------|----------|------------|------------|----------|----------|-----------|-------------|-------------');

for (const sys of systems) {
  const traj = generateLocalTrajectory(sys, undefined, 0.03, 300, 180, false);
  const times = traj.points.map((p) => p.ts);
  const vals = traj.points.map((p) => p.x);
  const res = runEsnAnalysis(times, vals, config);

  const shockTraj = generateLocalTrajectory(sys, undefined, 0.03, 300, 180, true);
  const sTimes = shockTraj.points.map((p) => p.ts);
  const sVals = shockTraj.points.map((p) => p.x);
  const sRes = runEsnAnalysis(sTimes, sVals, config);
  const drifts = detectResidualDrift(sTimes, sVals, sRes.fitted, sRes.residuals, 3.2);
  const caught = drifts.some((d) => Math.abs(d.index - 195) <= 4);

  const m = res.metrics;
  const row = [
    sys.padEnd(9),
    m.esnRmse.toFixed(4).padStart(8),
    m.arRmse.toFixed(4).padStart(10),
    m.naiveRmse.toFixed(4).padStart(10),
    `${(m.skillVsNaive * 100).toFixed(1)}%`.padStart(8),
    `${(m.skillVsAr * 100).toFixed(1)}%`.padStart(8),
    `${(m.conformalCoverage * 100).toFixed(1)}%`.padStart(9),
    m.vptSteps.toFixed(1).padStart(11),
    (caught ? 'yes' : 'no').padStart(12),
  ];
  console.log(row.join(' | '));
}
