import type { Detector } from './detector.ts';
import { HighPass } from './highpass.ts';
import { G } from '../sources/mock.ts';
import type { GestureEvent, Sample } from '../types.ts';

export interface ShakeOptions {
  /** Swing amplitude (in g) a direction change must exceed to count. */
  swingG: number;
  /** Direction changes needed within windowMs. */
  flips: number;
  windowMs: number;
  /** After firing, stay quiet this long before another shake can fire. */
  rearmMs: number;
}

/**
 * PROVISIONAL: tuned only against the mock shake in sources/mock.ts. Retune on
 * real ring recordings before trusting it.
 *
 * A shake is the hand swinging back and forth: the high-passed x or y signal
 * changes sign with large amplitude several times in quick succession. A
 * flick or a tilt swings once or twice at most.
 */
export class ShakeDetector implements Detector {
  readonly id = 'shake';
  readonly label = '흔들기 (임시)';
  private hp = new HighPass(0.2);
  private axes = { x: { sign: 0, flips: [] as number[] }, y: { sign: 0, flips: [] as number[] } };
  private armed = true;
  private lastSwing = -Infinity;
  private opts: ShakeOptions;

  constructor(opts: Partial<ShakeOptions> = {}) {
    this.opts = { swingG: 0.35, flips: 3, windowMs: 900, rearmMs: 400, ...opts };
  }

  update(s: Sample): GestureEvent | null {
    const h = this.hp.update(s);
    let fired: number | undefined;
    for (const k of ['x', 'y'] as const) {
      const v = h[k] / G;
      if (Math.abs(v) < this.opts.swingG) continue;
      this.lastSwing = s.t;
      const axis = this.axes[k];
      const sign = Math.sign(v);
      if (sign === axis.sign) continue;
      if (axis.sign !== 0) axis.flips.push(s.t);
      axis.sign = sign;
      axis.flips = axis.flips.filter((t) => s.t - t <= this.opts.windowMs);
      if (axis.flips.length >= this.opts.flips) fired = axis.flips.length;
    }

    if (!this.armed) {
      if (s.t - this.lastSwing >= this.opts.rearmMs) this.armed = true;
      return null;
    }
    if (fired === undefined) return null;
    this.armed = false;
    this.clearAxes();
    return { gesture: 'shake', t: s.t, detail: { flips: fired } };
  }

  private clearAxes(): void {
    for (const a of Object.values(this.axes)) {
      a.sign = 0;
      a.flips = [];
    }
  }

  reset(): void {
    this.hp.reset();
    this.clearAxes();
    this.armed = true;
    this.lastSwing = -Infinity;
  }
}
