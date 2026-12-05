import { spawn, type ChildProcess } from 'node:child_process';
import type { HealthEvent, HealthKind } from '../../../shared/protocol.ts';
import type { Sample } from '../types.ts';

export const RUNNER = new URL('./runner.mts', import.meta.url).pathname;

/**
 * Node flags for the script process. `--permission` denies everything not
 * allowed explicitly; the only allowance is reading the runner itself. No
 * --allow-net, --allow-child-process, --allow-worker, --allow-fs-write,
 * --allow-addons, --allow-wasi, --allow-inspector, --allow-ffi.
 */
export const SANDBOX_FLAGS = ['--permission', `--allow-fs-read=${RUNNER}`, '--max-old-space-size=64', '--disable-warning=ExperimentalWarning'];

const HEARTBEAT_TIMEOUT_MS = 2000;
const SAMPLE_FLUSH_MS = 50;
/** Health events arrive in bursts (~20 heartbeats every ~20 s); a stalled child drops the excess. */
const HEALTH_BUFFER_MAX = 500;

export interface ScriptEvents {
  /** Untrusted: the caller must validate `action` before doing anything with it. */
  action(action: unknown, label: string | undefined): void;
  log(text: string): void;
  error(message: string): void;
  /** The process is gone (crash, kill, fatal script error); `reason` is set unless stop() was called. */
  exit(reason: string | undefined): void;
}

/** Keeps the frames that point into the user's script; the sandbox's own frames are noise. */
function scriptStack(text: string): string {
  return text
    .split('\n')
    .filter((l) => !/^\s+at .*(runner\.mts|sandbox-api|node:)/.test(l))
    .slice(0, 6)
    .join('\n')
    .slice(0, 2000);
}

/** One running mode script in a sandboxed child process. */
export class ScriptProcess {
  readonly modeId: string;
  private child: ChildProcess;
  private events: ScriptEvents;
  private samples: Sample[] = [];
  private healthEvents: HealthEvent[] = [];
  private lastBeat = Date.now();
  private timer: NodeJS.Timeout;
  private stopping = false;
  private exitReason: string | undefined;
  private exited = false;

  constructor(modeId: string, script: string, health: Partial<Record<HealthKind, HealthEvent>>, events: ScriptEvents) {
    this.modeId = modeId;
    this.events = events;
    this.child = spawn(process.execPath, [...SANDBOX_FLAGS, RUNNER], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      // Nothing from the bridge's environment (API keys, NODE_OPTIONS) leaks in.
      env: {},
      serialization: 'json',
    });
    this.child.stdout?.on('data', (d) => console.log(`[script ${modeId}]`, String(d).trimEnd()));
    this.child.stderr?.on('data', (d) => console.warn(`[script ${modeId}]`, String(d).trimEnd()));
    this.child.on('message', (m) => this.onMessage(m));
    this.child.on('error', (e) => {
      this.fail(`스크립트 프로세스를 시작하지 못했습니다: ${e.message}`);
      // A failed spawn never emits 'exit'.
      if (this.child.pid === undefined) this.finish();
    });
    this.child.on('exit', (code, signal) => {
      if (!this.stopping && !this.exitReason) this.exitReason = `스크립트가 예기치 않게 종료되었습니다 (${signal ?? `code ${code}`}).`;
      this.finish();
    });
    this.send({ type: 'init', script, health });

    this.timer = setInterval(() => {
      if (Date.now() - this.lastBeat > HEARTBEAT_TIMEOUT_MS) {
        this.fail('스크립트가 2초 넘게 응답하지 않아 중지했습니다. 무한 루프나 너무 무거운 계산이 있는지 확인하세요.');
        return;
      }
      if (this.samples.length) this.send({ type: 'samples', samples: this.samples });
      this.samples = [];
      if (this.healthEvents.length) this.send({ type: 'health', events: this.healthEvents });
      this.healthEvents = [];
    }, SAMPLE_FLUSH_MS);
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  gesture(gesture: string): void {
    this.send({ type: 'gesture', gesture });
  }

  sample(s: Sample): void {
    // A bounded buffer: if the child stalls, old samples are dropped rather than piling up.
    if (this.samples.length < 200) this.samples.push(s);
  }

  health(e: HealthEvent): void {
    if (this.healthEvents.length < HEALTH_BUFFER_MAX) this.healthEvents.push(e);
  }

  /** Replaces what ring.health() returns (source switched). */
  healthSnapshot(latest: Partial<Record<HealthKind, HealthEvent>>): void {
    this.send({ type: 'healthSnapshot', latest });
  }

  stop(): void {
    this.stopping = true;
    this.kill();
  }

  private finish(): void {
    if (this.exited) return;
    this.exited = true;
    clearInterval(this.timer);
    this.events.exit(this.stopping ? undefined : this.exitReason);
  }

  private fail(reason: string): void {
    if (this.exitReason || this.stopping) return;
    this.exitReason = reason;
    this.kill();
  }

  private kill(): void {
    clearInterval(this.timer);
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGKILL');
  }

  private send(m: object): void {
    if (!this.child.connected) return;
    try {
      this.child.send(m);
    } catch {}
  }

  private onMessage(m: any): void {
    if (this.stopping || this.exitReason || !m || typeof m !== 'object') return;
    switch (m.type) {
      case 'hb':
        this.lastBeat = Date.now();
        return;
      case 'ready':
        return;
      case 'action':
        this.events.action(m.action, typeof m.label === 'string' ? m.label : undefined);
        return;
      case 'log':
        if (Array.isArray(m.args)) this.events.log(m.args.map((a: unknown) => String(a).slice(0, 2000)).join(' '));
        return;
      case 'error': {
        const message = scriptStack(String(m.message ?? ''));
        if (m.fatal === true) this.fail(`스크립트를 실행하지 못했습니다: ${message}`);
        else this.events.error(message);
        return;
      }
    }
  }
}
