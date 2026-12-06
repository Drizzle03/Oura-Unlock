import type { Detector } from './detector.ts';
import { G } from '../sources/mock.ts';
import type { GestureEvent, Sample } from '../types.ts';

export interface FlickOptions {
  /** Sample-to-sample change (g) that counts as a flick. Lower = more sensitive. */
  fireG: number;
}

/**
 * Real Ring 5 captures (2026-12-06): flicking the ring with a finger gives a
 * sample-to-sample jump of 2.4–5.3 g (|a| spikes to 2.5–4.9 g), while tilts and
 * page-turn swipes stay under ~1.7 g. The hand moves too when flicking, so there
 * is no stillness around it to rely on: a flick is simply one very sharp jolt.
 * Time is counted in samples (they arrive in pairs with one timestamp).
 */
const HZ = 49;
/** One flick rings for a few hundred ms; ignore that tail. */
const REFRACTORY_MS = 600;
export const DEFAULT_FLICK_G = 2;

export class FlickDetector implements Detector {
  readonly id = 'flick';
  readonly label = '튕기기';
  private prev: Sample | undefined;
  private n = 0;
  private quietUntil = 0;
  private opts: FlickOptions;

  constructor(opts: Partial<FlickOptions> = {}) {
    this.opts = { fireG: DEFAULT_FLICK_G, ...opts };
  }

  update(s: Sample): GestureEvent | null {
    const p = this.prev;
    this.prev = s;
    this.n++;
    if (!p) return null;
    const jump = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) / G;
    if (jump < this.opts.fireG || this.n < this.quietUntil) return null;
    this.quietUntil = this.n + Math.round((REFRACTORY_MS / 1000) * HZ);
    return { gesture: 'flick', t: s.t, detail: { g: Number(jump.toFixed(2)) } };
  }

  reset(): void {
    this.prev = undefined;
    this.n = 0;
    this.quietUntil = 0;
  }
}

/**
 * Learns the flick strength from a few seconds in which the user flicked the ring
 * 2–4 times: the peak jump of each burst (bursts > 1.2 g, merged within the
 * refractory time). Returns the fire threshold, about half the typical flick.
 */
export function learnFlick(samples: Sample[]): { fireG: number; flicks: number } {
  const peaks: number[] = [];
  let lastBurst = -Infinity;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i], b = samples[i - 1];
    const jump = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) / G;
    if (jump < 1.2) continue;
    if (i - lastBurst > (REFRACTORY_MS / 1000) * HZ) peaks.push(jump);
    else peaks[peaks.length - 1] = Math.max(peaks[peaks.length - 1], jump);
    lastBurst = i;
  }
  if (peaks.length < 2) throw new Error(peaks.length ? '튕기기가 1번만 잡혔어요. 링을 3번, 조금 더 세게 튕겨 주세요.' : '튕기기가 잡히지 않았어요. 링을 손가락으로 톡 세게 튕겨 주세요.');
  const median = [...peaks].sort((x, y) => x - y)[Math.floor(peaks.length / 2)];
  return { fireG: Number(Math.min(4, Math.max(1.8, median * 0.5)).toFixed(2)), flicks: peaks.length };
}
