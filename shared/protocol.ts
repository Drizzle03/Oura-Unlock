/**
 * Contract between bridge and web: modes, permissions, and WebSocket messages.
 * Both sides import this file; change it here first, then update both.
 */

// ── Permissions ─────────────────────────────────────────────────────────────

export type PermissionId = 'keyboard' | 'media' | 'mouse' | 'app' | 'notify' | 'shell';

export type Risk = 'low' | 'medium' | 'high';

export interface PermissionInfo {
  id: PermissionId;
  label: string;
  description: string;
  risk: Risk;
}

export const PERMISSIONS: Record<PermissionId, PermissionInfo> = {
  keyboard: { id: 'keyboard', label: '키보드 입력', description: '맥에 키 입력을 보냅니다 (예: →, 스페이스).', risk: 'medium' },
  media: { id: 'media', label: '미디어 제어', description: '재생/일시정지, 다음 곡, 볼륨을 조절합니다.', risk: 'low' },
  mouse: { id: 'mouse', label: '마우스 제어', description: '클릭하거나 스크롤합니다.', risk: 'medium' },
  app: { id: 'app', label: '앱 실행', description: '맥의 앱을 열거나 앞으로 가져옵니다.', risk: 'medium' },
  notify: { id: 'notify', label: '알림 표시', description: '맥에 알림을 띄웁니다.', risk: 'low' },
  shell: { id: 'shell', label: '명령 실행', description: '터미널 명령을 실행합니다. 맥의 거의 모든 것을 바꿀 수 있습니다.', risk: 'high' },
};

// ── Gestures ────────────────────────────────────────────────────────────────

/** Gesture ids detectors may emit. Provisional until the gesture set is decided. */
export type GestureId = 'tilt_left' | 'tilt_right' | 'flick' | 'shake' | 'swipe_left' | 'swipe_right';

export const GESTURES: Record<GestureId, { label: string }> = {
  tilt_left: { label: '왼쪽으로 기울이기' },
  tilt_right: { label: '오른쪽으로 기울이기' },
  flick: { label: '손가락 튕기기' },
  shake: { label: '손 흔들기' },
  swipe_left: { label: '왼쪽으로 넘기기' },
  swipe_right: { label: '오른쪽으로 넘기기' },
};

// ── Actions ─────────────────────────────────────────────────────────────────

export type KeyName =
  | 'left' | 'right' | 'up' | 'down' | 'space' | 'return' | 'escape' | 'tab'
  | 'page_up' | 'page_down' | 'home' | 'end'
  | 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'm'
  | 'n' | 'o' | 'p' | 'q' | 'r' | 's' | 't' | 'u' | 'v' | 'w' | 'x' | 'y' | 'z'
  | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';

export type Modifier = 'command' | 'shift' | 'option' | 'control';

export type MediaCommand = 'play_pause' | 'next' | 'previous' | 'volume_up' | 'volume_down' | 'mute';

export type Action =
  | { type: 'key'; key: KeyName; modifiers?: Modifier[] }
  | { type: 'media'; command: MediaCommand }
  | { type: 'mouse'; op: 'click' | 'scroll_up' | 'scroll_down' }
  | { type: 'open_app'; app: string }
  | { type: 'notify'; title: string; body?: string }
  | { type: 'shell'; command: string };

/** The permission each action type needs. */
export const ACTION_PERMISSION: Record<Action['type'], PermissionId> = {
  key: 'keyboard',
  media: 'media',
  mouse: 'mouse',
  open_app: 'app',
  notify: 'notify',
  shell: 'shell',
};

// ── Modes ───────────────────────────────────────────────────────────────────

export type ModeCategory = 'presentation' | 'media' | 'game' | 'custom';

export interface Binding {
  gesture: GestureId;
  action: Action;
  /** Human label shown in the UI, e.g. "다음 슬라이드". */
  label: string;
}

export interface Mode {
  id: string;
  name: string;
  description: string;
  category: ModeCategory;
  author: string;
  /** Built-in templates cannot be edited or deleted. */
  builtin: boolean;
  /** Every permission the bindings and script need; must cover ACTION_PERMISSION of each binding. */
  permissions: PermissionId[];
  bindings: Binding[];
  /**
   * Optional JavaScript run in a sandboxed process (see SCRIPT_API below). Lets
   * the AI build behavior that bindings can't express, including new gestures
   * from raw samples. Part of the grant hash: any edit needs re-approval.
   */
  script?: string;
  tags?: string[];
  /**
   * Set when the mode ships its own screen (an AI-built game, player, etc.),
   * served by the bridge at `http://<bridge-host>:8787/plugins/<mode id>/ui/index.html`
   * and shown in a sandboxed iframe (see PLUGIN_UI_API). The value is a content
   * hash of the ui/ folder, computed by the bridge; it is part of the grant hash.
   */
  uiHash?: string;
  /** Button label for opening the mode's screen, e.g. "레이싱 게임 열기". */
  uiTitle?: string;
}

/**
 * postMessage API between the app (parent) and a mode's sandboxed screen
 * (iframe, sandbox="allow-scripts", no same-origin). The screen cannot reach
 * the bridge, the network or the Mac; it only receives ring data.
 *
 * parent -> screen:
 *   { type: 'oura.init', mode: { id, name }, dryRun: boolean }
 *   { type: 'oura.samples', samples: { t, x, y, z }[] }   // ~every 50 ms, ~50 Hz raw counts
 *   { type: 'oura.gesture', gesture: GestureId, t }
 *   { type: 'oura.tilt', roll: number, steer: number, live: boolean } // ~every 50 ms: calibrated wrist tilt (deg, right +) and steer -1..1; prefer this for smooth steering
 *   { type: 'oura.action', action: Action, label, result, t } // what the mode did (or would do in dry-run)
 *   { type: 'oura.health', event: HealthEvent }             // near-real-time health ingredient (~15–45 s behind)
 *   { type: 'oura.healthSnapshot', snapshot: HealthSnapshot } // sent right after oura.init and on reconnect
 * screen -> parent:
 *   { type: 'oura.ready' }
 *   { type: 'oura.close' }                                  // ask the app to close the screen
 *
 * A keyboard-driven screen should treat 'oura.action' key actions as key
 * presses (in dry-run the Mac gets no real key, so this is the only input), and
 * may also listen to real keydown events when dryRun is false.
 */
export const PLUGIN_UI_API = 'see comment above PLUGIN_UI_API in shared/protocol.ts';

/**
 * The only API a mode script sees (globals; no require/import, no fs/net).
 * Every `actions.*` call is checked against the mode's granted permissions at
 * call time and logged like a binding. Kept as text so the AI prompt and the
 * docs can use the same source.
 */
export const SCRIPT_API = `
// Gestures detected by the bridge (ids: ${'tilt_left | tilt_right | flick | shake | swipe_left | swipe_right'})
//   swipe_left / swipe_right: the hand sweeps sideways (like turning a page); learned per user in the Sensor Lab
ring.on(gesture: GestureId, handler: () => void): void
// Raw accelerometer samples, ~50 Hz, raw counts (about 1024 per 1 g, measured on Ring 5)
ring.onSample(handler: (s: { t: number; x: number; y: number; z: number }) => void): void
// Health ingredients (near-real-time, ~15–45 s behind; see HealthEvent in the docs):
//   kinds: 'heart' {bpm, ibiMs} | 'hrv' {rmssdMs, bpm} | 'skinTemp' {celsius} | 'motion' {intensity, seconds, orientation}
//          'wear' {worn} | 'spo2Raw' {r, perfusion} | 'activity' {met} | 'steps' {} | 'battery' {percent}
ring.onHealth(kind: HealthKind | '*', handler: (e: HealthEvent) => void): void
ring.health(): Partial<Record<HealthKind, HealthEvent>>   // latest value of each kind (may be empty)

actions.key(key: KeyName, modifiers?: Modifier[], label?: string): void        // permission: keyboard
actions.media(command: MediaCommand, label?: string): void                      // permission: media
actions.mouse(op: 'click' | 'scroll_up' | 'scroll_down', label?: string): void // permission: mouse
actions.openApp(app: string, label?: string): void                              // permission: app
actions.notify(title: string, body?: string, label?: string): void              // permission: notify
actions.shell(command: string, label?: string): void                            // permission: shell

log(...args: unknown[]): void   // shows in the bridge console
setTimeout / clearTimeout / setInterval / clearInterval / Date / Math are available.
`;

/**
 * A user's approval of a mode's permissions. `modeHash` pins the approval to
 * the exact mode content: if the mode changes (AI edit, community update), the
 * grant no longer applies and the user is asked again.
 */
export interface Grant {
  modeId: string;
  modeHash: string;
  permissions: PermissionId[];
  grantedAt: number;
}

export type ActionResult = 'executed' | 'dry_run' | 'blocked' | 'error';

export interface ActionLogEntry {
  t: number;
  modeId: string;
  /** 'script' when the action came from the mode's script rather than a binding. */
  gesture: GestureId | 'script';
  label: string;
  action: Action;
  result: ActionResult;
  message?: string;
}

/** macOS-level permission the bridge process needs to send input. */
export interface SystemStatus {
  /** null = not checked yet. */
  accessibility: boolean | null;
}

// ── Health ingredients ─────────────────────────────────────────────────────
//
// Read from the ring's history buffer WITHOUT acknowledging it (the official app
// still gets everything). Near-real-time: each event arrives ~15–45 s after the
// ring measured it, except battery (polled) and hrv (5-minute averages).
// `t` is the measurement time in ms since epoch (estimated from the ring clock).

export type HealthKind = 'heart' | 'hrv' | 'skinTemp' | 'motion' | 'wear' | 'spo2Raw' | 'activity' | 'steps' | 'battery';

export type HealthEvent =
  /** One heartbeat (implausible beats already dropped). ~20 s delay. */
  | { kind: 'heart'; t: number; bpm: number; ibiMs: number }
  /** 5-minute average heart-rate variability. */
  | { kind: 'hrv'; t: number; rmssdMs: number; bpm: number }
  /** Skin temperature at the finger. Rises for a few minutes after putting the ring on. */
  | { kind: 'skinTemp'; t: number; celsius: number }
  /** Motion summary over `seconds`; intensity derived from the ring's own counters. */
  | { kind: 'motion'; t: number; intensity: 'still' | 'low' | 'high'; seconds: number; orientation: number }
  /** Ring put on / taken off, as the ring reports it. */
  | { kind: 'wear'; t: number; worn: boolean; text?: string }
  /** Raw optical SpO2 inputs (R ratio, perfusion index); converting to % needs calibration. Mostly at night. */
  | { kind: 'spo2Raw'; t: number; r: number; perfusion: number }
  /** Activity level in MET (1 ≈ resting). */
  | { kind: 'activity'; t: number; met: number }
  /** The ring detected a walking/gait window (~30 s). Exact step counts need Oura's model. */
  | { kind: 'steps'; t: number }
  /** Battery level, polled every few minutes. */
  | { kind: 'battery'; t: number; percent: number };

export interface RingDevice {
  model: string;
  firmware: string;
  serial: string;
}

export interface HealthSnapshot {
  /** Where health data comes from right now (null = none). The mock source emits plausible fake values. */
  source: 'ring' | 'mock' | null;
  device: RingDevice | null;
  /** Latest event of each kind seen since the bridge started. */
  latest: Partial<Record<HealthKind, HealthEvent>>;
}

// ── WebSocket messages ──────────────────────────────────────────────────────

/** Mode-related state, sent in full on connect and whenever it changes. */
export interface ModeState {
  modes: Mode[];
  activeModeId: string | null;
  grants: Grant[];
  dryRun: boolean;
  /** Show the on-screen gesture HUD on the Mac (floats above every app). */
  overlay: boolean;
  /**
   * Set while a web screen (game, demo slides) consumes gestures itself: the
   * bridge still detects and broadcasts gestures but runs no mode actions.
   */
  actionsSuspended: boolean;
  system: SystemStatus;
}

// ── AI mode builder ─────────────────────────────────────────────────────────

export interface AiReply {
  conversationId: string;
  /** Assistant message shown in the chat. */
  reply: string;
  /** Optional quick-reply options (rendered as radio choices, like the mockup). */
  choices?: string[];
  /** Proposed mode, not yet saved. Saving + activating goes through the normal mode.save / grant flow. */
  draft?: Mode;
}

/** One step of the AI developer's work, streamed like Claude Code's transcript. */
export interface AiProgress {
  conversationId: string;
  /** Stable per step so 'running' can be updated to 'done'/'error'. */
  stepId: string;
  kind: 'thinking' | 'text' | 'read' | 'write' | 'edit' | 'search' | 'check' | 'fix' | 'preview';
  /** Short Korean line, e.g. "ui/index.html 작성", "모드 검증". */
  title: string;
  /** Optional detail: file path, line counts ("+120줄"), validator message, or streamed assistant text. */
  detail?: string;
  /**
   * kind 'preview': screenshot of the screen being built, as a path on the bridge
   * HTTP server (e.g. "/plugins/<id>/.previews/3.png"); prefix with the bridge origin.
   */
  image?: string;
  status: 'running' | 'done' | 'error';
  t: number;
}

/** Rough time estimate for the running AI turn; re-sent whenever it changes. */
export interface AiEstimate {
  conversationId: string;
  /** Current phase, Korean, e.g. "계획 중", "화면 만드는 중", "검증 중". */
  phase: string;
  /** 0..1 best-effort overall progress. */
  progress: number;
  /** Estimated seconds remaining; null while unknown. */
  remainingSeconds: number | null;
  elapsedSeconds: number;
}

export type ServerMessage =
  | ({ type: 'modes' } & ModeState)
  | ({ type: 'health' } & HealthEvent)
  | { type: 'health.snapshot'; snapshot: HealthSnapshot }
  | ({ type: 'ai.progress' } & AiProgress)
  | ({ type: 'ai.estimate' } & AiEstimate)
  | ({ type: 'ai.reply' } & AiReply)
  | { type: 'ai.status'; conversationId: string; state: 'thinking' | 'idle' }
  | { type: 'ai.error'; conversationId: string; message: string }
  /** Activation was refused because these permissions are not granted. */
  | { type: 'permission.request'; modeId: string; missing: PermissionId[] }
  | ({ type: 'action' } & ActionLogEntry)
  | { type: 'mode.error'; message: string };

export type ClientMessage =
  | { type: 'mode.activate'; id: string }
  | { type: 'mode.deactivate' }
  /** Approves all of the mode's current permissions (pinned to its current hash). */
  | { type: 'permission.grant'; modeId: string }
  | { type: 'permission.revoke'; modeId: string }
  | { type: 'mode.save'; mode: Mode }
  | { type: 'mode.delete'; id: string }
  | { type: 'settings.dryRun'; value: boolean }
  | { type: 'settings.overlay'; value: boolean }
  /** Sent by a web screen that handles gestures itself; auto-cleared when that client disconnects. */
  | { type: 'actions.suspend'; value: boolean }
  /** Run the binding for `gesture` in the active mode as if the gesture fired. */
  | { type: 'action.test'; gesture: GestureId }
  | { type: 'system.check' }
  /** One user turn. `baseModeId` = the mode being edited, if the chat was opened from a mode. */
  | { type: 'ai.chat'; conversationId: string; text: string; baseModeId?: string }
  | { type: 'ai.reset'; conversationId: string };
