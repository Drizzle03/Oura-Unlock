import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import type { Sample } from './types.ts';

const DIR = new URL('../../data/recordings/', import.meta.url).pathname;

/**
 * Saves labelled sample clips as JSON lines so the team can look at real motion
 * data when choosing gestures and tuning detectors.
 */
export class Recorder {
  private out: WriteStream | undefined;
  private count = 0;
  file: string | undefined;

  get recording(): boolean {
    return this.out !== undefined;
  }

  start(label: string, source: string): string {
    this.stop();
    mkdirSync(DIR, { recursive: true });
    const safe = label.replace(/[^\p{L}\p{N}_-]+/gu, '_') || 'clip';
    this.file = `${new Date().toISOString().replace(/[:.]/g, '-')}_${safe}.jsonl`;
    this.out = createWriteStream(DIR + this.file);
    this.out.write(JSON.stringify({ type: 'meta', label, source, startedAt: Date.now() }) + '\n');
    this.count = 0;
    return this.file;
  }

  write(s: Sample): void {
    if (!this.out) return;
    this.out.write(JSON.stringify(s) + '\n');
    this.count++;
  }

  stop(): { file: string; samples: number } | undefined {
    if (!this.out) return undefined;
    this.out.end();
    this.out = undefined;
    return { file: this.file!, samples: this.count };
  }
}
