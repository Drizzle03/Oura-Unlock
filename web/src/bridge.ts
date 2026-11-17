import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActionLogEntry, ClientMessage, ModeState, PermissionId, ServerMessage } from '../../shared/protocol.ts';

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
  message?: string;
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
  | { type: 'record.start'; label: string }
  | { type: 'record.stop' };

export type OutgoingMessage = ClientMessage | LabMessage;

export type AiMessage = Extract<ServerMessage, { type: 'ai.reply' | 'ai.status' | 'ai.error' }>;

// The bridge runs on the same Mac; using the page's host lets a phone on the
// same Wi-Fi reach it too.
const URL = `ws://${location.hostname}:8787`;
const HISTORY = 50 * 8; // ~8 s at 50 Hz
const ACTION_LOG = 30;

/** Single shared connection to the Mac bridge. */
export function useBridge() {
  const ws = useRef<WebSocket | null>(null);
  const samples = useRef<Sample[]>([]);
  const modeStateRef = useRef<ModeState | null>(null);
  const errorSeq = useRef(0);
  const aiListeners = useRef(new Set<(m: AiMessage) => void>());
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
      sock.onopen = () => setConnected(true);
      sock.onclose = () => {
        setConnected(false);
        if (!closed) retry = window.setTimeout(open, 1000);
      };
      sock.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        switch (msg.type) {
          case 'hello':
            setStatus(msg.status);
            setMockMotions(msg.mockMotions ?? []);
            setRecording(msg.recording ?? null);
            if (msg.modeState) setModeState(msg.modeState);
            break;
          case 'status':
            setStatus({ kind: msg.kind, state: msg.state, message: msg.message });
            break;
          case 'samples': {
            const all = samples.current.concat(msg.samples);
            samples.current = all.length > HISTORY ? all.slice(-HISTORY) : all;
            break;
          }
          case 'gesture':
            setGestures((g) => [msg, ...g].slice(0, 20));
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
            break;
          }
          case 'ai.reply':
          case 'ai.status':
          case 'ai.error':
            aiListeners.current.forEach((l) => l(msg as AiMessage));
            break;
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
    send,
  };
}

export type Bridge = ReturnType<typeof useBridge>;
