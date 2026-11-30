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
const wss = new WebSocketServer({ server: http });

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
