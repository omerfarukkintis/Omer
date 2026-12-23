# ChaosLab — Dynamical Systems & Reservoir AI for Grafana

MIS 233.01 Advanced Web Development Final Project, Bogazici University (Fall 2026)  
Author: **Ömer Faruk Kıntış** (Student ID: `2020502186`)  
Repository: <https://github.com/omerfarukkintis/Omer>

ChaosLab is a suite of three Grafana plugins and a local simulation server for studying nonlinear dynamical systems inside Grafana. A custom data source streams chaotic ODEs and maps over WebSockets (and serves batch trajectories and bifurcation sweeps over REST), while two custom panels run client-side reservoir computing, split-conformal uncertainty estimation, residual drift detection, and 3D phase-space reconstruction directly on the DataFrames Grafana provides.

## Repository layout

- `omer-chaoslab-datasource/` — Custom Grafana data source plugin (`ChaosLab Math Stream`). Supports WebSocket streaming (`CircularDataFrame`), REST Time Series / Table queries, bifurcation sweeps, Grafana template variables (`$system`, `$param`), `testDatasource()` health checks, and an offline local RK4 fallback.
- `omer-chaoslabforecast-panel/` — Custom panel plugin (`ChaosLab — ESN Forecast & Drift`). Fits an in-browser Echo State Network via Ridge regression, compares it against Linear AR(6) and Naive persistence baselines, computes split-conformal prediction bands, and flags structural shocks via Page-Hinkley residual monitoring. Works on both `ChaosLab Math Stream` and built-in Grafana data sources such as `TestData`.
- `omer-chaoslabphase-panel/` — Second custom panel plugin (`ChaosLab — Phase Space & Lyapunov`). Renders an interactive drag-to-rotate 3D phase portrait from `(x, y, z)` fields or reconstructs 3D state from any univariate series using Takens delay-coordinate embedding, alongside a Rosenstein finite-time largest Lyapunov exponent estimator.
- `server/` — Lightweight Node.js REST + WebSocket engine (`math-server.mjs`) running 4th-order Runge-Kutta integration for Lorenz, Rossler, Driven Duffing, and the discrete Logistic map, with live perturbation injection (`POST /api/shock`).
- `grafana/` — Local Grafana configuration (`custom.ini`), provisioned datasources (`ChaosLab Math Stream` + built-in `Grafana TestData`), and the provisioned 4-panel dashboard (`grafana/dashboards/chaoslab-dashboard.json`).
- `scripts/` — Helper scripts for downloading standalone Grafana (`setup-grafana.sh`), building and syncing plugins (`sync.sh`), launching both server and Grafana (`dev.sh`), reproducing the AI benchmark (`benchmark.mjs`), and packaging the submission archive (`package-submission.sh`).

## Quick start (without Docker)

Requires Node.js >= 20 and curl.

```bash
# Downloads standalone Grafana 13.2.4, installs dependencies if needed,
# builds all 3 plugins, and starts both the math server and Grafana:
./scripts/dev.sh
```

Open `http://localhost:3000/d/chaoslab-main` (anonymous admin access is enabled in `grafana/custom.ini`, or sign in with `admin` / `admin`).

### Alternative: Docker Compose

If you prefer Docker:

```bash
./scripts/sync.sh
docker compose up
```

Then open `http://localhost:3000/d/chaoslab-main`.

## Dashboard overview

![ChaosLab Grafana Dashboard](docs/screenshots/chaoslab-dashboard.png)

The provisioned dashboard (`ChaosLab — Dynamical Systems & Reservoir AI`) demonstrates four views controlled by the `$system` and `$param` template variables:

1. **Live WebSocket Stream — Echo State Network Forecast & Drift** (`omer-chaoslabforecast-panel` + `ChaosLab Math Stream` in WebSocket mode): streams live RK4 ticks over `ws://127.0.0.1:4100/ws`, trains the ESN on the rolling window, draws the autonomous multi-step forecast and conformal cone, and provides Pause, Reseed, CSV export, field switching (`x`/`y`/`z`/`energy`), and **Inject Shock** controls.
2. **3D Strange Attractor & Rosenstein Lyapunov Estimator** (`omer-chaoslabphase-panel` + `ChaosLab Math Stream` in WebSocket mode): projects the evolving 3D trajectory with drag rotation, zoom, color-by-speed/time/divergence modes, Takens delay-embedding override, and an inset Rosenstein `<ln d(k)>` divergence sparkline.
3. **Existing Datasource Check — ESN on Built-in Grafana TestData** (`omer-chaoslabforecast-panel` + `grafana-testdata-datasource`): feeds Grafana's built-in `TestData` Random Walk series into the same AI panel to verify compatibility with existing Grafana data sources.
4. **REST API Table Output — Dynamical State Telemetry** (Grafana built-in `Table` panel + `ChaosLab Math Stream` in REST Table mode): fetches structured tabular state output (`Step`, `Time`, `System`, parameter, `x`, `y`, `z`, `Speed`, `Energy`, `Shock`).

Every custom panel clearly displays `Developed by Ömer Faruk Kıntış (2020502186), Fall 2026` in its footer (configurable in panel options).

## Client-side AI method & empirical benchmark

Instead of calling an external LLM API or using canned summary strings, the AI component runs entirely inside the browser on the numerical DataFrames delivered by Grafana.

### 1. Echo State Network (Reservoir Computing)
A fixed, sparse recurrent reservoir ($N \in [16, 64]$ neurons) is scaled to a target spectral radius $\rho_W$ via power iteration. Standardized observations $z_t$ drive leaky-integrator states:

$$h_t = (1 - \alpha) h_{t-1} + \alpha \tanh(W_{\text{in}} z_t + W_{\text{res}} h_{t-1})$$

Readout weights $W_{\text{out}}$ over $[1, z_t, h_t]$ are solved in closed form via Tikhonov Ridge regression using Gaussian elimination with partial pivoting (`src/ai/linalg.ts`). After evaluating out-of-sample accuracy on a held-out calibration tail against Linear AR(6) and Naive persistence, the final readout is refit on the full window and rolled forward autonomously (closed-loop feedback) for $H$ steps.

### 2. Split-Conformal Prediction Bands & Valid Prediction Time (VPT)
During calibration, rolling multi-step closed-loop rollouts collect horizon-specific absolute errors $|e_{t,h}|$. Taking the finite-sample empirical quantile $q_h$ at level $1 - \alpha$ yields distribution-free uncertainty intervals $[\hat{x}_{t+h} - q_h, \hat{x}_{t+h} + q_h]$ that widen naturally as chaotic trajectories diverge. The panel also reports **Valid Prediction Time (VPT)** (average steps before closed-loop error exceeds $0.45\sigma$).

### 3. Page-Hinkley Residual Drift & Shock Detection
Raw chaotic variables (such as Lorenz $x \in [-18, 18]$) have wide amplitude swings, which makes simple threshold alerts unreliable. Monitoring the ESN's 1-step innovation residuals with a MAD-scaled z-score and Page-Hinkley cumulative test (`src/ai/drift.ts`) isolates sudden state perturbations and parameter shifts. Clicking any red marker on the chart opens an inline breakdown of the anomaly.

### 4. Takens Delay Embedding & Rosenstein Lyapunov Estimation
In `omer-chaoslabphase-panel`, univariate series are embedded into $\mathbb{R}^3$ via $(x(t), x(t-\tau), x(t-2\tau))$ where $\tau$ is chosen automatically from the first zero-crossing or local minimum of the sample autocorrelation function. Nearest neighbors outside a Theiler temporal window are tracked to estimate the finite-time largest Lyapunov exponent $\hat{\lambda}_1$.

### Reproducible benchmark (`node scripts/benchmark.mjs`)

Measured on 300-point trajectories ($\sigma = 0.03$, $N=32$, $\rho_W=0.92$, $\alpha=0.38$, target coverage 90%):

| System | ESN RMSE | AR(6) RMSE | Naive RMSE | Skill vs Naive | Skill vs AR(6) | Empirical Cov. | VPT (steps) | Shock Caught |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| Lorenz ($\rho=28$) | 0.0998 | 0.0981 | 0.6914 | +85.6% | -1.7% | 100.0% | 15.1 | Yes |
| Rossler ($c=5.7$) | 0.0640 | 0.0764 | 0.4072 | +84.3% | +16.2% | 90.9% | 17.9 | Yes |
| Duffing ($\gamma=0.4$) | 0.0418 | 0.0446 | 0.0533 | +21.7% | +6.2% | 97.0% | 15.5 | Yes |
| Logistic ($r=3.9$) | 0.1856 | 0.2543 | 0.5122 | +63.8% | +27.0% | 81.8% | 0.8 | No* |

\* On the discrete quadratic Logistic map ($r=3.9$), the nonlinear reservoir outperforms linear AR(6) by 27.0% at 1-step ahead, while closed-loop VPT drops to 0.8 steps because the map's Lyapunov exponent ($\lambda_1 \approx 0.5$ per step) amplifies errors within two iterations and masks single-point state resets inside the $[0, 1]$ interval.

## Verification & tests

Run all unit tests, TypeScript checks, and linters:

```bash
(cd server && npm test)
(cd omer-chaoslab-datasource && npm run typecheck && npm run lint && npm run test:ci)
(cd omer-chaoslabforecast-panel && npm run typecheck && npm run lint && npm run test:ci)
(cd omer-chaoslabphase-panel && npm run typecheck && npm run lint && npm run test:ci)
node scripts/benchmark.mjs
```

Current test coverage (20 unit tests total):
- `server/systems.test.mjs` (4 tests): RK4 boundedness & sensitive dependence, all four systems, shock flagging, logistic bifurcation bounds.
- `omer-chaoslab-datasource/src/datasource.test.ts` (5 tests): template variable interpolation, Time Series & Table DataFrame conversion, REST error handling (`LoadingState.Error`), WebSocket streaming lifecycle & unsubscribe cleanup, `testDatasource()`.
- `omer-chaoslabforecast-panel/src/ai/esn.test.ts` & `ForecastPanel.test.tsx` (7 tests): linear system solver, ridge regression recovery, spectral radius estimation, Lorenz ESN vs Naive accuracy & conformal monotonicity, shock drift detection, short-series guard, panel UI rendering with author credit.
- `omer-chaoslabphase-panel/src/math/phase.test.ts` & `PhasePanel.test.tsx` (4 tests): ACF lag selection, Lorenz 3D phase portrait & positive Lyapunov exponent, Takens fallback on univariate TestData, panel UI rendering with author credit.

## Bonus checklist

Per the assignment guidelines, the table below lists the rubric items implemented in this project:

| Category | Points | Status | Implementation details |
| --- | --- | --- | --- |
| Required (loads + name visible) | 90% | Done | All 3 plugins build and load in Grafana 13.2.4; `Developed by Ömer Faruk Kıntış (2020502186), Fall 2026` is shown in the panel UI and datasource config |
| Documentation & video | 10% | Done | This README, provisioned dashboard JSON, dashboard screenshot (`docs/screenshots/chaoslab-dashboard.png`), and demo video (<https://www.youtube.com/watch?v=wTvTC2vheEs>) |
| Datasource usage | 1 | Done | Panel 3 uses Grafana's built-in `grafana-testdata-datasource` (`TestData`) |
| Datasource ops | 1–5 | Done | REST API, WebSocket, bifurcation sweep, local fallback, 7 query editor controls, `$system`/`$param` template variables, Time Series + Table DataFrames, `LoadingState.Error`, `testDatasource()` |
| Datasource add | 5 | Done | Custom frontend data source plugin (`omer-chaoslab-datasource`) |
| Panel ops | 1–15 | Done | 10+ panel options per plugin, live pause/resume, field switcher, hover crosshair tooltip, clickable drift markers with detail drawer, 3D drag-to-rotate + zoom, shock injection, CSV export, responsive layout |
| Additional panel | 1+ | Done | Second custom panel plugin (`omer-chaoslabphase-panel`) plus built-in Table and TestData panels on the provisioned dashboard |
| AI (client-side on Grafana data) | 1–10 | Done | Pure-TypeScript Echo State Network, split-conformal prediction bands, AR(6)/Naive comparative evaluation, Page-Hinkley residual drift detection, Takens embedding, and Rosenstein Lyapunov estimator |
| WebSocket | 5 | Done | Native WebSocket streaming (`ws://127.0.0.1:4100/ws`) via RxJS `Observable` + Grafana `CircularDataFrame` |
| Good code | 1–3 | Done | Strict TypeScript, clean separation of math/AI modules and React views, zero typecheck or ESLint errors |
| Test | 1 | Done | 20 unit tests across server, data source, and both panel plugins + reproducible benchmark script |
| GitHub | 1 | Done | Public repository: <https://github.com/omerfarukkintis/Omer> |
| YouTube | 1 | Done | Demo video published on YouTube: <https://www.youtube.com/watch?v=wTvTC2vheEs> |
| Superset | 5 | N/A | Project follows the Grafana track |

## Demo video

- YouTube walkthrough: <https://www.youtube.com/watch?v=wTvTC2vheEs>

The video demonstrates live WebSocket Lorenz/Rossler streaming, Echo State Network forecasting with split-conformal bounds, live shock injection and Page-Hinkley drift detection, 3D phase-space rotation with Rosenstein Lyapunov estimation, Grafana built-in TestData compatibility, and REST table output.
