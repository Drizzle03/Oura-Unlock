import { spawn, type ChildProcess } from 'node:child_process';
import type { Action, ActionResult } from '../../shared/protocol.ts';
import { hudBinary, NoSwiftError } from './actions/native.ts';

export type HudTone = 'ok' | 'test' | 'blocked' | 'error';

export interface HudCard {
  title: string;
  subtitle: string;
  icon: string;
  tone: HudTone;
}

/** OURA_HUD_DEBUG=1 logs every command here and in the HUD process. */
const DEBUG = process.env.OURA_HUD_DEBUG === '1';
/** A card that waited longer than this for the HUD to start is stale; drop it. */
const STALE_MS = 1500;
const MAX_BACKOFF_MS = 30_000;
/** A HUD that ran this long before dying counts as healthy; backoff restarts from 1 s. */
const HEALTHY_MS = 30_000;

export const TONE: Record<ActionResult, HudTone> = {
  executed: 'ok',
  dry_run: 'test',
  blocked: 'blocked',
  error: 'error',
};

const MEDIA_ICON = { play_pause: '⏯', next: '⏭', previous: '⏮', mute: '🔇', volume_up: '🔊', volume_down: '🔉' };
const KEY_ICON: Record<string, string> = { right: '→', left: '←', up: '↑', down: '↓' };

/** A glyph for the action; the HUD draws known glyphs as SF Symbols. */
export function actionIcon(a: Action): string {
  switch (a.type) {
    case 'key':
      return (a.modifiers?.length ? undefined : KEY_ICON[a.key]) ?? '⌨';
    case 'media':
      return MEDIA_ICON[a.command] ?? '⏯';
    case 'mouse':
      return '🖱';
    case 'open_app':
      return '🚀';
    case 'notify':
      return '🔔';
    case 'shell':
      return '⚙';
  }
}

/**
 * The on-screen gesture HUD (native/hud.swift), a long-running child that
 * reads one JSON command per line. Started on the first card while enabled,
 * restarted with backoff if it dies, and never allowed to block or break an
 * action: every write happens after dispatch and errors are swallowed.
 */
export class Hud {
  private enabled = false;
  private proc: ChildProcess | undefined;
  private starting = false;
  /** Build failed (e.g. no swiftc): stay quiet until the setting is toggled again. */
  private unavailable = false;
  private failures = 0;
  private restartTimer: NodeJS.Timeout | undefined;
  private pending: { line: string; t: number } | undefined;

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) {
      this.unavailable = false;
      this.failures = 0;
      this.prepare();
    } else {
      this.stop();
    }
  }

  /** Compiles the binary in the background so the first card isn't late. Doesn't spawn. */
  prepare(): void {
    if (!this.enabled || this.unavailable) return;
    hudBinary().catch((e) => this.buildFailed(e));
  }

  /** Queues a card; returns immediately. */
  show(card: HudCard): void {
    if (!this.enabled || this.unavailable) return;
    setImmediate(() => this.send(JSON.stringify({ type: 'show', ...card })));
  }

  stop(): void {
    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
    this.pending = undefined;
    const p = this.proc;
    this.proc = undefined;
    if (!p) return;
    try {
      p.stdin?.end(JSON.stringify({ type: 'quit' }) + '\n');
    } catch {}
    setTimeout(() => p.exitCode === null && p.kill(), 500).unref();
  }

  private send(line: string): void {
    if (!this.enabled) return;
    if (DEBUG) console.log('[hud] →', line);
    if (this.proc?.stdin?.writable) {
      this.proc.stdin.write(line + '\n');
      return;
    }
    this.pending = { line, t: Date.now() };
    this.start();
  }

  private start(): void {
    if (this.starting || this.proc || this.restartTimer || this.unavailable) return;
    this.starting = true;
    hudBinary()
      .then((bin) => {
        if (!this.enabled || this.proc) return;
        this.spawn(bin);
      })
      .catch((e) => this.buildFailed(e))
      .finally(() => {
        this.starting = false;
      });
  }

  private spawn(bin: string): void {
    const startedAt = Date.now();
    const p = spawn(bin, [], { stdio: ['pipe', 'ignore', 'pipe'] });
    this.proc = p;
    p.stdin!.on('error', () => {}); // EPIPE if it died; the exit handler deals with it
    p.stderr!.setEncoding('utf8');
    p.stderr!.on('data', (chunk: string) => {
      for (const l of chunk.split('\n')) if (l.trim()) console.log('[hud]', l);
    });
    p.on('error', (e) => console.warn('[hud] failed to start:', e.message));
    p.on('exit', (code, signal) => {
      if (this.proc !== p) return; // stopped on purpose
      this.proc = undefined;
      if (!this.enabled) return;
      this.failures = Date.now() - startedAt > HEALTHY_MS ? 1 : this.failures + 1;
      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (this.failures - 1));
      console.warn(`[hud] exited (${signal ?? code}); restarting in ${delay / 1000}s`);
      this.restartTimer = setTimeout(() => {
        this.restartTimer = undefined;
        this.start();
      }, delay);
      this.restartTimer.unref();
    });
    console.log(`[hud] started pid ${p.pid}`);
    const pending = this.pending;
    this.pending = undefined;
    if (pending && Date.now() - pending.t < STALE_MS) p.stdin!.write(pending.line + '\n');
  }

  private buildFailed(e: unknown): void {
    if (this.unavailable) return;
    this.unavailable = true;
    this.pending = undefined;
    const why = e instanceof NoSwiftError ? e.message : `${(e as Error).message}`;
    console.warn('[hud] 화면 표시 없이 계속합니다:', why);
  }
}
