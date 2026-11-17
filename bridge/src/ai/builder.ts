import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { AiReply, Mode, ServerMessage } from '../../../shared/protocol.ts';
import { validateMode } from '../modes/validate.ts';
import { contextPrompt, REPLY_SCHEMA, SYSTEM_PROMPT } from './prompt.ts';

type Send = (msg: ServerMessage) => void;

const CLAUDE_BIN = process.env.CLAUDE_BIN ?? 'claude';
const TIMEOUT_MS = 120_000;
const MAX_CONVERSATIONS = 50;
const MAX_TEXT = 4000;
/** Sessions are stored per working directory; a fixed empty one keeps them findable and keeps project files (CLAUDE.md) out. */
const CWD = `${tmpdir()}/oura-unlock-ai`;

interface Conversation {
  sessionId?: string;
  /** Reused across turns so refining a proposal keeps one mode id. */
  draftId?: string;
  busy: boolean;
  lastUsed: number;
}

interface Output {
  reply: string;
  choices?: string[];
  draft?: unknown;
}

class AiError extends Error {}

/** One `claude -p` call. Resolves with the session id and the structured output. */
function runClaude(prompt: string, sessionId: string | undefined): Promise<{ sessionId: string; output: unknown }> {
  const args = [
    '-p',
    '--output-format', 'json',
    '--json-schema', JSON.stringify(REPLY_SCHEMA),
    '--tools', '',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--system-prompt', SYSTEM_PROMPT,
  ];
  if (process.env.OURA_AI_MODEL) args.push('--model', process.env.OURA_AI_MODEL);
  if (sessionId) args.push('--resume', sessionId);

  // The developer's shell may carry an invalid API key; without it the CLI
  // uses the claude.ai login. Also drop markers of an enclosing Claude Code session.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  mkdirSync(CWD, { recursive: true });

  return new Promise((resolve, reject) => {
    // The prompt goes in on stdin: `--tools` is variadic and would swallow a positional prompt.
    const child = spawn(CLAUDE_BIN, args, { cwd: CWD, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, TIMEOUT_MS);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e: any) => {
      clearTimeout(timer);
      reject(
        new AiError(
          e.code === 'ENOENT'
            ? 'Claude Code CLI(claude)를 찾을 수 없습니다. 이 맥에 설치하고 로그인했는지 확인하세요.'
            : `AI를 실행하지 못했습니다: ${e.message}`,
        ),
      );
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(new AiError(`AI 응답이 너무 오래 걸려 중단했습니다 (${TIMEOUT_MS / 1000}초).`));
      let result: any;
      try {
        result = JSON.parse(stdout);
      } catch {
        console.warn('[ai] bad CLI output', code, stderr.trim().slice(0, 500), stdout.slice(0, 500));
        return reject(new AiError(`AI 응답을 해석하지 못했습니다${stderr.trim() ? `: ${stderr.trim().slice(0, 200)}` : '.'}`));
      }
      if (result?.is_error || typeof result?.session_id !== 'string') {
        console.warn('[ai] CLI error', JSON.stringify(result).slice(0, 500));
        const detail = typeof result?.result === 'string' ? result.result.slice(0, 200) : String(result?.subtype ?? '');
        return reject(new AiError(`AI 요청이 실패했습니다${detail ? `: ${detail}` : '.'}`));
      }
      let output = result.structured_output;
      if (output === undefined && typeof result.result === 'string') {
        try {
          output = JSON.parse(result.result);
        } catch {}
      }
      console.log(`[ai] ${result.session_id.slice(0, 8)} ${result.duration_ms ?? '?'}ms $${result.total_cost_usd ?? '?'}`);
      resolve({ sessionId: result.session_id, output });
    });
    child.stdin.end(prompt);
  });
}

function parseOutput(v: any): Output {
  if (!v || typeof v !== 'object' || typeof v.reply !== 'string') throw new AiError('AI 응답 형식이 올바르지 않습니다. 다시 시도해 주세요.');
  const out: Output = { reply: v.reply.trim().slice(0, 4000) };
  if (Array.isArray(v.choices)) {
    const choices = v.choices.filter((c: unknown) => typeof c === 'string' && c.trim()).map((c: string) => c.trim().slice(0, 100)).slice(0, 5);
    if (choices.length) out.choices = choices;
  }
  if (v.draft && typeof v.draft === 'object') out.draft = v.draft;
  return out;
}

/**
 * Chat-driven mode builder backed by the Claude Code CLI logged in on this Mac.
 * Drafts are validated like any saved mode but never saved here: the client
 * saves and activates them through the normal mode.save / grant flow.
 */
export class AiBuilder {
  private conversations = new Map<string, Conversation>();
  private modes: () => Mode[];

  constructor(modes: () => Mode[]) {
    this.modes = modes;
  }

  /** Returns false for message types that aren't the builder's. */
  handle(msg: any, reply: Send): boolean {
    switch (msg?.type) {
      case 'ai.chat':
        void this.chat(msg, reply);
        return true;
      case 'ai.reset':
        if (typeof msg.conversationId === 'string') this.conversations.delete(msg.conversationId);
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
    if (conv?.busy) return error('이전 메시지에 답하는 중입니다. 잠시만 기다려 주세요.');
    if (!conv) {
      conv = { busy: false, lastUsed: 0 };
      this.conversations.set(conversationId, conv);
      this.evict();
    }
    conv.busy = true;
    conv.lastUsed = Date.now();
    const base = typeof msg.baseModeId === 'string' ? this.modes().find((m) => m.id === msg.baseModeId) : undefined;
    const started = Date.now();
    reply({ type: 'ai.status', conversationId, state: 'thinking' });

    try {
      const prompt = conv.sessionId ? text : `${contextPrompt(this.modes(), base)}\n[사용자]\n${text}`;
      let out = await this.ask(conv, prompt);
      let draft: Mode | undefined;
      let note = '';
      if (out.draft) {
        let r = this.finish(conv, out.draft, base);
        if ('error' in r) {
          console.warn('[ai] draft invalid, retrying:', r.error);
          const retry = await this.ask(
            conv,
            `[앱] 방금 draft가 검증에 실패했습니다: ${r.error}\n이 문제를 고친 전체 draft를 다시 보내 주세요. reply는 사용자에게 보여 줄 짧은 한국어 메시지로 쓰세요.`,
          );
          if (retry.draft) {
            const r2 = this.finish(conv, retry.draft, base);
            out = retry;
            r = r2;
          }
          if ('error' in r) note = `\n\n(초안을 검증하지 못해 이번에는 제외했어요: ${r.error})`;
        }
        if ('mode' in r) draft = r.mode;
      }
      // reset while we were waiting: the client no longer wants this answer.
      if (this.conversations.get(conversationId) !== conv) return;
      const msgOut: AiReply = { conversationId, reply: out.reply + note };
      if (out.choices) msgOut.choices = out.choices;
      if (draft) msgOut.draft = draft;
      console.log(`[ai] ${conversationId} reply in ${Date.now() - started}ms${draft ? ` draft ${draft.id}` : ''}`);
      reply({ type: 'ai.reply', ...msgOut });
    } catch (e) {
      if (this.conversations.get(conversationId) !== conv) return;
      if (!(e instanceof AiError)) console.error('[ai]', e);
      error(e instanceof AiError ? e.message : 'AI 요청 중 오류가 발생했습니다.');
    } finally {
      conv.busy = false;
      reply({ type: 'ai.status', conversationId, state: 'idle' });
    }
  }

  /** One CLI turn in this conversation's session. */
  private async ask(conv: Conversation, prompt: string): Promise<Output> {
    let r;
    try {
      r = await runClaude(prompt, conv.sessionId);
    } catch (e) {
      // A broken or expired session would fail every later turn; start over next time.
      conv.sessionId = undefined;
      throw e;
    }
    conv.sessionId = r.sessionId;
    return parseOutput(r.output);
  }

  /**
   * Gives the draft its id and author, then validates it like a saved mode.
   * Editing a user mode keeps its id; anything else (new mode, edited builtin)
   * gets `ai-<short uuid>`, kept for the rest of the conversation.
   */
  private finish(conv: Conversation, draft: unknown, base: Mode | undefined): { mode: Mode } | { error: string } {
    conv.draftId ??= base && !base.builtin ? base.id : `ai-${randomUUID().slice(0, 8)}`;
    return validateMode({ ...(draft as object), id: conv.draftId, author: '나', builtin: false });
  }

  private evict(): void {
    if (this.conversations.size <= MAX_CONVERSATIONS) return;
    const idle = [...this.conversations].filter(([, c]) => !c.busy).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [id] of idle.slice(0, this.conversations.size - MAX_CONVERSATIONS)) this.conversations.delete(id);
  }
}
