import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { AiBuilder } from './ai/builder.ts';
import { createDetectors } from './gestures/index.ts';
import { learnFlick } from './gestures/flick.ts';
import { learnSwipe, swipeTurnFor } from './gestures/swipe.ts';
import { TiltHoldDetector } from './gestures/tilt.ts';
import { dot } from '../../shared/tilt.ts';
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
/** Samples collected while the Lab records swipes or flicks (null = not recording). */
let swipeRecording: Sample[] | null = null;
const SWIPE_RECORD_MS = 6000;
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
  swipeRecording?.push(s);
  for (const d of detectors) {
    const g = d.update(s);
    if (g) onGesture(g);
  }
}

// A page-turn swipe (and the hand coming back) also looks like a tilt, flick or shake; the swipe wins.
// A flick jolts the wrist round too, so a swipe/tilt/shake right after a flick is part of the flick.
const SWIPE_SHADOW_MS = 1500;
const FLICK_SHADOW_MS = 800;
/** The hand coming back after a page turn reads as the other direction: ignore that this long. */
const SWIPE_OPPOSITE_MS = 2000;
let lastSwipeAt = -Infinity;
let lastSwipeDir: 'left' | 'right' | null = null;
let lastSwipeFrom: 'swipe' | 'tilt' | null = null;
/** Same detector, same direction: anything further apart than this is a new swipe. */
const SWIPE_REPEAT_MS = 700;
let lastFlickAt = -Infinity;

/**
 * Takes a swipe (detected, or stood in for by a tilt) unless it repeats the last one within the
 * shadow, or points back the other way within SWIPE_OPPOSITE_MS. Returns whether it counted.
 */
function acceptSwipe(dir: 'left' | 'right', t: number, from: 'swipe' | 'tilt'): boolean {
  // One motion reported by both detectors lands within ~0.5 s (seen up to 1.5 s); two reports from
  // the same detector are separate motions (quick swipes came ~1.4 s apart), so a short gap is enough.
  const repeat = from === lastSwipeFrom ? SWIPE_REPEAT_MS : SWIPE_SHADOW_MS;
  if (lastSwipeDir === dir && t - lastSwipeAt < repeat) return false;
  if (lastSwipeDir && lastSwipeDir !== dir && t - lastSwipeAt < SWIPE_OPPOSITE_MS) return false;
  lastSwipeDir = dir;
  lastSwipeAt = t;
  lastSwipeFrom = from;
  return true;
}

function onGesture(g: GestureEvent): void {
  const swipe = g.gesture === 'swipe_left' || g.gesture === 'swipe_right';
  const tilt = g.gesture === 'tilt_left' || g.gesture === 'tilt_right';
  // Anything but another flick right after a flick is the flick's own wrist jolt (seen on the real ring as a tilt).
  if (g.gesture !== 'flick' && g.t - lastFlickAt < FLICK_SHADOW_MS) return;
  // While the Lab records swipes, the practice swipes must not drive the active mode (e.g. flip slides).
  if (swipeRecording) return;
  if (swipe) {
    if (!acceptSwipe(g.gesture === 'swipe_left' ? 'left' : 'right', g.t, 'swipe')) return;
  } else if (!tilt && g.gesture !== 'flick' && g.t - lastSwipeAt < SWIPE_SHADOW_MS) return; // a flick right after a swipe is deliberate (swipes never reached the 2 g flick bar on the real ring)
  if (g.gesture === 'flick') lastFlickAt = g.t;
  // On the real ring a page turn the swipe detector misses still fires a tilt the same way
  // (left turn -> tilt_left), so a tilt also turns the page. The tilt itself still goes out
  // (games steer with it) unless it is the tail of a swipe just taken.
  if (tilt) {
    const dir = g.gesture === 'tilt_left' ? 'left' : 'right';
    const tail = g.t - lastSwipeAt < SWIPE_SHADOW_MS;
    if (acceptSwipe(dir, g.t, 'tilt')) emit({ gesture: `swipe_${dir}`, t: g.t, detail: { from: 'tilt', ...(g.detail ?? {}) } });
    else if (tail) return;
  }
  emit(g);
}

function emit(g: GestureEvent): void {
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
      case 'gestures.recordSwipe': {
        // Lab "손 넘기기 기록": the user swipes the same way ~3 times in SWIPE_RECORD_MS.
        const dir: 'left' | 'right' = msg.dir === 'right' ? 'right' : 'left';
        const reply = (m: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ type: 'gestures.swipeRecording', dir, ...m }));
        if (swipeRecording) return void reply({ state: 'error', message: '이미 기록 중이에요.' });
        if (dir === 'right' && !gestureConfig.swipe.left) return void reply({ state: 'error', message: '먼저 왼쪽 넘기기를 기록해 주세요.' });
        swipeRecording = [];
        reply({ state: 'measuring', ms: SWIPE_RECORD_MS });
        setTimeout(() => {
          const rec = swipeRecording ?? [];
          swipeRecording = null;
          try {
            if (rec.length < 50) throw new Error('링 데이터가 들어오지 않아요. 실제 링 연결을 확인해 주세요.');
            const profile = learnSwipe(rec);
            const left = dir === 'left' ? profile : gestureConfig.swipe.left!;
            const right = dir === 'right' ? profile : undefined;
            // A real pair turns opposite ways (measured: -0.85); a bad take was +0.29 and swapped left/right.
            if (right && dot(right.axis, left.axis) > -0.3) throw new Error('왼쪽 넘기기와 반대 방향으로 잡히지 않았어요. 왼쪽부터 다시 기록한 뒤 오른쪽으로 넘겨 주세요.');
            applyGestureConfig({ ...gestureConfig, swipe: { left, ...(right ? { right } : {}), turnDeg: swipeTurnFor(left, right) } });
            reply({ state: 'done' });
          } catch (e) {
            reply({ state: 'error', message: (e as Error).message });
          }
        }, SWIPE_RECORD_MS);
        break;
      }
      case 'gestures.recordFlick': {
        // Lab "튕기기 기록": the user flicks the ring ~3 times in SWIPE_RECORD_MS.
        const reply = (m: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ type: 'gestures.flickRecording', ...m }));
        if (swipeRecording) return void reply({ state: 'error', message: '이미 기록 중이에요.' });
        swipeRecording = [];
        reply({ state: 'measuring', ms: SWIPE_RECORD_MS });
        setTimeout(() => {
          const rec = swipeRecording ?? [];
          swipeRecording = null;
          try {
            if (rec.length < 50) throw new Error('링 데이터가 들어오지 않아요. 실제 링 연결을 확인해 주세요.');
            const { fireG, flicks } = learnFlick(rec);
            applyGestureConfig({ ...gestureConfig, flickG: fireG });
            reply({ state: 'done', flicks });
          } catch (e) {
            reply({ state: 'error', message: (e as Error).message });
          }
        }, SWIPE_RECORD_MS);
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
