import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActionLogEntry, ClientMessage, HealthEvent, HealthSnapshot, ModeState, PermissionId, ServerMessage } from '../../shared/protocol.ts';
import type { TiltRef } from '../../shared/tilt.ts';

export interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
}
export interface GestureEvent {
  gesture: string;
  t: number;
  detail?: Record<string, number | string>;
}
export interface SourceStatus {
  kind: 'mock' | 'ring';
  state: 'idle' | 'connecting' | 'connected' | 'streaming' | 'error';
  /** Korean, user-facing. */
  message?: string;
  /** Korean guidance for the last ring failure. */
  hint?: string;
  /** Automatic reconnect attempt (1-based) and its cap, while retrying. */
  attempt?: number;
  maxAttempts?: number;
}
export interface PermissionRequest {
  modeId: string;
  missing: PermissionId[];
}
export interface BridgeError {
  id: number;
  message: string;
}

/** Sensor-lab messages that predate the shared contract. */
type LabMessage =
  | { type: 'source'; kind: 'mock' | 'ring' }
  | { type: 'mock.play'; motion: string }
  /** Restart the ring connection now (kills a running attempt, resets the backoff). */
  | { type: 'ring.reconnect' }
  | { type: 'record.start'; label: string }
  | { type: 'record.stop' }
  | {
      type: 'gestures.config';
      config: Partial<Omit<GestureConfig, 'tilt' | 'swipe'>> & { tilt?: Partial<GestureConfig['tilt']>; swipe?: Partial<GestureConfig['swipe']> };
    }
  | { type: 'gestures.calibrate'; step: CalibrationStep }
  | { type: 'gestures.recordSwipe'; dir: 'left' | 'right' }
  | { type: 'gestures.recordFlick' };

/** Per-ring gesture tuning kept by the bridge (Lab-only, outside the shared contract). */
export interface GestureConfig {
  tilt: { sideAxis: 'x' | 'y' | 'z'; upAxis: 'x' | 'y' | 'z'; invert: boolean; fireDeg: number; ref?: TiltRef | null };
  flickG: number;
  shakeG: number;
  swipe: { left?: SwipeProfile | null; right?: SwipeProfile | null; turnDeg: number };
}
export interface SwipeProfile {
  axis: { x: number; y: number; z: number };
  turnDeg: number;
  speedDps: number;
}
export interface FlickRecordingState {
  state: 'measuring' | 'done' | 'error';
  ms?: number;
  flicks?: number;
  message?: string;
}
export interface SwipeRecordingState {
  dir: 'left' | 'right';
  state: 'measuring' | 'done' | 'error';
  ms?: number;
  message?: string;
}
export type CalibrationStep = 'neutral' | 'right' | 'left';
export interface CalibrationState {
  step: CalibrationStep;
  state: 'measuring' | 'done' | 'error';
  message?: string;
}

export type OutgoingMessage = ClientMessage | LabMessage;

export type AiMessage = Extract<ServerMessage, { type: 'ai.reply' | 'ai.status' | 'ai.error' | 'ai.progress' | 'ai.estimate' }>;

// The bridge runs on the viewer's own Mac. Served from that Mac or the local
// network, use the page's host so a phone on the same Wi-Fi reaches it too. On a
// public deployment (e.g. Vercel) only ever try the viewer's own machine, so no
// other address is baked into or guessed by the build. VITE_BRIDGE_URL overrides
// both (e.g. a test bridge) — never set it for a public build.
const isLocalHost = (h: string) =>
  h === 'localhost' ||
  h === '127.0.0.1' ||
  h === '[::1]' ||
  h.endsWith('.local') ||
  /^(10|127)\.\d+\.\d+\.\d+$/.test(h) ||
  /^192\.168\.\d+\.\d+$/.test(h) ||
  /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h) ||
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(h);
const bridgeHost = isLocalHost(location.hostname) ? location.hostname : 'localhost';
const URL = import.meta.env.VITE_BRIDGE_URL || `ws://${bridgeHost}:8787`;

/** http(s) origin of the bridge's HTTP server (same host:port as the WebSocket). */
export const BRIDGE_ORIGIN = (() => {
  try {
    const u = new globalThis.URL(URL);
    return `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}`;
  } catch {
    return `http://${bridgeHost}:8787`;
  }
})();

/** Absolute URL for a path on the bridge's HTTP server (e.g. a preview screenshot); only same-bridge paths are accepted. */
export const bridgeAsset = (path: string | undefined): string | undefined =>
  path && path.startsWith('/') && !path.startsWith('//') ? `${BRIDGE_ORIGIN}${path}` : undefined;

/** A mode's own screen (also served for unsaved drafts). */
/** Pinned to the exact build when the hash is known, so a draft preview never shows the saved version (and vice versa). */
export const pluginScreenUrl = (modeId: string, uiHash?: string) =>
  uiHash
    ? `${BRIDGE_ORIGIN}/plugins/${encodeURIComponent(modeId)}/h/${encodeURIComponent(uiHash)}/ui/index.html`
    : `${BRIDGE_ORIGIN}/plugins/${encodeURIComponent(modeId)}/ui/index.html`;
const HISTORY = 50 * 8; // ~8 s at 50 Hz
const ACTION_LOG = 30;
/** Recent health events kept for screens (a heartbeat burst is ~20). */
const HEALTH_HISTORY = 300;
const EMPTY_HEALTH: HealthSnapshot = { source: null, device: null, latest: {} };

/** Single shared connection to the Mac bridge. */
export function useBridge() {
  const ws = useRef<WebSocket | null>(null);
  const samples = useRef<Sample[]>([]);
  const modeStateRef = useRef<ModeState | null>(null);
  const errorSeq = useRef(0);
  const aiListeners = useRef(new Set<(m: AiMessage) => void>());
  const gestureListeners = useRef(new Set<(g: GestureEvent) => void>());
  const sampleListeners = useRef(new Set<(s: Sample[]) => void>());
  const actionListeners = useRef(new Set<(a: ActionLogEntry) => void>());
  const healthListeners = useRef(new Set<(e: HealthEvent) => void>());
  /** Recent health events, oldest first (not state: read on demand). */
  const healthEvents = useRef<HealthEvent[]>([]);
  const healthRef = useRef<HealthSnapshot>(EMPTY_HEALTH);
  /** The bridge's tilt angle (degrees, right positive; null = unknown), updated with each sample batch. */
  const rollRef = useRef<number | null>(null);
  /** Current gesture config as a ref, for per-frame readers (TiltReader). */
  const gestureConfigRef = useRef<GestureConfig | null>(null);
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState<SourceStatus | null>(null);
  const [gestures, setGestures] = useState<GestureEvent[]>([]);
  const [mockMotions, setMockMotions] = useState<string[]>([]);
  const [recording, setRecording] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<{ file: string; samples: number } | null>(null);
  const [modeState, setModeStateRaw] = useState<ModeState | null>(null);
  const [actions, setActions] = useState<ActionLogEntry[]>([]);
  const [permissionRequest, setPermissionRequest] = useState<PermissionRequest | null>(null);
  const [error, setError] = useState<BridgeError | null>(null);
  /**
   * Grants the bridge refused anyway (mode changed since approval), keyed by
   * modeId -> grantedAt of the stale grant. The hash check lives server-side;
   * this is how the UI learns a grant no longer applies.
   */
  const [staleGrants, setStaleGrants] = useState<Record<string, number>>({});
  /** Latest health ingredient of each kind + device + source, kept current by 'health' events. */
  const [health, setHealthRaw] = useState<HealthSnapshot>(EMPTY_HEALTH);
  const [gestureConfig, setGestureConfigRaw] = useState<GestureConfig | null>(null);
  const setGestureConfig = (c: GestureConfig) => {
    gestureConfigRef.current = c;
    setGestureConfigRaw(c);
  };
  const [calibration, setCalibration] = useState<CalibrationState | null>(null);
  const [swipeRecording, setSwipeRecording] = useState<SwipeRecordingState | null>(null);
  const [flickRecording, setFlickRecording] = useState<FlickRecordingState | null>(null);
  const setHealth = (h: HealthSnapshot) => {
    healthRef.current = h;
    setHealthRaw(h);
  };

  const setModeState = (s: ModeState) => {
    modeStateRef.current = s;
    setModeStateRaw(s);
  };

  useEffect(() => {
    let closed = false;
    let retry: number | undefined;
    const open = () => {
      const sock = new WebSocket(URL);
      ws.current = sock;
      // A replaced socket (remount, hot reload) can close after its successor opened; only the
      // current socket may change the connection state, or the app shows "disconnected" while live.
      sock.onopen = () => {
        if (ws.current === sock) setConnected(true);
      };
      sock.onclose = () => {
        if (ws.current !== sock) return;
        setConnected(false);
        if (!closed) retry = window.setTimeout(open, 1000);
      };
      sock.onmessage = (ev) => {
        if (ws.current !== sock) return;
        const msg = JSON.parse(ev.data);
        switch (msg.type) {
          case 'hello':
            setStatus(msg.status);
            setMockMotions(msg.mockMotions ?? []);
            setRecording(msg.recording ?? null);
            if (msg.modeState) setModeState(msg.modeState);
            if (msg.gestureConfig) setGestureConfig(msg.gestureConfig);
            break;
          case 'gestures.config':
            setGestureConfig(msg.config);
            break;
          case 'gestures.calibration':
            setCalibration({ step: msg.step, state: msg.state, message: msg.message });
            break;
          case 'gestures.swipeRecording':
            setSwipeRecording({ dir: msg.dir, state: msg.state, ms: msg.ms, message: msg.message });
            break;
          case 'gestures.flickRecording':
            setFlickRecording({ state: msg.state, ms: msg.ms, flicks: msg.flicks, message: msg.message });
            break;
          case 'status':
            setStatus({ kind: msg.kind, state: msg.state, message: msg.message });
            break;
          case 'samples': {
            const all = samples.current.concat(msg.samples);
            samples.current = all.length > HISTORY ? all.slice(-HISTORY) : all;
            rollRef.current = typeof msg.roll === 'number' ? msg.roll : null;
            sampleListeners.current.forEach((l) => l(msg.samples as Sample[]));
            break;
          }
          case 'gesture':
            setGestures((g) => [msg, ...g].slice(0, 20));
            gestureListeners.current.forEach((l) => l(msg as GestureEvent));
            break;
          case 'recording':
            setRecording(msg.file);
            if (msg.saved) setLastSaved(msg.saved);
            break;
          case 'modes': {
            const { type: _type, ...state } = msg;
            setModeState(state as ModeState);
            break;
          }
          case 'permission.request': {
            const req: PermissionRequest = { modeId: msg.modeId, missing: msg.missing };
            const grant = modeStateRef.current?.grants.find((g) => g.modeId === req.modeId);
            if (grant) setStaleGrants((s) => ({ ...s, [req.modeId]: grant.grantedAt }));
            setPermissionRequest(req);
            break;
          }
          case 'action': {
            const { type: _type, ...entry } = msg;
            setActions((a) => [entry as ActionLogEntry, ...a].slice(0, ACTION_LOG));
            actionListeners.current.forEach((l) => l(entry as ActionLogEntry));
            break;
          }
          case 'ai.reply':
          case 'ai.progress':
          case 'ai.estimate':
          case 'ai.status':
          case 'ai.error':
            aiListeners.current.forEach((l) => l(msg as AiMessage));
            break;
          case 'health.snapshot':
            if (msg.snapshot && typeof msg.snapshot === 'object') {
              setHealth({ source: msg.snapshot.source ?? null, device: msg.snapshot.device ?? null, latest: msg.snapshot.latest ?? {} });
            }
            break;
          case 'health': {
            const { type: _type, ...event } = msg;
            const e = event as HealthEvent;
            const h = healthRef.current;
            const prev = h.latest[e.kind];
            if (!prev || e.t >= prev.t) setHealth({ ...h, latest: { ...h.latest, [e.kind]: e } });
            const all = healthEvents.current;
            all.push(e);
            if (all.length > HEALTH_HISTORY) all.splice(0, all.length - HEALTH_HISTORY);
            healthListeners.current.forEach((l) => l(e));
            break;
          }
          case 'mode.error':
            setError({ id: ++errorSeq.current, message: String(msg.message ?? '') });
            break;
        }
      };
    };
    open();
    return () => {
      closed = true;
      clearTimeout(retry);
      ws.current?.close();
    };
  }, []);

  const send = useCallback(
    (msg: OutgoingMessage) => ws.current?.readyState === WebSocket.OPEN && ws.current.send(JSON.stringify(msg)),
    [],
  );
  const dismissPermissionRequest = useCallback(() => setPermissionRequest(null), []);
  const dismissError = useCallback(() => setError(null), []);
  /** Subscribe to AI chat messages; returns the unsubscribe function. */
  const onAi = useCallback((l: (m: AiMessage) => void) => {
    aiListeners.current.add(l);
    return () => {
      aiListeners.current.delete(l);
    };
  }, []);

  /** Subscribe to every gesture as it arrives (state batching can merge them); returns the unsubscribe function. */
  const onGesture = useCallback((l: (g: GestureEvent) => void) => {
    gestureListeners.current.add(l);
    return () => {
      gestureListeners.current.delete(l);
    };
  }, []);

  /** Subscribe to raw sample batches as they arrive; returns the unsubscribe function. */
  const onSamples = useCallback((l: (s: Sample[]) => void) => {
    sampleListeners.current.add(l);
    return () => {
      sampleListeners.current.delete(l);
    };
  }, []);

  /** Subscribe to every action log entry as it arrives; returns the unsubscribe function. */
  const onAction = useCallback((l: (a: ActionLogEntry) => void) => {
    actionListeners.current.add(l);
    return () => {
      actionListeners.current.delete(l);
    };
  }, []);

  /** Subscribe to every health event as it arrives; returns the unsubscribe function. */
  const onHealth = useCallback((l: (e: HealthEvent) => void) => {
    healthListeners.current.add(l);
    return () => {
      healthListeners.current.delete(l);
    };
  }, []);

  return {
    connected,
    status,
    gestures,
    mockMotions,
    recording,
    lastSaved,
    samples,
    modeState,
    actions,
    permissionRequest,
    dismissPermissionRequest,
    staleGrants,
    error,
    dismissError,
    onAi,
    onGesture,
    onSamples,
    onAction,
    health,
    /** Same as `health`, as a ref (for callbacks that must not re-subscribe on every heartbeat). */
    healthRef,
    healthEvents,
    onHealth,
    gestureConfig,
    gestureConfigRef,
    rollRef,
    calibration,
    swipeRecording,
    flickRecording,
    send,
  };
}

export type Bridge = ReturnType<typeof useBridge>;
