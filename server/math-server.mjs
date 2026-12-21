import http from 'node:http';
import { URL } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  DynamicalSimulator,
  SYSTEM_DEFAULTS,
  generateBifurcation,
  generateTrajectory,
} from './systems.mjs';

const PORT = Number(process.env.CHAOSLAB_PORT || process.env.PORT || 4100);
const HOST = process.env.CHAOSLAB_HOST || '127.0.0.1';

const activeStreams = new Set();

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function parseNumber(val, fallback) {
  if (val === null || val === undefined || val === '') {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  const parsed = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (parsed.pathname === '/api/health') {
    sendJson(res, 200, {
      status: 'ok',
      service: 'chaoslab-math-server',
      systems: Object.keys(SYSTEM_DEFAULTS),
      activeStreams: activeStreams.size,
      timestamp: Date.now(),
    });
    return;
  }

  if (parsed.pathname === '/api/systems') {
    sendJson(res, 200, { systems: SYSTEM_DEFAULTS });
    return;
  }

  if (parsed.pathname === '/api/trajectory') {
    const system = parsed.searchParams.get('system') || 'lorenz';
    if (!SYSTEM_DEFAULTS[system]) {
      sendJson(res, 400, { error: `Unknown system "${system}". Valid: ${Object.keys(SYSTEM_DEFAULTS).join(', ')}` });
      return;
    }

    const data = generateTrajectory({
      system,
      param: parseNumber(parsed.searchParams.get('param'), SYSTEM_DEFAULTS[system].defaultParam),
      noise: parseNumber(parsed.searchParams.get('noise'), 0.05),
      steps: parseNumber(parsed.searchParams.get('steps'), 260),
      dt: parseNumber(parsed.searchParams.get('dt'), SYSTEM_DEFAULTS[system].defaultDt),
      intervalMs: parseNumber(parsed.searchParams.get('intervalMs'), 200),
      shiftStep: parseNumber(parsed.searchParams.get('shiftStep'), 0),
      shiftDelta: parseNumber(parsed.searchParams.get('shiftDelta'), 0),
      seed: parseNumber(parsed.searchParams.get('seed'), 1337),
    });
    sendJson(res, 200, data);
    return;
  }

  if (parsed.pathname === '/api/bifurcation') {
    const system = parsed.searchParams.get('system') || 'logistic';
    const data = generateBifurcation({
      system,
      rMin: parseNumber(parsed.searchParams.get('rMin'), undefined),
      rMax: parseNumber(parsed.searchParams.get('rMax'), undefined),
      steps: parseNumber(parsed.searchParams.get('steps'), 90),
    });
    sendJson(res, 200, data);
    return;
  }

  if (parsed.pathname === '/api/shock' && req.method === 'POST') {
    const body = await readBody(req);
    const magnitude = parseNumber(body.magnitude, 6.5);
    const paramDelta = parseNumber(body.paramDelta, 0);
    let affected = 0;

    for (const ctx of activeStreams) {
      if (!body.system || ctx.sim.system === body.system) {
        if (paramDelta !== 0) {
          ctx.sim.setParam(ctx.sim.param + paramDelta);
        }
        ctx.sim.applyShock(magnitude);
        affected += 1;
      }
    }

    sendJson(res, 200, { ok: true, affected, magnitude, paramDelta });
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  const parsed = new URL(req.url || '/ws', `http://${HOST}:${PORT}`);
  const system = SYSTEM_DEFAULTS[parsed.searchParams.get('system')]
    ? parsed.searchParams.get('system')
    : 'lorenz';
  const meta = SYSTEM_DEFAULTS[system];

  const param = parseNumber(parsed.searchParams.get('param'), meta.defaultParam);
  const noise = parseNumber(parsed.searchParams.get('noise'), 0.05);
  const dt = parseNumber(parsed.searchParams.get('dt'), meta.defaultDt);
  const intervalMs = Math.max(80, Math.min(2000, parseNumber(parsed.searchParams.get('intervalMs'), 180)));
  const seedPoints = Math.max(20, Math.min(500, parseNumber(parsed.searchParams.get('seedPoints'), 180)));
  const autoShift = parsed.searchParams.get('autoShift') === '1';

  const sim = new DynamicalSimulator({
    system,
    param,
    noise,
    dt,
    seed: Math.floor(Date.now() % 100000),
  });

  // Send a primed trajectory burst immediately so the ESN can train on connect.
  const now = Date.now();
  const initialBatch = [];
  for (let i = 0; i < seedPoints; i++) {
    initialBatch.push(sim.nextTick(now - (seedPoints - i) * intervalMs));
  }

  ws.send(
    JSON.stringify({
      type: 'snapshot',
      system,
      label: meta.label,
      paramName: meta.paramName,
      referenceLyapunov: meta.referenceLyapunov,
      points: initialBatch,
    })
  );

  let ticksSent = 0;
  const ctx = { ws, sim };
  activeStreams.add(ctx);

  const timer = setInterval(() => {
    if (ws.readyState !== ws.OPEN) {
      return;
    }
    ticksSent += 1;
    if (autoShift && ticksSent % 90 === 0) {
      sim.applyShock(5.5);
    }
    ws.send(
      JSON.stringify({
        type: 'tick',
        point: sim.nextTick(Date.now()),
      })
    );
  }, intervalMs);

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'shock') {
        sim.applyShock(parseNumber(msg.magnitude, 6.5));
      } else if (msg.type === 'setParam') {
        sim.setParam(parseNumber(msg.param, sim.param));
      }
    } catch {
      // Ignore malformed client control messages.
    }
  });

  ws.on('close', () => {
    clearInterval(timer);
    activeStreams.delete(ctx);
  });

  ws.on('error', () => {
    clearInterval(timer);
    activeStreams.delete(ctx);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`ChaosLab math server listening on http://${HOST}:${PORT} (WebSocket at /ws)`);
});
