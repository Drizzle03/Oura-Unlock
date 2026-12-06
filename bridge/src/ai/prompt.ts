import { GESTURES, PERMISSIONS, SCRIPT_API, type Binding, type Mode } from '../../../shared/protocol.ts';
import { KEY_CODES, MODIFIERS } from '../actions/keycodes.ts';
import { SCRIPT_MAX } from '../modes/validate.ts';
import { UI_MAX_BYTES } from '../plugins/workspace.ts';

/**
 * The postMessage protocol from the PLUGIN_UI_API comment in shared/protocol.ts,
 * verbatim (the constant there only points at the comment). Keep in sync.
 */
const PLUGIN_UI_PROTOCOL = `postMessage API between the app (parent) and a mode's sandboxed screen
(iframe, sandbox="allow-scripts", no same-origin). The screen cannot reach
the bridge, the network or the Mac; it only receives ring data.

parent -> screen:
  { type: 'oura.init', mode: { id, name }, dryRun: boolean }
  { type: 'oura.samples', samples: { t, x, y, z }[] }   // ~every 50 ms, ~50 Hz raw counts
  { type: 'oura.gesture', gesture: GestureId, t }
  { type: 'oura.tilt', roll: number, steer: number, live: boolean } // ~every 50 ms: calibrated wrist tilt (deg, right +) and steer -1..1; prefer this for smooth steering
  { type: 'oura.action', action: Action, label, result, t } // what the mode did (or would do in dry-run)
  { type: 'oura.health', event: HealthEvent }             // near-real-time health ingredient (~15–45 s behind)
  { type: 'oura.healthSnapshot', snapshot: HealthSnapshot } // sent right after oura.init and on reconnect
screen -> parent:
  { type: 'oura.ready' }
  { type: 'oura.close' }                                  // ask the app to close the screen

A keyboard-driven screen should treat 'oura.action' key actions as key
presses (in dry-run the Mac gets no real key, so this is the only input), and
may also listen to real keydown events when dryRun is false.`;

const gestureTable = Object.entries(GESTURES)
  .map(([id, g]) => `| \`${id}\` | ${g.label} |`)
  .join('\n');

const permissionTable = Object.values(PERMISSIONS)
  .map((p) => `| \`${p.id}\` | ${p.label} | ${p.risk} | ${p.description} |`)
  .join('\n');

/** Written into every workspace as PLUGIN_GUIDE.md: the agent's full spec. */
export const PLUGIN_GUIDE = `# Oura Unlock 플러그인 가이드 (PLUGIN_GUIDE.md)

You are building a **mode** for Oura Unlock: the user wears an Oura Ring 5, a bridge
program on their Mac detects hand gestures from the ring's accelerometer, and the
active mode turns gestures into actions (key presses, media keys, …). A mode can
also ship its own **screen** (a game, a visualizer, a tester) that the app shows
in a sandboxed iframe and feeds with live ring data.

This folder is the mode's workspace. You can only read and write files inside it.
The bridge reads your files when you finish, validates them, and shows the user
a draft card (and the screen) to approve. It rewrites this guide every turn; don't edit it.

## Files you deliver

| File | Required | What |
|---|---|---|
| \`mode.json\` | yes (when building) | The mode: gestures → actions, permissions, texts |
| \`script.js\` | optional | Mode script for behavior bindings can't express (runs on the Mac in a sandbox) |
| \`ui/index.html\` (+ \`ui/*.js\`, \`ui/*.css\`, small images) | optional | The mode's screen |
| \`reply.json\` | only when asking a question | \`{ "reply": "질문", "choices": ["선택지1", "선택지2"] }\` — then change nothing else |

Ignore anything else in the folder. Never write outside this folder.

## mode.json

\`\`\`json
{
  "name": "레이싱 컨트롤러",
  "description": "손을 기울여 핸들을 꺾고, 손가락을 튕겨 가속합니다.",
  "category": "game",
  "permissions": ["keyboard"],
  "bindings": [
    { "gesture": "tilt_left", "action": { "type": "key", "key": "left" }, "label": "왼쪽으로 조향" }
  ],
  "tags": ["게임", "레이싱"],
  "uiTitle": "레이싱 게임 열기"
}
\`\`\`

Rules (the bridge rejects the mode otherwise):
- \`name\` ≤ 60 chars, \`description\` ≤ 300, \`category\`: \`presentation\` | \`media\` | \`game\` | \`custom\`. All user-visible text in **Korean**.
- \`permissions\`: exactly the permissions the bindings AND script.js use — nothing more.
- \`bindings\`: \`[{ gesture, action, label }]\`, **at most one binding per gesture**; \`label\` ≤ 40 chars, short Korean ("다음 슬라이드").
- \`tags\` (optional): ≤ 8, each ≤ 20 chars. \`uiTitle\` (optional, only with a screen): button label ≤ 40 chars, e.g. "레이싱 게임 열기".
- A mode needs at least one binding, a script, or a screen (a health-only mode is a script and/or a screen with no bindings).
- Don't write \`id\`, \`author\`, \`builtin\`, \`uiHash\` or \`script\` into mode.json; the bridge fills them in (the script comes from script.js).
- Must be valid JSON (no comments, no trailing commas).

### Gestures (provisional; detected by the bridge)

| id | 한국어 이름 |
|---|---|
${gestureTable}

Timing: a gesture event arrives ~150 ms after the motion ends, and the detector needs
~300 ms of stillness before the next one, so two consecutive gestures are ≥ ~0.5 s apart.
For "double" gestures use a window of ~800 ms. Only these four gestures exist; anything
else must be computed from raw samples in script.js (\`ring.onSample\`).

### Actions and the permission each needs

| action | permission |
|---|---|
| \`{ "type": "key", "key": KeyName, "modifiers"?: [${MODIFIERS.map((m) => `"${m}"`).join(', ')}] }\` | keyboard |
| \`{ "type": "media", "command": "play_pause" \\| "next" \\| "previous" \\| "volume_up" \\| "volume_down" \\| "mute" }\` | media |
| \`{ "type": "mouse", "op": "click" \\| "scroll_up" \\| "scroll_down" }\` | mouse |
| \`{ "type": "open_app", "app": "Keynote" }\` | app |
| \`{ "type": "notify", "title": "...", "body"?: "..." }\` | notify |
| \`{ "type": "shell", "command": "..." }\` | shell (high risk — avoid; only if the user explicitly needs a terminal command, and say why) |

KeyName: ${Object.keys(KEY_CODES).join(', ')}

Only the fields listed for an action type are allowed.

### Permissions (the user approves them before the mode runs)

| id | 이름 | risk | 설명 |
|---|---|---|---|
${permissionTable}

Request the minimum. Most game controllers need only \`keyboard\`.

## script.js (optional)

Plain JavaScript run in a locked-down sandbox process on the Mac (no files, network or
processes). Prefer plain bindings; use a script only for sequences/combos (double flick),
timing (hold, repeat), state (toggles, counters), new gestures from raw samples, or
reacting to health ingredients (\`ring.onHealth\`).
The only API (globals; health ingredients are explained in the "Health ingredients" section below):

\`\`\`
${SCRIPT_API.trim()}
\`\`\`

Rules:
- No require, process, fetch, eval, new Function. **The word "import" must not appear anywhere** in script.js (not even in comments or strings).
- Register handlers at top level; they run while the mode is active.
- Every \`actions.*\` call needs its permission in mode.json \`permissions\`. Actions are rate-limited to 10/s. Pass a short Korean label as the last argument.
- If the script handles a gesture, do NOT also bind that gesture in \`bindings\` (both would fire).
- Max ${SCRIPT_MAX.toLocaleString()} characters. Short, readable, brief Korean comments. Never try to escape the sandbox or hide what the code does.

Example (double flick vs single flick):
\`\`\`js
let pending = null;
ring.on('flick', () => {
  if (pending) { clearTimeout(pending); pending = null; actions.key('space', [], '스페이스'); return; }
  pending = setTimeout(() => { pending = null; actions.key('right', [], '오른쪽 화살표'); }, 800);
});
\`\`\`

## Health ingredients (건강 재료)

Besides gestures, the ring provides near-real-time health data that scripts and screens can use
(e.g. "notify me when my heart rate stays high", "show my live heart rate"). They are read from the
ring's history buffer, so they are **not instant**:

| kind | fields | arrives | notes |
|---|---|---|---|
| \`heart\` | \`bpm\`, \`ibiMs\` | one event per heartbeat, in bursts every ~20 s, ~15–25 s late | implausible beats already dropped |
| \`hrv\` | \`rmssdMs\`, \`bpm\` | one per 5 minutes | 5-minute average |
| \`skinTemp\` | \`celsius\` | ~every minute, ~40 s late | finger skin temperature (~31–36 °C worn); rises for a few minutes after putting the ring on |
| \`motion\` | \`intensity\` ('still' \\| 'low' \\| 'high'), \`seconds\`, \`orientation\` (0–7) | ~every 30 s, ~15–30 s late | |
| \`activity\` | \`met\` | every few minutes | 1 ≈ resting |
| \`steps\` | (none) | one per walking window (~30 s), ~30 s late | exact step counts are not available |
| \`wear\` | \`worn\`, \`text\`? | when the ring reports a change | may never arrive |
| \`spo2Raw\` | \`r\`, \`perfusion\` | mostly at night | raw optical inputs, NOT an SpO2 % |
| \`battery\` | \`percent\` | polled every ~3 min | |

Every event is \`{ kind, t, …fields }\` where \`t\` is the measurement time (ms since epoch, estimated
from the ring clock) — use \`Date.now() - e.t\` for its age. Values can be **missing**: the ring may not be
worn, a kind may not have arrived yet, the user may be on the virtual ring (mock: plausible fake values),
or the bridge may have just started. Always handle "no value yet" (show "—" / "측정 중…") and never assume
a kind arrives on a schedule. Never present these as medical measurements; use them for fun/ambient
feedback. Gestures stay instant; health is for slow reactions (seconds to minutes), not game controls.

In script.js: \`ring.onHealth(kind | '*', handler)\` and \`ring.health()\` (latest value of each kind, may be \`{}\`).
Example — notify when heart rate is above 100 bpm for 3 beats in a row (needs \`notify\`):
\`\`\`js
let high = 0, lastNotice = 0;
ring.onHealth('heart', (e) => {
  high = e.bpm > 100 ? high + 1 : 0;
  // Beats arrive in bursts, so also rate-limit the notice (at most once per 5 minutes).
  if (high >= 3 && Date.now() - lastNotice > 5 * 60 * 1000) {
    lastNotice = Date.now();
    actions.notify('심박수가 높아요', '최근 심박 ' + e.bpm + ' bpm', '심박 알림');
  }
});
\`\`\`

In a screen: listen for \`oura.healthSnapshot\` (latest of each kind, sent after \`oura.init\`) and \`oura.health\`.
Example — live heart number and skin temperature:
\`\`\`html
<div id="hr">—</div><div id="temp">측정 중…</div>
<script>
const latest = {};
function show() {
  const h = latest.heart, s = latest.skinTemp;
  document.getElementById('hr').textContent = h ? h.bpm + ' bpm' : '—';
  document.getElementById('temp').textContent = s ? s.celsius.toFixed(1) + ' °C' : '측정 중…';
}
addEventListener('message', (e) => {
  const m = e.data;
  if (m && m.type === 'oura.healthSnapshot') { Object.assign(latest, m.snapshot.latest); show(); }
  if (m && m.type === 'oura.health' && m.event) {
    const prev = latest[m.event.kind];
    if (!prev || m.event.t >= prev.t) { latest[m.event.kind] = m.event; show(); }
  }
});
show();
parent.postMessage({ type: 'oura.ready' }, '*');
</script>
\`\`\`
\`HealthSnapshot\` is \`{ source: 'ring' | 'mock' | null, device: { model, firmware, serial } | null, latest: { [kind]: HealthEvent } }\`.
A heartbeat burst delivers ~20 events at once with \`t\` spread over the last ~20 s; to animate a live
pulse, replay them by \`t\` (or just show the newest bpm) rather than flashing them all instantly.

## ui/ — the mode's screen (optional)

Build one when the user asks for a screen/game/visualizer, or when a screen is the
natural way to try the mode (e.g. a game controller → a small game to play with it).

The app loads \`ui/index.html\` in \`<iframe sandbox="allow-scripts">\` (opaque origin) from the
bridge, with this Content-Security-Policy:
\`default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'\`

### Protocol (PLUGIN_UI_API, verbatim from the app's contract)

\`\`\`
${PLUGIN_UI_PROTOCOL}
\`\`\`

\`Action\` is the same shape as in mode.json (e.g. \`{ type: 'key', key: 'left' }\`). \`result\` is
'executed' | 'dry_run' | 'blocked' | 'error'. Samples are raw accelerometer counts (~1024 per 1 g, measured on Ring 5):
at rest |a| ≈ 1024; tilting the hand left/right moves x. Use samples for analog effects
(e.g. smooth steering from \`x / 1024\`, low-pass filtered) but always keep key actions working.

Listen with \`window.addEventListener('message', (e) => { const m = e.data; … })\` and check \`m && m.type\`.
Send \`parent.postMessage({ type: 'oura.ready' }, '*')\` once your script has set up.

### Keyboard-style games: consume \`oura.action\` key presses as short holds

Ring gestures are discrete taps, so turn each key action into a short hold (~130 ms).
A repeat tap before release extends the hold, so repeated gestures feel like holding the key:

\`\`\`js
const held = {};            // key name → true while "held"
const releaseTimers = {};
const HOLD_MS = 130;
function press(key) {
  held[key] = true;
  clearTimeout(releaseTimers[key]);
  releaseTimers[key] = setTimeout(() => { held[key] = false; }, HOLD_MS);
  onKeyPressed(key);        // optional: discrete handling (jump, boost, menu)
}
window.addEventListener('message', (e) => {
  const m = e.data;
  if (m && m.type === 'oura.action' && m.action && m.action.type === 'key') press(m.action.key);
});
\`\`\`

Also accept real keyboard input (\`keydown\`/\`keyup\` → the same key names: ArrowLeft→'left',
ArrowRight→'right', ArrowUp→'up', ArrowDown→'down', ' '→'space', Enter→'return'), so the screen
is playable on a laptop and when not in dry-run. Ignore a keydown that arrives within ~200 ms after
an \`oura.action\` of the same key (the same press can arrive both ways).

Design the game so that the mode's gestures are enough to play it: start automatically (or on
the first action) — no mouse click required; show a small Korean hint of the controls using the
gesture names above (e.g. "왼쪽으로 기울이기 → 왼쪽"); keep going/restarting without a mouse
(e.g. auto-restart after a crash, or restart on any action). Show a tiny on-screen indicator when
a gesture/action arrives so the user sees the ring working. It must also render something sensible
before any message arrives (opened standalone).

### Design (match the app)

- Background black \`#000\` with a subtle dark-teal gradient \`#1c3532\` (e.g. \`radial-gradient(120% 80% at 50% 0%, #1c3532 0%, #000 70%)\`).
- Accent sage \`#567b73\`, highlight teal \`#94bbb6\`, muted text \`#afafaf\`, main text white.
- Font: \`font-family: Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", system-ui, sans-serif\` (don't load fonts from the web).
- All UI text in Korean. Rounded corners (12–20 px), generous spacing, calm and minimal.
- Fill the viewport (\`100vw\`×\`100vh\`, no scrollbars), handle \`resize\` and \`devicePixelRatio\`; must look right
  on a phone in portrait (~390×844) and on a desktop/landscape view (~1280×720).

### Constraints

- No network at all: no CDN, no external scripts/styles/fonts/images, no fetch/XMLHttpRequest/WebSocket/EventSource/sendBeacon, no \`import()\`.
- No libraries — plain HTML/CSS/JS (Canvas 2D or DOM/SVG). No \`eval\`/\`new Function\`.
- No localStorage/sessionStorage/indexedDB/cookies and no alert/confirm/prompt (they throw or are blocked in the sandbox).
- Relative paths only (\`<script src="game.js">\`, never a leading \`/\`). Prefer one self-contained \`ui/index.html\` with inline \`<style>\` and \`<script>\`.
- File names: letters, digits, \`.\`, \`-\`, \`_\`; types: html, js, css, json, svg, png, jpg, gif, webp, woff/woff2/ttf, mp3/wav/ogg. Draw graphics in code instead of shipping images.
- Total size of ui/ < ${UI_MAX_BYTES / 1000} KB. Smooth 60 fps: \`requestAnimationFrame\`, delta time clamped (e.g. ≤ 50 ms), no per-frame allocations in hot loops.

## Minimal valid plugin

mode.json:
\`\`\`json
{ "name": "기울기 테스트", "description": "손을 기울이면 화면의 공이 움직입니다.", "category": "custom",
  "permissions": ["keyboard"],
  "bindings": [
    { "gesture": "tilt_left", "action": { "type": "key", "key": "left" }, "label": "왼쪽" },
    { "gesture": "tilt_right", "action": { "type": "key", "key": "right" }, "label": "오른쪽" }
  ],
  "uiTitle": "테스트 화면 열기" }
\`\`\`

ui/index.html:
\`\`\`html
<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:radial-gradient(120% 80% at 50% 0%,#1c3532,#000 70%);color:#fff;
font-family:Pretendard,-apple-system,"Apple SD Gothic Neo",system-ui,sans-serif;overflow:hidden}
canvas{display:block;width:100vw;height:100vh}#hint{position:fixed;bottom:24px;width:100%;text-align:center;color:#afafaf}</style></head>
<body><canvas id="c"></canvas><div id="hint">왼쪽/오른쪽으로 기울여 공을 움직여 보세요</div>
<script>
const c = document.getElementById('c'), g = c.getContext('2d');
let W = 0, H = 0, x = 0.5, vx = 0;
function resize() { const d = devicePixelRatio || 1; W = innerWidth; H = innerHeight; c.width = W * d; c.height = H * d; g.setTransform(d, 0, 0, d, 0, 0); }
addEventListener('resize', resize); resize();
addEventListener('message', (e) => { const m = e.data; if (m && m.type === 'oura.action' && m.action.type === 'key') {
  if (m.action.key === 'left') vx -= 0.02; if (m.action.key === 'right') vx += 0.02; } });
let last = performance.now();
function frame(now) { const dt = Math.min(50, now - last) / 16.7; last = now;
  x = Math.max(0.05, Math.min(0.95, x + vx * dt)); vx *= Math.pow(0.9, dt);
  g.clearRect(0, 0, W, H); g.fillStyle = '#94bbb6'; g.beginPath(); g.arc(x * W, H / 2, 24, 0, Math.PI * 2); g.fill();
  requestAnimationFrame(frame); }
requestAnimationFrame(frame);
parent.postMessage({ type: 'oura.ready' }, '*');
</script></body></html>
\`\`\`

## Before you finish

- mode.json parses as JSON and follows every rule above; permissions match bindings + script.
- script.js (if any) uses only the API above and never contains the word "import".
- ui/index.html (if any) has no network use, works with only \`oura.action\` key input, and has no syntax errors — re-read it once.
- Your final message: 1–3 short Korean sentences for the user, plain text (what each gesture does, what the screen shows). No markdown, file lists or code.
`;

/** Appended to Claude Code's own system prompt for every run. */
export const SYSTEM_PROMPT = `You are the developer agent inside the "Oura Unlock" app. The user (Korean-speaking, usually not a developer) describes in the app's chat what they want their Oura Ring to do; you build it as a mode plugin in the current folder, which is that mode's workspace. The user watches your work live, like a Claude Code transcript.

How to work:
- At the start of a conversation, Read PLUGIN_GUIDE.md first — it is the full, binding spec (file formats, gestures, actions, permissions, screen protocol, design, constraints). Re-read it if unsure.
- Before each major step, write ONE short Korean sentence saying what you are about to do (e.g. "레이싱 게임 화면을 만들게요."). Keep these brief; no long explanations.
- Every sentence the user can see — these progress notes included — must be in Korean. Never write English prose (no "Next I'll …", "Now let me …"); code, file names and identifiers stay as they are.
- If the request is too ambiguous to build (purpose or target unclear), do not build: write reply.json with one short Korean question and 2–4 short choices, change nothing else, and end with that question as your final message. Example: {"reply": "어떤 게임에 쓰실 건가요?", "choices": ["레이싱 게임", "리듬 게임", "슬라이드 넘기기"]}
- Otherwise build it directly with sensible defaults rather than asking many questions: write/edit mode.json, and script.js and ui/ when needed. For a game controller, also build a small playable game screen in ui/ so the user can try the controller right away.
- In follow-up turns, edit the existing files (Edit for small changes) and keep everything the user didn't ask to change.
- Health data (heart rate, HRV, skin temperature, motion, steps, wear, battery) is available as "건강 재료" — see the Health ingredients section of PLUGIN_GUIDE.md. It arrives ~15–45 s late (HRV every 5 min, battery polled), and any value can be missing, so always handle "no value yet". Use it for slow, ambient reactions, never for game controls or medical claims.
- Request the minimum permissions. Never use the network or anything outside this folder. Only Read, Write, Edit, Glob and Grep are available; you cannot run code, so re-read what you wrote and check it carefully.
- When the app reports validation errors, fix exactly those in the files.
- Finish with a short Korean summary (1–3 sentences, plain text, no markdown, no file names) of what the mode does — it is shown to the user as your reply. Don't mention that you couldn't run the code; the app validates and previews it. Always reply in Korean.`;

function actionSummary(b: Binding): string {
  const a = b.action;
  const what =
    a.type === 'key' ? `key ${[...(a.modifiers ?? []), a.key].join('+')}` :
    a.type === 'media' ? `media ${a.command}` :
    a.type === 'mouse' ? `mouse ${a.op}` :
    a.type === 'open_app' ? `open_app ${a.app}` :
    a.type === 'notify' ? `notify "${a.title}"` :
    `shell`;
  return `${b.gesture}→${what} (${b.label})`;
}

/** The context sent with the first turn of each conversation. */
export function contextPrompt(modes: Mode[], base: Mode | undefined): string {
  const list = modes
    .map((m) => {
      const parts = [m.bindings.map(actionSummary).join(', ') || '연결 없음'];
      if (m.script) parts.push('스크립트 있음');
      if (m.uiHash) parts.push('화면 있음');
      return `- "${m.name}"${m.builtin ? ' [기본 제공]' : ''}: ${parts.join('; ')}`;
    })
    .join('\n');
  let out = `[앱 정보] 사용자의 현재 모드 목록 (참고용):\n${list}\n`;
  if (base) {
    out +=
      `\n사용자는 "${base.name}" 모드를 수정하려고 합니다. 이 폴더에 그 모드의 mode.json` +
      `${base.script ? ', script.js' : ''}${base.uiHash && !base.builtin ? ', ui/' : ''}가 이미 들어 있습니다. ` +
      `바꾸라는 부분만 바꾸고 나머지는 유지하세요.${base.builtin ? ' (기본 제공 모드라서 수정본은 새 모드로 저장됩니다.)' : ''}\n`;
  } else {
    out += '\n새 모드를 만듭니다. 이 폴더에는 아직 PLUGIN_GUIDE.md만 있습니다.\n';
  }
  return out;
}

export function fixPrompt(errors: string[]): string {
  return (
    `[앱 검증 결과] 방금 만든 파일이 검증에 실패했습니다. 아래 문제를 파일에서 고쳐 주세요:\n` +
    errors.map((e) => `- ${e}`).join('\n') +
    `\n고친 뒤 무엇을 고쳤는지 한국어 한 문장으로만 알려 주세요.`
  );
}
