import { spawn } from 'node:child_process';
import { relative } from 'node:path';
import type { AiProgress } from '../../../shared/protocol.ts';

const CLAUDE_BIN = process.env.CLAUDE_BIN ?? 'claude';
const TEXT_THROTTLE_MS = 100;
const INPUT_THROTTLE_MS = 300;
const TEXT_MAX = 2000;

export class AiError extends Error {}

export type Step = Omit<AiProgress, 'conversationId' | 't'>;

export interface AgentHooks {
  step(s: Step): void;
  /** A Write/Edit succeeded. `rel` is relative to the workspace. */
  fileChanged?(rel: string): void;
  /** A tool call started (input may still be streaming); `rel` once known. */
  toolStarted?(name: string, rel: string | undefined): void;
  /** A Write/Edit's input is streaming; `lines` written so far. */
  writing?(rel: string | undefined, lines: number): void;
}

export interface AgentResult {
  sessionId: string;
  /** The agent's final message. */
  text: string;
  costUsd?: number;
  durationMs?: number;
}

/**
 * Flags for every run. --restricted is what confines the file tools to the
 * workspace (cwd): Read/Write/Edit/Glob/Grep on any path outside it fail with
 * "is outside … --restricted confines the file tools to the working directory",
 * and it also drops Bash/WebFetch and ignores user/project settings.
 * --permission-prompts none denies anything that would otherwise prompt.
 */
function cliArgs(systemPrompt: string, sessionId: string | undefined): string[] {
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--restricted',
    '--tools', 'Read', 'Write', 'Edit', 'Glob', 'Grep',
    '--disallowedTools', 'Bash', 'WebFetch', 'WebSearch', 'Task', 'NotebookEdit',
    '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--append-system-prompt', systemPrompt,
  ];
  if (process.env.OURA_AI_MODEL) args.push('--model', process.env.OURA_AI_MODEL);
  if (sessionId) args.push('--resume', sessionId);
  return args;
}

const lines = (s: string) => (s ? s.split('\n').length : 0);

function toolTitle(name: string, rel: string | undefined, input: any, done: boolean): { kind: AiProgress['kind']; title: string; detail?: string } {
  const path = rel ?? '파일';
  switch (name) {
    case 'Read':
      return { kind: 'read', title: done ? `${path} 읽음` : `${path} 읽는 중` };
    case 'Write':
      return {
        kind: 'write',
        title: done ? `${path} 작성` : `${path} 작성 중`,
        detail: typeof input?.content === 'string' ? `+${lines(input.content)}줄` : undefined,
      };
    case 'Edit': {
      const add = typeof input?.new_string === 'string' ? lines(input.new_string) : undefined;
      const del = typeof input?.old_string === 'string' ? lines(input.old_string) : undefined;
      return {
        kind: 'edit',
        title: done ? `${path} 수정` : `${path} 수정 중`,
        detail: add !== undefined && del !== undefined ? `+${add} −${del}줄` : undefined,
      };
    }
    case 'Glob':
      return { kind: 'search', title: done ? '파일 찾기' : '파일 찾는 중', detail: input?.pattern ? String(input.pattern).slice(0, 100) : undefined };
    case 'Grep':
      return { kind: 'search', title: done ? '코드 검색' : '코드 검색 중', detail: input?.pattern ? String(input.pattern).slice(0, 100) : undefined };
    default:
      return { kind: 'thinking', title: name };
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join(' ');
  return '';
}

interface Block {
  kind: 'text' | 'thinking' | 'tool';
  stepId: string;
  text: string;
  json: string;
  name: string;
  lastEmit: number;
  timer?: ReturnType<typeof setTimeout>;
}

interface Tool {
  name: string;
  rel?: string;
  input?: any;
  finished?: boolean;
}

/**
 * One `claude -p` turn in `cwd`, streaming. Assistant text, thinking and tool
 * calls become progress steps as they happen; resolves with the final message.
 */
export function runAgent(opts: {
  cwd: string;
  prompt: string;
  sessionId?: string;
  systemPrompt: string;
  timeoutMs: number;
  signal: AbortSignal;
  hooks: AgentHooks;
}): Promise<AgentResult> {
  const { cwd, hooks } = opts;
  const env = { ...process.env };
  // The developer's shell may carry an invalid API key; without it the CLI uses
  // the claude.ai login. Also drop markers of an enclosing Claude Code session.
  delete env.ANTHROPIC_API_KEY;
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;

  const rel = (p: unknown): string | undefined => {
    if (typeof p !== 'string' || !p) return undefined;
    const r = relative(cwd, p);
    return r.startsWith('..') || r.startsWith('/') ? p.split('/').pop() : r || '.';
  };

  let counter = 0;
  let blocks = new Map<number, Block>();
  const tools = new Map<string, Tool>();
  let sawPartial = false;

  const emitText = (b: Block, status: AiProgress['status']) => {
    clearTimeout(b.timer);
    b.timer = undefined;
    b.lastEmit = Date.now();
    const text = b.text.trim();
    if (!text) return;
    hooks.step({
      stepId: b.stepId,
      kind: 'text',
      title: '메시지',
      detail: text.length > TEXT_MAX ? text.slice(0, TEXT_MAX) + '…' : text,
      status,
    });
  };

  const throttled = (b: Block, every: number, fn: () => void) => {
    const wait = b.lastEmit + every - Date.now();
    if (wait <= 0) {
      b.lastEmit = Date.now();
      fn();
    } else if (!b.timer) {
      b.timer = setTimeout(() => {
        b.timer = undefined;
        b.lastEmit = Date.now();
        fn();
      }, wait);
    }
  };

  const toolStep = (id: string, status: AiProgress['status'], detailOverride?: string) => {
    const t = tools.get(id);
    if (!t) return;
    const { kind, title, detail } = toolTitle(t.name, t.rel, t.input, status !== 'running');
    hooks.step({ stepId: id, kind, title, detail: detailOverride ?? detail, status });
  };

  const onEvent = (e: any) => {
    if (e.type === 'stream_event') {
      sawPartial = true;
      const ev = e.event;
      if (ev?.type === 'message_start') {
        for (const b of blocks.values()) clearTimeout(b.timer);
        blocks = new Map();
      } else if (ev?.type === 'content_block_start') {
        const cb = ev.content_block ?? {};
        if (cb.type === 'text') {
          blocks.set(ev.index, { kind: 'text', stepId: `text-${++counter}`, text: '', json: '', name: '', lastEmit: 0 });
        } else if (cb.type === 'thinking' || cb.type === 'redacted_thinking') {
          const b: Block = { kind: 'thinking', stepId: `think-${++counter}`, text: '', json: '', name: '', lastEmit: 0 };
          blocks.set(ev.index, b);
          hooks.step({ stepId: b.stepId, kind: 'thinking', title: '생각 중', status: 'running' });
        } else if (cb.type === 'tool_use' && typeof cb.id === 'string') {
          const name = String(cb.name ?? '');
          blocks.set(ev.index, { kind: 'tool', stepId: cb.id, text: '', json: '', name, lastEmit: 0 });
          tools.set(cb.id, { name });
          hooks.toolStarted?.(name, undefined);
          toolStep(cb.id, 'running');
        }
      } else if (ev?.type === 'content_block_delta') {
        const b = blocks.get(ev.index);
        if (!b) return;
        if (ev.delta?.type === 'text_delta' && b.kind === 'text') {
          b.text += ev.delta.text ?? '';
          throttled(b, TEXT_THROTTLE_MS, () => emitText(b, 'running'));
        } else if (ev.delta?.type === 'input_json_delta' && b.kind === 'tool') {
          b.json += ev.delta.partial_json ?? '';
          const t = tools.get(b.stepId)!;
          if (!t.rel) {
            const m = /"file_path"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(b.json);
            if (m) {
              try {
                t.rel = rel(JSON.parse(`"${m[1]}"`));
              } catch {}
              if (t.rel) {
                hooks.toolStarted?.(t.name, t.rel);
                toolStep(b.stepId, 'running');
              }
            }
          }
          // Only file writes get live updates ("120줄 작성 중…"); other inputs are short.
          if (t.name !== 'Write' && t.name !== 'Edit') return;
          throttled(b, INPUT_THROTTLE_MS, () => {
            const written = (b.json.match(/\\n/g) ?? []).length;
            if (written === 0) return;
            hooks.writing?.(t.rel, written);
            toolStep(b.stepId, 'running', `${written}줄 작성 중…`);
          });
        }
      } else if (ev?.type === 'content_block_stop') {
        const b = blocks.get(ev.index);
        if (!b) return;
        clearTimeout(b.timer);
        b.timer = undefined;
        if (b.kind === 'text') emitText(b, 'done');
        else if (b.kind === 'thinking') hooks.step({ stepId: b.stepId, kind: 'thinking', title: '생각함', status: 'done' });
      }
      return;
    }
    if (e.type === 'assistant') {
      for (const c of e.message?.content ?? []) {
        if (c?.type === 'tool_use' && typeof c.id === 'string') {
          const t = tools.get(c.id) ?? { name: String(c.name ?? '') };
          t.input = c.input;
          t.rel = rel(c.input?.file_path ?? c.input?.path) ?? t.rel;
          if (!tools.has(c.id)) hooks.toolStarted?.(t.name, t.rel);
          tools.set(c.id, t);
          toolStep(c.id, 'running');
        } else if (c?.type === 'text' && !sawPartial && typeof c.text === 'string') {
          emitText({ kind: 'text', stepId: `text-${++counter}`, text: c.text, json: '', name: '', lastEmit: 0 }, 'done');
        }
      }
      return;
    }
    if (e.type === 'user') {
      const content = e.message?.content;
      if (!Array.isArray(content)) return;
      for (const c of content) {
        if (c?.type !== 'tool_result' || typeof c.tool_use_id !== 'string') continue;
        const t = tools.get(c.tool_use_id);
        if (!t) continue;
        t.finished = true;
        if (c.is_error) {
          const msg = resultText(c.content).replace(/<\/?tool_use_error>/g, '').trim();
          toolStep(c.tool_use_id, 'error', msg.slice(0, 200));
        } else {
          toolStep(c.tool_use_id, 'done');
          if ((t.name === 'Write' || t.name === 'Edit') && t.rel) hooks.fileChanged?.(t.rel);
        }
      }
    }
  };

  return new Promise((resolve, reject) => {
    // The prompt goes in on stdin: `--tools` is variadic and would swallow a positional prompt.
    const child = spawn(CLAUDE_BIN, cliArgs(opts.systemPrompt, opts.sessionId), { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    let stderr = '';
    let result: any;
    let sessionId = opts.sessionId;
    let why: 'timeout' | 'abort' | undefined;
    const kill = (reason: 'timeout' | 'abort') => {
      why = reason;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000).unref();
    };
    const timer = setTimeout(() => kill('timeout'), opts.timeoutMs);
    const onAbort = () => kill('abort');
    opts.signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d: string) => {
      buf += d;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let e: any;
        try {
          e = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof e.session_id === 'string') sessionId = e.session_id;
        if (e.type === 'result') result = e;
        try {
          onEvent(e);
        } catch (err) {
          console.warn('[ai] bad stream event', err);
        }
      }
    });
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)));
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
      opts.signal.removeEventListener('abort', onAbort);
      for (const b of blocks.values()) clearTimeout(b.timer);
      // Steps still open when the run ended (killed mid-tool) are marked failed.
      for (const [id, t] of tools) if (!t.finished) toolStep(id, 'error', '중단됨');
      if (why === 'abort') return reject(new AiError('중단했습니다.'));
      if (why === 'timeout') return reject(new AiError(`AI 작업이 너무 오래 걸려 중단했습니다 (${Math.round(opts.timeoutMs / 60000)}분).`));
      if (!result || result.is_error || !sessionId) {
        console.warn('[ai] CLI failed', code, stderr.trim().slice(-500), JSON.stringify(result ?? {}).slice(0, 500));
        const detail = typeof result?.result === 'string' ? result.result.slice(0, 200) : stderr.trim().split('\n').pop()?.slice(0, 200);
        return reject(new AiError(`AI 요청이 실패했습니다${detail ? `: ${detail}` : '.'}`));
      }
      console.log(`[ai] ${sessionId.slice(0, 8)} ${result.duration_ms ?? '?'}ms $${result.total_cost_usd ?? '?'}`);
      resolve({
        sessionId,
        text: typeof result.result === 'string' ? result.result.trim() : '',
        costUsd: result.total_cost_usd,
        durationMs: result.duration_ms,
      });
    });
    child.stdin.end(opts.prompt);
  });
}
