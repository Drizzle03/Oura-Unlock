import type { Detector } from './detector.ts';
import { dot, norm, type Vec } from '../../../shared/tilt.ts';
import { G } from '../sources/mock.ts';
import type { GestureEvent, Sample } from '../types.ts';

/**
 * A learned swipe (손 넘기기, done like turning a page): the direction gravity swings
 * in the ring frame when the wrist turns that way, plus how far and how fast the
 * user turned while recording.
 */
export interface SwipeProfile {
  axis: Vec;
  /** Typical turn away from the resting pose (degrees). */
  turnDeg: number;
  /** Typical peak turning speed (degrees per second). */
  speedDps: number;
}

export interface SwipeOptions {
  left?: SwipeProfile;
  /** Defaults to the mirror of `left` (the same turn the other way). */
  right?: SwipeProfile;
  /** Turn (degrees) from the resting pose that counts as a swipe. Lower = more sensitive. */
  turnDeg: number;
  /**
   * The tilt calibration's "right" direction (gravity swing for a right roll, ring frame). When set,
   * it decides left/right instead of the recorded profiles: on the real ring it matched page turns
   * far better (right 0.94, left -0.87) than recordings, which came out different take to take.
   */
  rightAxis?: Vec;
}

/**
 * Real Ring 5 captures (2026-12-06): a page-turn swipe turns the wrist 50–80° at
 * 230–1400°/s and comes back; gravity swings the same way in the ring frame each
 * time even though the resting pose drifts by ~25°. A plain tilt is slow (<150°/s).
 * The ring sends samples in pairs with one arrival time, so time here is counted
 * in samples at the ring's rate, never from timestamps.
 */
const HZ = 49;
/** Before anything is recorded: the mock ring's roll axis, left = gravity toward -y. */
const DEFAULT_LEFT: SwipeProfile = { axis: { x: 0, y: -1, z: 0 }, turnDeg: 55, speedDps: 400 };
/** Below this agreement with a learned direction, a turn is some other motion. */
const MIN_COS = 0.55;
/** Slower than this is a deliberate tilt, not a swipe. */
const MIN_SPEED_DPS = 180;
/** "Still" for the resting pose: slower than this for CALM_MS. */
const CALM_DPS = 70;
const CALM_MS = 250;
/** A swipe often overshoots back the other way after returning: ignore that direction this long. */
const OPPOSITE_LOCK_MS = 2000;
/** Back within this of the resting pose re-arms for the next swipe, still or not. */
const REARM_DEG = 15;
/** A sample-to-sample jump this big is a flick (real flicks 2.1-5.3 g, swipes peak ~1.7 g). */
const JOLT_G = 1.8;
/** Samples (~150 ms) a swipe waits, and looks back, for a flick's jolt before it counts. */
const JOLT_WINDOW = 7;

const scale = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const unit = (a: Vec): Vec => scale(a, 1 / (norm(a) || 1));
const lerpUnit = (a: Vec, b: Vec, k: number): Vec => unit({ x: a.x + k * (b.x - a.x), y: a.y + k * (b.y - a.y), z: a.z + k * (b.z - a.z) });
const angleDeg = (a: Vec, b: Vec) => (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI;

export interface Turn {
  t: number;
  /** Unit direction gravity swung (ring frame), from the resting pose. */
  swing: Vec;
  /** Degrees from the resting pose when it fired. */
  dev: number;
  /** Peak turning speed over the last ~0.3 s (deg/s). */
  speed: number;
}

/**
 * Finds quick wrist turns: gravity leaves the recent resting pose by `turnDeg`
 * while turning faster than `speedDps`. One report per turn; it re-arms once the
 * hand is still again (wherever it ends up).
 */
export class TurnFinder {
  private g: Vec | null = null;
  private prev: Vec | null = null;
  private base: Vec | null = null;
  private speeds: number[] = [];
  private calmFor = 0;
  private armed = true;
  private n = 0;
  turnDeg: number;
  speedDps: number;

  constructor(turnDeg: number, speedDps = MIN_SPEED_DPS) {
    this.turnDeg = turnDeg;
    this.speedDps = speedDps;
  }

  update(s: Sample): Turn | null {
    const u = unit(s);
    this.n++;
    this.g = this.g ? lerpUnit(this.g, u, 0.35) : u;
    const speed = this.prev ? angleDeg(this.prev, this.g) * HZ : 0;
    this.prev = this.g;
    this.speeds.push(speed);
    if (this.speeds.length > 15) this.speeds.shift();
    this.calmFor = speed < CALM_DPS ? this.calmFor + 1000 / HZ : 0;
    if (this.calmFor >= CALM_MS) {
      this.base = this.base ? lerpUnit(this.base, this.g, 0.2) : this.g;
      this.armed = true;
    }
    // Quick swipes in a row (~1.4 s apart on the real ring) never let the hand go still:
    // being back near the resting pose is enough to take the next one.
    if (!this.armed && this.base && angleDeg(this.base, this.g) < REARM_DEG) this.armed = true;
    if (!this.base || !this.armed) return null;
    const dev = angleDeg(this.base, this.g);
    const peak = Math.max(...this.speeds);
    if (dev < this.turnDeg || peak < this.speedDps) return null;
    this.armed = false;
    const swing = unit({ x: this.g.x - this.base.x, y: this.g.y - this.base.y, z: this.g.z - this.base.z });
    return { t: (this.n * 1000) / HZ, swing, dev, speed: peak };
  }

  /** The current resting pose and smoothed gravity (for measuring a turn's full size). */
  get rest(): Vec | null {
    return this.base;
  }
  get gravity(): Vec | null {
    return this.g;
  }

  reset(): void {
    this.g = this.prev = this.base = null;
    this.speeds = [];
    this.calmFor = 0;
    this.armed = true;
    this.n = 0;
  }
}

/** Swipe left / right (a quick page-turning wrist turn), matched against the learned direction. */
export class SwipeDetector implements Detector {
  readonly id = 'swipe';
  readonly label = '손 넘기기';
  private turns: TurnFinder;
  private left: SwipeProfile;
  private right: SwipeProfile;
  private last: { dir: 'left' | 'right'; t: number } | undefined;
  /** A recognised swipe waiting out the jolt check, and samples since the last flick-sized jolt. */
  private pending: { event: GestureEvent; dir: 'left' | 'right'; t: number; wait: number } | undefined;
  private prev: Sample | undefined;
  private sinceJolt = Infinity;

  constructor(opts: Partial<SwipeOptions> = {}) {
    if (opts.rightAxis) {
      const right = unit(opts.rightAxis);
      this.right = { axis: right, turnDeg: 60, speedDps: 0 };
      this.left = { axis: scale(right, -1), turnDeg: 60, speedDps: 0 };
    } else {
      this.left = opts.left ?? DEFAULT_LEFT;
      this.right = opts.right ?? { ...this.left, axis: scale(this.left.axis, -1) };
    }
    // Recorded swipes are often far faster than everyday ones; keep the bar low (real swipes went down to ~230°/s).
    const speed = Math.min(250, Math.max(MIN_SPEED_DPS, 0.3 * Math.min(this.left.speedDps, this.right.speedDps)));
    this.turns = new TurnFinder(opts.turnDeg ?? 30, speed);
  }

  update(s: Sample): GestureEvent | null {
    // A flick jolts the wrist round as well; a turn with a flick-sized jolt around it is that flick.
    const p = this.prev;
    this.prev = s;
    const jolt = p ? Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) / G >= JOLT_G : false;
    this.sinceJolt = jolt ? 0 : this.sinceJolt + 1;
    if (this.pending) {
      if (jolt) this.pending = undefined;
      else if (--this.pending.wait <= 0) {
        const { event, dir, t } = this.pending;
        this.pending = undefined;
        this.last = { dir, t };
        return event;
      }
    }

    const turn = this.turns.update(s);
    if (!turn) return null;
    const cl = dot(turn.swing, this.left.axis);
    const cr = dot(turn.swing, this.right.axis);
    const dir = cl >= cr ? 'left' : 'right';
    const match = Math.max(cl, cr);
    if (match < MIN_COS || this.sinceJolt <= JOLT_WINDOW) return null;
    if (this.last && this.last.dir !== dir && turn.t - this.last.t < OPPOSITE_LOCK_MS) return null;
    const event = { gesture: `swipe_${dir}` as const, t: s.t, detail: { deg: Math.round(turn.dev), dps: Math.round(turn.speed), match: Number(match.toFixed(2)) } };
    this.pending = { event, dir, t: turn.t, wait: JOLT_WINDOW };
    return null;
  }

  reset(): void {
    this.turns.reset();
    this.last = undefined;
    this.pending = undefined;
    this.prev = undefined;
    this.sinceJolt = Infinity;
  }
}

/**
 * Learns a swipe from a few seconds of samples in which the user swiped the same
 * way 2–4 times. The largest group of turns pointing the same way sets the
 * direction; their size and speed set the profile. Throws a Korean message.
 */
export function learnSwipe(samples: Sample[]): SwipeProfile {
  const finder = new TurnFinder(20, 150);
  const found: (Turn & { peakDev: number; base: Vec })[] = [];
  let follow = 0;
  for (const s of samples) {
    const t = finder.update(s);
    if (t && finder.rest) {
      found.push({ ...t, peakDev: t.dev, base: finder.rest });
      follow = Math.round(0.6 * HZ);
    } else if (follow > 0 && finder.gravity) {
      // Follow the latest turn for 0.6 s to measure how far it really goes.
      follow--;
      const open = found[found.length - 1];
      open.peakDev = Math.max(open.peakDev, angleDeg(open.base, finder.gravity));
    }
  }
  if (found.length === 0) throw new Error('넘기는 동작이 잡히지 않았어요. 손목을 조금 더 빠르고 크게 돌려서 넘겨 주세요.');
  // Biggest cluster of same-direction turns.
  let best: typeof found = [];
  for (const a of found) {
    const group = found.filter((b) => dot(a.swing, b.swing) > 0.7);
    if (group.length > best.length) best = group;
  }
  if (best.length < 2) throw new Error(`같은 방향 넘기기가 ${best.length}번만 잡혔어요. 같은 쪽으로 2~3번 넘겨 주세요.`);
  const sum = best.reduce((acc, l) => ({ x: acc.x + l.swing.x, y: acc.y + l.swing.y, z: acc.z + l.swing.z }), { x: 0, y: 0, z: 0 });
  const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  return {
    axis: unit(sum),
    turnDeg: Math.round(median(best.map((l) => l.peakDev))),
    speedDps: Math.round(median(best.map((l) => l.speed))),
  };
}

/** Turn threshold from what the user showed: 40% of their typical turn, capped at 35° (a 52° bar missed everyday swipes). */
export function swipeTurnFor(left: SwipeProfile, right?: SwipeProfile): number {
  const turn = Math.min(left.turnDeg, right?.turnDeg ?? left.turnDeg);
  return Math.round(Math.min(35, Math.max(20, turn * 0.4)));
}
