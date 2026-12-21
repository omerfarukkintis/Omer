# ChaosLab Math Stream Data Source

Grafana data source plugin (`omer-chaoslab-datasource`) that streams and queries nonlinear dynamical systems (Lorenz attractor, Rossler attractor, driven Duffing oscillator, and Logistic map) over WebSocket and REST, with an optional in-browser RK4 fallback.

Developed by Ömer Faruk Kıntış (2020502186), Fall 2026 (MIS 233.01, Bogazici University).

## Modes

- **WebSocket Live Stream**: Opens a WebSocket to `ws://127.0.0.1:4100/ws` and appends live RK4 state ticks into a Grafana `CircularDataFrame`.
- **REST Batch Trajectory**: Fetches computed trajectories from `GET /api/trajectory` in either `Time Series` or `Table` format.
- **Bifurcation Sweep**: Fetches parameter bifurcation sweeps from `GET /api/bifurcation`.
- **Local RK4**: Integrates trajectories directly in the browser when no local server is running.

## Scripts

```bash
npm install
npm run test:ci
npm run typecheck
npm run build
```
