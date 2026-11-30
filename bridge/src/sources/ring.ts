import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Sample, SampleSource, SourceStatus } from '../types.ts';

const BIN = new URL('../../../ring-stream/target/release/ring-stream', import.meta.url).pathname;

/** Real ring, read through the ring-stream binary (one JSON object per stdout line). */
export class RingSource implements SampleSource {
  readonly kind = 'ring' as const;
  private child: ChildProcess | undefined;
  private keyFile: string;
  private nameFilter: string;

  constructor(keyFile: string, nameFilter = 'Oura') {
    this.keyFile = keyFile;
    this.nameFilter = nameFilter;
  }

  start(onSample: (s: Sample) => void, onStatus: (s: SourceStatus) => void): void {
    if (!existsSync(BIN)) {
      onStatus({ kind: 'ring', state: 'error', message: 'ring-stream not built: npm run build:ring' });
      return;
    }
    if (!existsSync(this.keyFile)) {
      onStatus({ kind: 'ring', state: 'error', message: `key file not found: ${this.keyFile}` });
      return;
    }
    onStatus({ kind: 'ring', state: 'connecting' });
    const child = spawn(BIN, [this.keyFile, this.nameFilter], { stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;

    createInterface({ input: child.stdout! }).on('line', (line) => {
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.type === 'sample') onSample({ t: msg.t, x: msg.x, y: msg.y, z: msg.z });
      else if (msg.type === 'status') onStatus({ kind: 'ring', state: msg.state });
    });
    let lastErr = '';
    createInterface({ input: child.stderr! }).on('line', (line) => {
      lastErr = line;
      console.error('[ring-stream]', line);
    });
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = undefined;
      onStatus({ kind: 'ring', state: code === 0 ? 'idle' : 'error', message: code === 0 ? undefined : lastErr });
    });
  }

  stop(): void {
    // SIGINT lets ring-stream switch the real-time stream off before exiting. If the
    // BLE write hangs it never exits and keeps the ring's only link busy, so force it.
    const child = this.child;
    this.child = undefined;
    if (!child) return;
    child.kill('SIGINT');
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    child.once('exit', () => clearTimeout(force));
  }
}
