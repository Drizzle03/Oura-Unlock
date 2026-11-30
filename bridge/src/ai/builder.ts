import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import type { AiProgress, AiReply, Mode, ServerMessage } from '../../../shared/protocol.ts';
import { validateMode } from '../modes/validate.ts';
import type { HarnessStep } from '../plugins/http.ts';
import { PreviewRenderer } from '../plugins/preview.ts';
import {
  checkUi,
  deliverablesHash,
  nextPreviewPath,
  prepareWorkspace,
  snapshotUi,
  workspaceDir,
  writeGuide,
} from '../plugins/workspace.ts';
import { AiError, runAgent, type Step } from './agent.ts';
import { Estimator, type Milestone, type TurnClass } from './estimate.ts';
import { contextPrompt, fixPrompt, PLUGIN_GUIDE, SYSTEM_PROMPT } from './prompt.ts';

type Send = (msg: ServerMessage) => void;

const TURN_TIMEOUT_MS = 6 * 60_000;
const FIX_TIMEOUT_MS = 3 * 60_000;
const MAX_FIX_ROUNDS = 2;
const PREVIEW_DEBOUNCE_MS = 3000;
const MAX_CONVERSATIONS = 50;
const MAX_TEXT = 4000;

interface Conversation {
  sessionId?: string;
  /** The mode id this conversation builds; its workspace is data/plugins/<modeId>/. */
  modeId?: string;
  busy: boolean;
  lastUsed: number;
  abort?: AbortController;
  /** At least one draft was produced (later turns are edits). */
  drafted: boolean;
  lastPreviewHash?: string;
}

interface Turn {
  conv: Conversation;
  conversationId: string;
  modeId: string;
  reply: Send;
  est: Estimator;
  previewTimer?: ReturnType<typeof setTimeout>;
  previews: Promise<unknown>;
  name: string;
}

/**
 * Chat-driven mode developer: each turn runs the Claude Code CLI as an agent
 * inside the mode's workspace (see plugins/workspace.ts), streams its steps to
 * the chat as `ai.progress`, then validates what it wrote (asking it to fix
 * errors, up to twice) and replies with the draft. Drafts are never saved
 * here: the client saves and activates them through mode.save / grant.
 */
export class AiBuilder {
  private conversations = new Map<string, Conversation>();
  private busyModes = new Set<string>();
  /** Latest validated draft ui build per mode id, for serving unsaved drafts. */
  private draftHashes = new Map<string, string>();
  private modes: () => Mode[];
  private savedMode: (id: string) => Mode | undefined;
  private origin: string;
  private renderer = new PreviewRenderer();

  constructor(modes: () => Mode[], savedMode: (id: string) => Mode | undefined, origin: string) {
    this.modes = modes;
    this.savedMode = savedMode;
    this.origin = origin;
  }

  draftUiHash(id: string): string | undefined {
    return this.draftHashes.get(id);
  }

  /** Returns false for message types that aren't the builder's. */
  handle(msg: any, reply: Send): boolean {
    switch (msg?.type) {
      case 'ai.chat':
        void this.chat(msg, reply);
        return true;
      case 'ai.reset':
        if (typeof msg.conversationId === 'string') {
          // Keeps the workspace files; only the agent session is dropped.
          this.conversations.get(msg.conversationId)?.abort?.abort();
          this.conversations.delete(msg.conversationId);
        }
        return true;
    }
    return false;
  }

  private async chat(msg: any, reply: Send): Promise<void> {
    const conversationId = msg.conversationId;
    if (typeof conversationId !== 'string' || !conversationId || conversationId.length > 100) return;
    const error = (message: string) => reply({ type: 'ai.error', conversationId, message });
    const text = typeof msg.text === 'string' ? msg.text.trim() : '';
    if (!text) return error('메시지를 입력하세요.');
    if (text.length > MAX_TEXT) return error(`메시지가 너무 깁니다 (최대 ${MAX_TEXT}자).`);

    let conv = this.conversations.get(conversationId);
    if (conv?.busy) return error('이전 메시지를 처리하는 중입니다. 잠시만 기다려 주세요.');
    if (!conv) {
      conv = { busy: false, lastUsed: 0, drafted: false };
      this.conversations.set(conversationId, conv);
      this.evict();
    }

    // First turn picks the workspace: an edited user mode keeps its id; anything else gets a new one.
    let base: Mode | undefined;
    let firstTurn = false;
    if (!conv.modeId) {
      firstTurn = true;
      base = typeof msg.baseModeId === 'string' ? this.modes().find((m) => m.id === msg.baseModeId) : undefined;
      const modeId = base && !base.builtin ? base.id : `ai-${randomUUID().slice(0, 8)}`;
      if (this.busyModes.has(modeId)) return error('다른 대화에서 이 모드를 수정하는 중입니다. 끝난 뒤 다시 시도해 주세요.');
      conv.modeId = modeId;
      prepareWorkspace(modeId, base, PLUGIN_GUIDE);
    } else {
      if (this.busyModes.has(conv.modeId)) return error('다른 대화에서 이 모드를 수정하는 중입니다. 끝난 뒤 다시 시도해 주세요.');
      writeGuide(conv.modeId, PLUGIN_GUIDE);
    }
    const modeId = conv.modeId;
    const dir = workspaceDir(modeId);

    conv.busy = true;
    conv.lastUsed = Date.now();
    conv.abort = new AbortController();
    this.busyModes.add(modeId);
    const started = Date.now();
    reply({ type: 'ai.status', conversationId, state: 'thinking' });

    const cls: TurnClass =
      conv.drafted || base ? 'edit' : /게임|화면|UI|보여|그래픽|시각|플레이|애니메이션|screen|game/i.test(text) ? 'buildUi' : 'build';
    const turn: Turn = {
      conv,
      conversationId,
      modeId,
      reply,
      est: new Estimator(cls, (e) => reply({ type: 'ai.estimate', conversationId, ...e })),
      previews: Promise.resolve(),
      name: base?.name ?? '',
    };
    let ok = false;
    try {
      rmSync(dir + 'reply.json', { force: true });
      const before = deliverablesHash(modeId);
      const prompt = firstTurn ? `${contextPrompt(this.modes(), base)}\n[사용자]\n${text}` : text;
      const first = await this.run(turn, prompt, TURN_TIMEOUT_MS);

      const question = readReplyJson(dir);
      const changed = deliverablesHash(modeId) !== before;
      let draft: Mode | undefined;
      let note = '';
      if (changed) {
        let r = this.check(turn);
        for (let round = 1; 'errors' in r && round <= MAX_FIX_ROUNDS; round++) {
          if (this.conversations.get(conversationId) !== conv) return;
          const fixId = `fix-${round}`;
          turn.est.reach('fix');
          this.step(turn, { stepId: fixId, kind: 'fix', title: `오류 고치는 중 (${round}/${MAX_FIX_ROUNDS})`, detail: r.errors.join('\n'), status: 'running' });
          await this.run(turn, fixPrompt(r.errors), FIX_TIMEOUT_MS);
          this.step(turn, { stepId: fixId, kind: 'fix', title: `오류 고침 (${round}/${MAX_FIX_ROUNDS})`, status: 'done' });
          r = this.check(turn);
        }
        if ('mode' in r) draft = r.mode;
        else note = `\n\n(검증을 통과하지 못해 이번 초안은 보여 드리지 못했어요: ${r.errors.slice(0, 3).join(' / ')})`;
      }
      // reset while we were waiting: the client no longer wants this answer.
      if (this.conversations.get(conversationId) !== conv) return;

      if (draft?.uiHash) {
        clearTimeout(turn.previewTimer);
        await turn.previews;
        if (draft.uiHash !== conv.lastPreviewHash) {
          turn.est.reach('preview');
          await this.preview(turn, draft.uiHash, draft);
        }
      }

      const out: AiReply = { conversationId, reply: '' };
      if (question && !draft) {
        out.reply = question.reply;
        if (question.choices) out.choices = question.choices;
      } else {
        out.reply = (first.text || (draft ? '모드를 만들었어요. 카드를 확인해 주세요.' : '')).slice(0, MAX_TEXT) + note;
        if (question?.choices) out.choices = question.choices;
      }
      if (!out.reply) out.reply = '다시 한 번 말씀해 주시겠어요?';
      if (draft) {
        out.draft = draft;
        conv.drafted = true;
      }
      console.log(`[ai] ${conversationId} ${turn.est.turnClass} in ${Date.now() - started}ms${draft ? ` draft ${draft.id}${draft.uiHash ? ' +ui' : ''}` : ''}`);
      ok = true;
      reply({ type: 'ai.reply', ...out });
    } catch (e) {
      if (this.conversations.get(conversationId) !== conv) return;
      if (!(e instanceof AiError)) console.error('[ai]', e);
      error(e instanceof AiError ? e.message : 'AI 작업 중 오류가 발생했습니다.');
    } finally {
      clearTimeout(turn.previewTimer);
      turn.est.finish(ok);
      conv.busy = false;
      conv.abort = undefined;
      this.busyModes.delete(modeId);
      reply({ type: 'ai.status', conversationId, state: 'idle' });
    }
  }

  private step(turn: Turn, s: Step): void {
    const p: AiProgress = { conversationId: turn.conversationId, ...s, t: Date.now() };
    turn.reply({ type: 'ai.progress', ...p });
    turn.est.touch();
  }

  /** One agent run in this conversation's session; a failed run drops the session so the next turn starts clean. */
  private async run(turn: Turn, prompt: string, timeoutMs: number) {
    const { conv, est } = turn;
    try {
      const r = await runAgent({
        cwd: workspaceDir(turn.modeId),
        prompt,
        sessionId: conv.sessionId,
        systemPrompt: SYSTEM_PROMPT,
        timeoutMs,
        signal: conv.abort!.signal,
        hooks: {
          step: (s) => this.step(turn, s),
          toolStarted: (name, rel) => {
            if (!rel) return;
            if (name === 'Read' && rel === 'PLUGIN_GUIDE.md') est.reach('guide');
            if (name !== 'Write' && name !== 'Edit') return;
            const m = milestoneFor(rel, name);
            if (m === 'reply') est.setClass('question');
            if (m === 'uiStart' && est.turnClass === 'build') est.setClass('buildUi');
            if (m) est.reach(m);
          },
          writing: (rel, lines) => {
            if (rel?.startsWith('ui/')) est.writing(lines);
          },
          fileChanged: (rel) => {
            if (rel.startsWith('ui/')) {
              est.reach('ui');
              this.schedulePreview(turn);
            }
          },
        },
      });
      conv.sessionId = r.sessionId;
      return r;
    } catch (e) {
      conv.sessionId = undefined;
      throw e;
    }
  }

  /** Loads and validates the workspace; on success the ui/ is snapshotted and the draft returned. */
  private check(turn: Turn): { mode: Mode } | { errors: string[] } {
    const stepId = `check-${Date.now()}`;
    turn.est.reach('check');
    this.step(turn, { stepId, kind: 'check', title: '모드 검증', status: 'running' });
    const r = loadDraft(turn.modeId, this.savedMode(turn.modeId)?.uiHash);
    if ('errors' in r) {
      this.step(turn, { stepId, kind: 'check', title: '모드 검증 실패', detail: r.errors.join('\n'), status: 'error' });
      return r;
    }
    if (r.mode.uiHash) this.draftHashes.set(turn.modeId, r.mode.uiHash);
    turn.name = r.mode.name;
    const parts = [`제스처 ${r.mode.bindings.length}개`];
    if (r.mode.script) parts.push('스크립트');
    if (r.mode.uiHash) parts.push('화면');
    parts.push(`권한: ${r.mode.permissions.join(', ') || '없음'}`);
    this.step(turn, { stepId, kind: 'check', title: '모드 검증 통과', detail: parts.join(' · '), status: 'done' });
    return r;
  }

  /** Mid-run previews: a burst of ui/ edits yields one screenshot, PREVIEW_DEBOUNCE_MS after the last one. */
  private schedulePreview(turn: Turn): void {
    if (!this.renderer.available()) return;
    clearTimeout(turn.previewTimer);
    turn.previewTimer = setTimeout(() => {
      const check = checkUi(turn.modeId);
      if (!check.hash || check.hash === turn.conv.lastPreviewHash) return;
      const hash = snapshotUi(turn.modeId, check, [this.savedMode(turn.modeId)?.uiHash, this.draftHashes.get(turn.modeId)]);
      turn.previews = turn.previews.then(() => this.preview(turn, hash, undefined));
    }, PREVIEW_DEBOUNCE_MS);
  }

  private async preview(turn: Turn, hash: string, mode: Mode | undefined): Promise<void> {
    if (!this.renderer.available()) return;
    turn.conv.lastPreviewHash = hash;
    const stepId = `preview-${hash.slice(0, 12)}`;
    this.step(turn, { stepId, kind: 'preview', title: '화면 미리보기 만드는 중', status: 'running' });
    const { file, n } = nextPreviewPath(turn.modeId);
    const steps = harnessSteps(mode ?? readWorkspaceMode(turn.modeId));
    const q = new URLSearchParams({ h: hash, n: mode?.name ?? turn.name, s: Buffer.from(JSON.stringify(steps)).toString('base64url') });
    const ok = await this.renderer.render(`${this.origin}/plugins/${turn.modeId}/.harness.html?${q}`, file);
    this.step(
      turn,
      ok
        ? { stepId, kind: 'preview', title: '화면 미리보기', image: `/plugins/${turn.modeId}/.previews/${n}.png`, status: 'done' }
        : { stepId, kind: 'preview', title: '화면 미리보기 실패', status: 'error' },
    );
  }

  private evict(): void {
    if (this.conversations.size <= MAX_CONVERSATIONS) return;
    const idle = [...this.conversations].filter(([, c]) => !c.busy).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [id] of idle.slice(0, this.conversations.size - MAX_CONVERSATIONS)) this.conversations.delete(id);
  }
}

function milestoneFor(rel: string, tool: string): Milestone | undefined {
  if (rel === 'reply.json') return 'reply';
  if (rel === 'mode.json') return tool === 'Edit' ? 'edit' : 'mode';
  if (rel === 'script.js') return tool === 'Edit' ? 'edit' : 'script';
  if (rel.startsWith('ui/')) return tool === 'Edit' ? 'edit' : 'uiStart';
  return undefined;
}

function readReplyJson(dir: string): { reply: string; choices?: string[] } | undefined {
  if (!existsSync(dir + 'reply.json')) return undefined;
  try {
    const v = JSON.parse(readFileSync(dir + 'reply.json', 'utf8'));
    if (!v || typeof v.reply !== 'string' || !v.reply.trim()) return undefined;
    const out: { reply: string; choices?: string[] } = { reply: v.reply.trim().slice(0, MAX_TEXT) };
    if (Array.isArray(v.choices)) {
      const choices = v.choices
        .filter((c: unknown) => typeof c === 'string' && c.trim())
        .map((c: string) => c.trim().slice(0, 100))
        .slice(0, 5);
      if (choices.length) out.choices = choices;
    }
    return out;
  } catch {
    return undefined;
  }
}

/** Best-effort read of a work-in-progress mode (for preview input only). */
function readWorkspaceMode(id: string): any {
  const dir = workspaceDir(id);
  let mode: any = {};
  try {
    mode = JSON.parse(readFileSync(dir + 'mode.json', 'utf8')) ?? {};
  } catch {}
  try {
    mode.script = readFileSync(dir + 'script.js', 'utf8');
  } catch {}
  return mode;
}

/**
 * Reads mode.json (+ script.js, ui/) from the workspace and validates it like a
 * saved mode. id/author/builtin/uiHash come from the bridge, never the file.
 */
export function loadDraft(id: string, savedUiHash: string | undefined): { mode: Mode } | { errors: string[] } {
  const dir = workspaceDir(id);
  const errors: string[] = [];
  let raw: any;
  if (!existsSync(dir + 'mode.json')) return { errors: ['mode.json이 없습니다.'] };
  try {
    raw = JSON.parse(readFileSync(dir + 'mode.json', 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('객체가 아닙니다');
  } catch (e) {
    return { errors: [`mode.json이 올바른 JSON이 아닙니다: ${(e as Error).message}`] };
  }
  let script: unknown = raw.script;
  if (existsSync(dir + 'script.js')) script = readFileSync(dir + 'script.js', 'utf8');
  const ui = checkUi(id);
  errors.push(...ui.errors);
  const v = validateMode({
    ...raw,
    script,
    id,
    author: '나',
    builtin: false,
    uiHash: ui.hash,
    uiTitle: raw.uiTitle,
  });
  if ('error' in v) errors.unshift(v.error);
  if (errors.length || 'error' in v) return { errors };
  if (ui.hash) snapshotUi(id, ui, [savedUiHash]);
  return v;
}

/** Synthetic ring input for the preview: the mode's own key actions, a few times each. */
function harnessSteps(mode: any): HarnessStep[] {
  const out: HarnessStep[] = [];
  const bindings: any[] = Array.isArray(mode?.bindings) ? mode.bindings : [];
  const keyed = bindings.filter((b) => b?.action?.type === 'key');
  let script = '';
  if (typeof mode?.script === 'string') script = mode.script;
  const scriptKeys = [...script.matchAll(/actions\s*\.\s*key\s*\(\s*['"`]([a-z0-9_]+)['"`]/g)].map((m) => m[1]);
  const pool: HarnessStep[] = keyed.length
    ? keyed.map((b) => ({ gesture: b.gesture, action: { type: 'key', key: b.action.key }, label: b.label }))
    : (scriptKeys.length ? [...new Set(scriptKeys)] : ['up', 'right', 'left', 'space']).map((k) => ({ action: { type: 'key', key: k }, label: k }));
  for (let i = 0; i < 10; i++) out.push(pool[i % pool.length]);
  return out;
}
