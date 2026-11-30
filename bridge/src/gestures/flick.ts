import type { Detector } from './detector.ts';
import { G } from '../sources/mock.ts';
import type { GestureEvent, Sample } from '../types.ts';

export interface FlickOptions {
  /** Sample-to-sample change above this (in g) counts as "not quiet". */
  quietG: number;
  /** A burst must peak above this (in g) to be a flick. */
  fireG: number;
  /** Bursts longer than this are something else (shake, waving). */
  maxBurstMs: number;
  /** Quiet required before the burst, so the tail of a shake isn't a flick. */
  preQuietMs: number;
  /** Quiet required after the burst before deciding; this is the latency. */
  postQuietMs: number;
}

/**
 * PROVISIONAL: tuned only against the mock flick in sources/mock.ts. Retune on
 * real ring recordings before trusting it.
 *
 * A flick is one short, sharp burst of motion with stillness on both sides.
 * It works on the sample-to-sample difference (jerk) rather than a high-pass:
 * a flick changes by ~0.4 g in one sample, a tilt by ~0.1 g, so sharpness
 * separates them far better than amplitude does. We wait for the stillness
 * after it, which costs ~postQuietMs of latency but keeps the start of a shake
 * from being reported as a flick.
 */
export class FlickDetector implements Detector {
  readonly id = 'flick';
  readonly label = '튕기기 (임시)';
  private prev: Sample | undefined;
  private lastLoud = -Infinity;
  private burst: { start: number; peak: number; quietBefore: number } | undefined;
  private opts: FlickOptions;

  constructor(opts: Partial<FlickOptions> = {}) {
    this.opts = { quietG: 0.05, fireG: 0.14, maxBurstMs: 300, preQuietMs: 200, postQuietMs: 120, ...opts };
  }

  update(s: Sample): GestureEvent | null {
    const p = this.prev ?? s;
    this.prev = s;
    const mag = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) / G;

    if (mag > this.opts.quietG) {
      if (!this.burst) this.burst = { start: s.t, peak: 0, quietBefore: s.t - this.lastLoud };
      this.burst.peak = Math.max(this.burst.peak, mag);
      this.lastLoud = s.t;
      return null;
    }
    if (!this.burst || s.t - this.lastLoud < this.opts.postQuietMs) return null;

    const b = this.burst;
    this.burst = undefined;
    const ms = this.lastLoud - b.start;
    if (b.peak < this.opts.fireG || ms > this.opts.maxBurstMs || b.quietBefore < this.opts.preQuietMs) return null;
    return { gesture: 'flick', t: s.t, detail: { peak: Number(b.peak.toFixed(2)), ms } };
  }

  reset(): void {
    this.prev = undefined;
    this.lastLoud = -Infinity;
    this.burst = undefined;
  }
}
