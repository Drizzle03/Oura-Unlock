import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { AiBuilder } from './ai/builder.ts';
import { createDetectors } from './gestures/index.ts';
import { TiltHoldDetector } from './gestures/tilt.ts';
import { TiltCalibrator, loadGestureConfig, mergeGestureConfig, saveGestureConfig } from './gestures/config.ts';
import { HealthStore } from './health/store.ts';
import { ModeEngine } from './modes/engine.ts';
import { servePlugin } from './plugins/http.ts';
import { Recorder } from './recorder.ts';
import { MOCK_MOTIONS, MockSource } from './sources/mock.ts';
import { RingSource } from './sources/ring.ts';
import type { GestureEvent, Sample, SampleSource, SourceKind, SourceStatus } from './types.ts';

const PORT = Number(process.env.PORT ?? 8787);
const KEY_FILE = process.env.OURA_KEY_FILE ?? `${process.env.HOME}/open_oura/oura-mykey.key`;

let gestureConfig = loadGestureConfig();
let detectors = createDetectors(gestureConfig);
const calibrator = new TiltCalibrator();
function applyGestureConfig(next: typeof gestureConfig): void {
  gestureConfig = next;
  saveGestureConfig(next);
  detectors = createDetectors(next);
  broadcast({ type: 'gestures.config', config: next });
  console.log('[gestures] config', JSON.stringify(next));
}
const recorder = new Recorder();
const mock = new MockSource();
let source: SampleSource | undefined;
let status: SourceStatus = { kind: 'mock', state: 'idle' };
let pending: Sample[] = [];

const clients = new Set<WebSocket>();
function broadcast(msg: unknown): void {
  const data = JSON.stringify(msg);
  for (const c of clients) if (c.readyState === c.OPEN) c.send(data);
}

// Health ingredients from the current source → every client and the active mode's script.
const health = new HealthStore({
  event: (e) => {
    broadcast({ type: 'health', ...e });
    engine.onHealth(e);
  },
  snapshot: (snapshot) => {
    broadcast({ type: 'health.snapshot', snapshot });
    engine.onHealthSnapshot(snapshot);
  },
});

const engine = new ModeEngine(broadcast, () => health.snapshot());
// The preview screenshotter loads plugin screens from this bridge over loopback.
const ai = new AiBuilder(() => engine.state().modes, (id) => engine.mode(id), `http://127.0.0.1:${PORT}`);

function onSample(s: Sample): void {
  pending.push(s);
  recorder.write(s);
  engine.onSample(s);
  calibrator.feed(s);
  for (const d of detectors) {
    const g = d.update(s);
    if (g) onGesture(g);
  }
}

function onGesture(g: GestureEvent): void {
  console.log('[gesture]', g.gesture, g.detail ?? '');
  broadcast({ type: 'gesture', ...g });
  engine.onGesture(g.gesture);
}

function onStatus(s: SourceStatus): void {
  status = s;
  broadcast({ type: 'status', ...s });
  // Values stay (with their age) while the ring reconnects; the source says whether they're live.
  health.setSource(s.state === 'streaming' || s.state === 'connected' ? s.kind : null);
}

function useSource(kind: SourceKind): void {
  source?.stop();
  for (const d of detectors) d.reset();
  health.reset(null);
  source = kind === 'mock' ? mock : new RingSource(KEY_FILE, process.env.OURA_NAME ?? 'Oura');
  source.start(onSample, onStatus, health);
}

// Samples arrive at ~50 Hz; batch them so the browser repaints at ~20 fps.
setInterval(() => {
  if (pending.length === 0) return;
  // `roll`: the tilt detector's current angle (degrees, right positive) for the Lab gauge.
  const roll = detectors.find((d): d is TiltHoldDetector => d instanceof TiltHoldDetector)?.roll;
  broadcast({ type: 'samples', samples: pending, roll: roll == null ? null : Math.round(roll * 10) / 10 });
  pending = [];
}, 50);

const http = createServer((req, res) => {
  // Mode screens (ui/), AI preview screenshots and the preview harness.
  if (servePlugin(req, res, { saved: (id) => engine.mode(id)?.uiHash, draft: (id) => ai.draftUiHash(id) })) return;
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('oura-unlock bridge\n');
});
// Browsers always send Origin. Only the app itself may drive the bridge: served
// from this Mac / the local network, or the public deployment. Without this any
// website the user visits could connect to ws://localhost:8787 and run modes or AI.
const EXTRA_ORIGINS = (process.env.OURA_ALLOWED_ORIGINS ?? 'https://oura-unlock.vercel.app')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // non-browser clients (CLI tests); browsers can't omit it
  if (EXTRA_ORIGINS.includes(origin)) return true;
  let host: string;
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    host = u.hostname;
  } catch {
    return false;
  }
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    /^10\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(host)
  );
}
const wss = new WebSocketServer({
  server: http,
  verifyClient: ({ origin }: { origin?: string }) => {
    const ok = originAllowed(origin);
    if (!ok) console.warn(`[bridge] refused WebSocket from origin ${origin}`);
    return ok;
  },
});

wss.on('connection', (ws) => {
  clients.add(ws);
  ws.on('close', () => {
    clients.delete(ws);
    engine.clientClosed(ws);
  });
  const reply = (msg: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  ws.send(
    JSON.stringify({
      type: 'hello',
      status,
      mockMotions: MOCK_MOTIONS,
      detectors: detectors.map((d) => ({ id: d.id, label: d.label })),
      recording: recorder.recording ? recorder.file : null,
      modeState: engine.state(),
      gestureConfig,
    }),
  );
  ws.send(JSON.stringify({ type: 'health.snapshot', snapshot: health.snapshot() }));

  ws.on('message', (raw) => {
    let msg: any;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    switch (msg.type) {
      case 'source':
        if (msg.kind === 'mock' || msg.kind === 'ring') useSource(msg.kind);
        break;
      case 'ring.reconnect':
        // Lab "다시 연결": restart ring-stream now (selecting the ring first if needed).
        if (source instanceof RingSource) source.reconnect();
        else useSource('ring');
        break;
      case 'mock.play':
        if (source === mock) mock.play(String(msg.motion));
        break;
      case 'gestures.config':
        // Lab sensitivity sliders / manual axis flip.
        applyGestureConfig(mergeGestureConfig(gestureConfig, msg.config));
        break;
      case 'gestures.calibrate': {
        // Three steps from the Lab: 'neutral' (hand at rest), 'right', then 'left' (each held tilted).
        const step: 'neutral' | 'right' | 'left' = msg.step === 'right' || msg.step === 'left' ? msg.step : 'neutral';
        const reply = (m: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ type: 'gestures.calibration', step, ...m }));
        reply({ state: 'measuring' });
        calibrator
          .capture(2000)
          .then((v) => {
            if (step === 'neutral') {
              calibrator.setNeutral(v);
              reply({ state: 'done' });
            } else {
              const tilt = step === 'right' ? calibrator.solveRight(v, gestureConfig.tilt) : calibrator.solveLeft(v, gestureConfig.tilt);
              applyGestureConfig({ ...gestureConfig, tilt });
              reply({ state: 'done', tilt });
            }
          })
          .catch((e: Error) => reply({ state: 'error', message: e.message }));
        break;
      }
      case 'record.start':
        broadcast({ type: 'recording', file: recorder.start(String(msg.label ?? ''), status.kind) });
        break;
      case 'record.stop':
        broadcast({ type: 'recording', file: null, saved: recorder.stop() });
        break;
      default:
        // AI replies and status go only to the client that asked.
        if (!ai.handle(msg, reply)) engine.handle(msg, reply, ws);
    }
  });
});

http.listen(PORT, () => {
  console.log(`bridge listening on ws://localhost:${PORT}`);
  useSource('mock');
  void engine.checkSystem();
});

function shutdown(): void {
  engine.shutdown();
  source?.stop();
  recorder.stop();
  // Give ring-stream a moment to send the real-time OFF command.
  setTimeout(() => process.exit(0), 500);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
