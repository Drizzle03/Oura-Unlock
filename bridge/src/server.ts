import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { AiBuilder } from './ai/builder.ts';
import { createDetectors } from './gestures/index.ts';
import { ModeEngine } from './modes/engine.ts';
import { servePlugin } from './plugins/http.ts';
import { Recorder } from './recorder.ts';
import { MOCK_MOTIONS, MockSource } from './sources/mock.ts';
import { RingSource } from './sources/ring.ts';
import type { GestureEvent, Sample, SampleSource, SourceKind, SourceStatus } from './types.ts';

const PORT = Number(process.env.PORT ?? 8787);
const KEY_FILE = process.env.OURA_KEY_FILE ?? `${process.env.HOME}/open_oura/oura-mykey.key`;

const detectors = createDetectors();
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

const engine = new ModeEngine(broadcast);
// The preview screenshotter loads plugin screens from this bridge over loopback.
const ai = new AiBuilder(() => engine.state().modes, (id) => engine.mode(id), `http://127.0.0.1:${PORT}`);

function onSample(s: Sample): void {
  pending.push(s);
  recorder.write(s);
  engine.onSample(s);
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
}

function useSource(kind: SourceKind): void {
  source?.stop();
  for (const d of detectors) d.reset();
  source = kind === 'mock' ? mock : new RingSource(KEY_FILE, process.env.OURA_NAME ?? 'Oura');
  source.start(onSample, onStatus);
}

// Samples arrive at ~50 Hz; batch them so the browser repaints at ~20 fps.
setInterval(() => {
  if (pending.length === 0) return;
  broadcast({ type: 'samples', samples: pending });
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
    }),
  );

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
      case 'mock.play':
        if (source === mock) mock.play(String(msg.motion));
        break;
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
