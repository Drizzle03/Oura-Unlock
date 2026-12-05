import type { Detector } from './detector.ts';
import { dot, norm, type Vec } from '../../../shared/tilt.ts';
import { G } from '../sources/mock.ts';
import type { GestureEvent, Sample } from '../types.ts';

/** A learned swipe: the direction (ring frame, unit) the hand first accelerates in, and how hard. */
export interface SwipeProfile {
  axis: Vec;
  /** Typical peak linear acceleration of the user's swipe (g). */
  peakG: number;
}

export interface SwipeOptions {
  left?: SwipeProfile;
  /** Defaults to the mirror of `left` (the same sweep the other way). */
  right?: SwipeProfile;
  /** Linear acceleration (g) that starts a swipe. Lower = more sensitive. */
  thresholdG: number;
}

/** Before anything is recorded: the mock ring's lateral axis (y), left = +y. */
const DEFAULT_LEFT: SwipeProfile = { axis: { x: 0, y: 1, z: 0 }, peakG: 0.8 };
/** Below this agreement with a learned direction, a burst is some other motion. */
const MIN_COS = 0.6;
/** A swipe's first push lasts at least this long; a flick or tap is shorter. */
const MIN_LOBE_MS = 60;
/** After a swipe, its own braking (and the next swipe's start) is ignored this long. */
const REFRACTORY_MS = 550;
/** The hand coming back after a swipe looks like a swipe the other way: ignore that direction this long. */
const OPPOSITE_LOCK_MS = 1200;
/** A swipe's push peaks quickly; slower build-ups are the wrist turning. */
const MAX_RISE_MS = 220;

const scale = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const unit = (a: Vec): Vec => scale(a, 1 / (norm(a) || 1));
const neg = (a: Vec): Vec => scale(a, -1);

export interface Lobe {
  t: number;
  /** Unit direction of the peak linear acceleration. */
  dir: Vec;
  /** Peak linear acceleration (g). */
  mag: number;
  /** How long the push stayed above half the threshold (ms). */
  ms: number;
}

/**
 * Finds the first push of a hand movement in the sample stream: linear
 * acceleration (sample minus a slow gravity estimate) rises above `thresholdG`,
 * peaks, and falls back. Reports the peak's direction once the push is over,
 * then ignores the braking that follows for `refractoryMs`.
 */
export class LobeFinder {
  private g: Vec | null = null;
  private lin: Vec = { x: 0, y: 0, z: 0 };
  private ev: { start: number; peak: Vec; mag: number; peakAt: number; lastAbove: number } | null = null;
  private quietUntil = -Infinity;
  private thresholdG: number;
  private refractoryMs: number;

  constructor(thresholdG: number, refractoryMs = REFRACTORY_MS) {
    this.thresholdG = thresholdG;
    this.refractoryMs = refractoryMs;
  }

  update(s: Sample): Lobe | null {
    const v = { x: s.x / G, y: s.y / G, z: s.z / G };
    if (!this.g) {
      this.g = v;
      return null;
    }
    const raw = { x: v.x - this.g.x, y: v.y - this.g.y, z: v.z - this.g.z };
    this.lin = { x: this.lin.x + 0.5 * (raw.x - this.lin.x), y: this.lin.y + 0.5 * (raw.y - this.lin.y), z: this.lin.z + 0.5 * (raw.z - this.lin.z) };
    const m = norm(this.lin);
    const thr = this.thresholdG;
    // Gravity follows slowly, faster while calm; nearly frozen during a push so the push isn't absorbed.
    const a = this.ev ? 0.005 : m < thr * 0.5 ? 0.04 : 0.01;
    this.g = { x: this.g.x + a * (v.x - this.g.x), y: this.g.y + a * (v.y - this.g.y), z: this.g.z + a * (v.z - this.g.z) };

    if (!this.ev) {
      if (s.t < this.quietUntil) {
        // Still moving (braking, the hand coming back): keep ignoring until it calms down.
        if (m >= thr * 0.7) this.quietUntil = Math.max(this.quietUntil, s.t + 200);
        return null;
      }
      if (m >= thr) this.ev = { start: s.t, peak: { ...this.lin }, mag: m, peakAt: s.t, lastAbove: s.t };
      return null;
    }
    const ev = this.ev;
    const along = dot(this.lin, unit(ev.peak));
    if (m > ev.mag && along > 0) {
      ev.peak = { ...this.lin };
      ev.mag = m;
      ev.peakAt = s.t;
    }
    if (along > thr * 0.5) ev.lastAbove = s.t;
    const long = s.t - ev.start >= 350;
    if (along > 0.3 * ev.mag && !long) return null;
    this.ev = null;
    this.quietUntil = s.t + this.refractoryMs;
    // A slow build-up is the wrist turning (gravity drifting), not a push.
    if (long || ev.peakAt - ev.start > MAX_RISE_MS) return null;
    return { t: s.t, dir: unit(ev.peak), mag: ev.mag, ms: ev.lastAbove - ev.start };
  }

  reset(): void {
    this.g = null;
    this.lin = { x: 0, y: 0, z: 0 };
    this.ev = null;
    this.quietUntil = -Infinity;
  }
}

/** Swipe left / right (hand sweeps sideways, like turning a page), matched against the learned direction. */
export class SwipeDetector implements Detector {
  readonly id = 'swipe';
  readonly label = '손 넘기기';
  private lobes: LobeFinder;
  private left: SwipeProfile;
  private right: SwipeProfile;
  private last: { dir: 'left' | 'right'; t: number } | undefined;

  constructor(opts: Partial<SwipeOptions> = {}) {
    this.left = opts.left ?? DEFAULT_LEFT;
    this.right = opts.right ?? { ...this.left, axis: neg(this.left.axis) };
    this.lobes = new LobeFinder(opts.thresholdG ?? 0.35);
  }

  update(s: Sample): GestureEvent | null {
    const lobe = this.lobes.update(s);
    if (!lobe || lobe.ms < MIN_LOBE_MS) return null;
    const cl = dot(lobe.dir, this.left.axis);
    const cr = dot(lobe.dir, this.right.axis);
    const dir = cl >= cr ? 'left' : 'right';
    if (Math.max(cl, cr) < MIN_COS) return null;
    if (this.last && this.last.dir !== dir && s.t - this.last.t < OPPOSITE_LOCK_MS) return null;
    this.last = { dir, t: s.t };
    return { gesture: `swipe_${dir}`, t: s.t, detail: { g: Number(lobe.mag.toFixed(2)), match: Number(Math.max(cl, cr).toFixed(2)), ms: lobe.ms } };
  }

  reset(): void {
    this.lobes.reset();
    this.last = undefined;
  }
}

/**
 * Learns a swipe from a few seconds of samples in which the user swiped the
 * same way 2–4 times (returning slowly in between). The strongest push sets the
 * direction; pushes that agree with it are averaged. Throws a Korean message.
 */
export function learnSwipe(samples: Sample[]): SwipeProfile {
  const finder = new LobeFinder(0.2);
  const lobes = samples.map((s) => finder.update(s)).filter((l): l is Lobe => !!l && l.ms >= MIN_LOBE_MS);
  if (lobes.length === 0) throw new Error('넘기는 동작이 잡히지 않았어요. 조금 더 빠르고 크게 넘겨 주세요.');
  const strongest = lobes.reduce((a, b) => (b.mag > a.mag ? b : a));
  const same = lobes.filter((l) => dot(l.dir, strongest.dir) > 0.7);
  if (same.length < 2) throw new Error(`같은 방향 넘기기가 ${same.length}번만 잡혔어요. 넘긴 뒤 손은 천천히 돌아오면서 3번 해 주세요.`);
  const sum = same.reduce((acc, l) => ({ x: acc.x + l.dir.x * l.mag, y: acc.y + l.dir.y * l.mag, z: acc.z + l.dir.z * l.mag }), { x: 0, y: 0, z: 0 });
  const mags = same.map((l) => l.mag).sort((a, b) => a - b);
  return { axis: unit(sum), peakG: Number(mags[Math.floor(mags.length / 2)].toFixed(2)) };
}

/** Threshold from what the user showed: about half their typical swipe (0.15–0.9 g). */
export function swipeThresholdFor(left: SwipeProfile, right?: SwipeProfile): number {
  const peak = Math.min(left.peakG, right?.peakG ?? left.peakG);
  return Number(Math.min(0.9, Math.max(0.15, peak * 0.45)).toFixed(2));
}
