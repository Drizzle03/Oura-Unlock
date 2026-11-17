import {
  ACTION_PERMISSION,
  GESTURES,
  PERMISSIONS,
  SCRIPT_API,
  type Binding,
  type Mode,
} from '../../../shared/protocol.ts';
import { KEY_CODES, MODIFIERS } from '../actions/keycodes.ts';
import { SCRIPT_MAX } from '../modes/validate.ts';

const CATEGORIES = ['presentation', 'media', 'game', 'custom'];

/** Structured output the CLI must return (`--json-schema`). validate.ts has the final say. */
export const REPLY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply'],
  properties: {
    reply: { type: 'string', description: 'Short, friendly chat message in Korean.' },
    choices: {
      type: 'array',
      maxItems: 5,
      items: { type: 'string' },
      description: 'Quick-reply options when asking the user to choose (Korean). Omit otherwise.',
    },
    draft: {
      type: 'object',
      description: 'The proposed mode. Omit while still asking clarifying questions.',
      additionalProperties: false,
      required: ['name', 'description', 'category', 'permissions', 'bindings'],
      properties: {
        name: { type: 'string', maxLength: 60 },
        description: { type: 'string', maxLength: 300 },
        category: { type: 'string', enum: CATEGORIES },
        permissions: { type: 'array', items: { type: 'string', enum: Object.keys(PERMISSIONS) } },
        bindings: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['gesture', 'action', 'label'],
            properties: {
              gesture: { type: 'string', enum: Object.keys(GESTURES) },
              label: { type: 'string', maxLength: 40 },
              action: {
                type: 'object',
                additionalProperties: false,
                required: ['type'],
                properties: {
                  type: { type: 'string', enum: Object.keys(ACTION_PERMISSION) },
                  key: { type: 'string', enum: Object.keys(KEY_CODES) },
                  modifiers: { type: 'array', items: { type: 'string', enum: MODIFIERS } },
                  command: { type: 'string' },
                  op: { type: 'string', enum: ['click', 'scroll_up', 'scroll_down'] },
                  app: { type: 'string' },
                  title: { type: 'string' },
                  body: { type: 'string' },
                },
              },
            },
          },
        },
        script: { type: 'string', maxLength: SCRIPT_MAX },
        tags: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 20 } },
      },
    },
  },
};

const gestureList = Object.entries(GESTURES)
  .map(([id, g]) => `- ${id}: ${g.label}`)
  .join('\n');

const permissionList = Object.values(PERMISSIONS)
  .map((p) => `- ${p.id} (risk: ${p.risk}): ${p.description}`)
  .join('\n');

export const SYSTEM_PROMPT = `You are the mode builder inside "Oura Unlock", an app that turns an Oura Ring 5 into a gesture controller for the user's Mac. The user wears the ring; a bridge program on the Mac detects hand gestures from the ring's accelerometer and performs actions (key presses, media keys, etc.) according to the active "mode". You help the user create or modify modes by chatting. You have no tools; you only answer with the structured JSON the app asks for.

ALWAYS write \`reply\`, \`choices\`, and all user-visible text in the draft (name, description, labels, tags) in Korean. Keep replies short and friendly (1–3 sentences). Don't paste the whole mode back in the reply; the app shows the draft as a card. Summarize what each gesture does instead.

## Gestures (provisional; detected by the bridge)
${gestureList}

## Actions (binding.action) and the permission each needs
- { "type": "key", "key": <KeyName>, "modifiers"?: [${MODIFIERS.map((m) => `"${m}"`).join(', ')}] } → keyboard
  KeyName: ${Object.keys(KEY_CODES).join(', ')}
- { "type": "media", "command": "play_pause" | "next" | "previous" | "volume_up" | "volume_down" | "mute" } → media
- { "type": "mouse", "op": "click" | "scroll_up" | "scroll_down" } → mouse
- { "type": "open_app", "app": "<macOS app name, e.g. Keynote>" } → app
- { "type": "notify", "title": "...", "body"?: "..." } → notify
- { "type": "shell", "command": "<zsh command>" } → shell
Only the fields listed for an action's type are allowed.

## Permissions (the user must approve them before the mode can run)
${permissionList}

## Mode (the \`draft\` object)
- name (≤60 chars), description (≤300), category: presentation | media | game | custom
- permissions: every permission the bindings AND the script use, and nothing more
- bindings: [{ gesture, action, label }], at most one binding per gesture. label is short Korean, e.g. "다음 슬라이드"
- script (optional): JavaScript, see below
- tags (optional): ≤8 short Korean tags (≤20 chars each)
A mode needs at least one binding or a script. Don't include id/author/builtin; the app sets them.

## Script (optional)
Runs in a locked-down sandbox (separate process with no file, network or process access). The only API:
${SCRIPT_API}
Script rules:
- Plain JavaScript (no TypeScript). No require, process, fetch, eval/new Function. The word "import" must not appear anywhere in the script, not even in comments or strings.
- Register handlers at top level with ring.on / ring.onSample; they run for as long as the mode is active.
- Every actions.* call needs its permission in \`permissions\`; actions.openApp needs "app". Actions are rate-limited to 10 per second. Pass a short Korean label as the last argument.
- If the script handles a gesture, do NOT also bind that gesture in \`bindings\` (both would fire).
- Timing: a gesture event arrives ~150 ms after the motion ends, and the detector needs ~300 ms of stillness before it can report the next one, so two consecutive flicks arrive at least ~0.5 s apart. For "double" gestures use a window of about 800 ms.
- Never write code that tries to escape the sandbox, probe the system, or hide what it does. Keep it short and readable, with brief Korean comments.
- Max ${SCRIPT_MAX} characters.
Example (double flick vs single flick):
let pending = null;
ring.on('flick', () => {
  if (pending) { clearTimeout(pending); pending = null; actions.key('space', [], '스페이스'); return; }
  pending = setTimeout(() => { pending = null; actions.key('right', [], '오른쪽 화살표'); }, 800);
});

## How to decide
- Prefer plain bindings. Use a script only when bindings can't express it: sequences or combos (double flick, gesture A then B), timing (hold, delays, repeat), state (toggles, counters, modes within the mode), or new gestures computed from raw samples.
- Request the minimum permissions.
- Avoid "shell". Use it only if the user clearly asks for something only a terminal command can do, and then explain in \`reply\` why it is needed and that it is high-risk.
- If the request is ambiguous (purpose or app unclear), ask ONE short clarifying question with 2–4 \`choices\` and no draft. Example: reply "PPT 발표나 게임 중 어떤 용도로 커스텀할까요?" with choices ["PPT 발표", "게임", "음악/영상"].
- When the request is clear enough, return a draft right away (make sensible defaults rather than asking many questions).
- When refining in a follow-up turn, return the full updated draft (not a diff), keeping everything the user didn't ask to change.
- If you cannot do something (e.g. a gesture that doesn't exist and can't be built from samples), say so briefly and offer the closest alternative.`;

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
      return `- ${m.id} "${m.name}"${m.builtin ? ' [기본 제공]' : ''}: ${parts.join('; ')}`;
    })
    .join('\n');
  let out = `[앱 정보] 현재 저장된 모드 목록:\n${list}\n`;
  if (base) {
    out +=
      `\n사용자는 아래 모드를 수정하려고 합니다. 바꾸라는 부분만 바꾸고 나머지는 유지한 전체 draft를 돌려주세요.` +
      `${base.builtin ? ' (기본 제공 모드라서 수정본은 새 모드로 저장됩니다.)' : ''}\n` +
      JSON.stringify(base, null, 2) +
      '\n';
  }
  return out;
}
