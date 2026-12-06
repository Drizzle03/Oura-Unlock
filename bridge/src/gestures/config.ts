import { join } from 'node:path';
import { calibratedRoll, fireDegFor, isTiltRef, norm, solveRight, type TiltRef, type Vec } from '../../../shared/tilt.ts';
import { DATA_DIR, readJson, writeJsonAtomic } from '../storage.ts';
import type { Sample } from '../types.ts';
import { DEFAULT_FLICK_G } from './flick.ts';
import type { SwipeProfile } from './swipe.ts';

type Axis = 'x' | 'y' | 'z';

/** Per-ring gesture tuning, persisted in data/gestures.json and editable from the Lab. */
export interface GestureConfig {
  tilt: {
    /** Used only until calibrated (`ref`): roll = atan2(side, up) on raw sensor axes. */
    sideAxis: Axis;
    upAxis: Axis;
    /** Flip left/right. */
    invert: boolean;
    /** Tilt (degrees from the resting pose) that fires tilt_left / tilt_right. Lower = more sensitive. */
    fireDeg: number;
    /** Set by the Lab calibration; see shared/tilt.ts. */
    ref?: TiltRef;
  };
  /** Flick: sample-to-sample jump (g) that counts as a flick. Lower = more sensitive. */
  flickG: number;
  /** Shake: swing amplitude (g) per direction change. Higher = harder to trigger by accident. */
  shakeG: number;
  /** Swipe (손 넘기기): directions learned in the Lab (`right` defaults to the mirror of `left`). */
  swipe: { left?: SwipeProfile; right?: SwipeProfile; turnDeg: number };
}

export const DEFAULT_GESTURES: GestureConfig = {
  tilt: { sideAxis: 'y', upAxis: 'z', invert: false, fireDeg: 25 },
  flickG: DEFAULT_FLICK_G,
  // 0.35 g fired constantly on the real ring while still; start stricter.
  shakeG: 0.6,
  swipe: { turnDeg: 30 },
};

const isProfile = (v: any): v is SwipeProfile =>
  !!v && !!v.axis && [v.axis.x, v.axis.y, v.axis.z, v.turnDeg, v.speedDps].every((n) => typeof n === 'number' && Number.isFinite(n));

const FILE = join(DATA_DIR, 'gestures.json');

export function loadGestureConfig(): GestureConfig {
  const c = readJson<Partial<GestureConfig>>(FILE, {});
  const tilt = { ...DEFAULT_GESTURES.tilt, ...(c.tilt ?? {}) };
  if (!isTiltRef(tilt.ref)) delete tilt.ref;
  const swipe = { ...DEFAULT_GESTURES.swipe, ...(c.swipe ?? {}) };
  if (!isProfile(swipe.left)) delete swipe.left;
  if (!isProfile(swipe.right)) delete swipe.right;
  // Before real-ring tuning the flick threshold was ~0.14 g; real flicks are 2–5 g.
  const flickG = typeof c.flickG === 'number' && c.flickG >= 1 ? c.flickG : DEFAULT_FLICK_G;
  return { ...DEFAULT_GESTURES, ...c, tilt, swipe, flickG };
}

export function saveGestureConfig(c: GestureConfig): void {
  writeJsonAtomic(FILE, c);
}

const AXES: Axis[] = ['x', 'y', 'z'];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Merge a partial update from the Lab, keeping values in sane ranges. `tilt.ref: null` clears the calibration. */
export function mergeGestureConfig(base: GestureConfig, patch: unknown): GestureConfig {
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, any>;
  const t = (p.tilt && typeof p.tilt === 'object' ? p.tilt : {}) as Record<string, any>;
  const axis = (v: unknown, d: Axis) => (AXES.includes(v as Axis) ? (v as Axis) : d);
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const tilt: GestureConfig['tilt'] = {
    sideAxis: axis(t.sideAxis, base.tilt.sideAxis),
    upAxis: axis(t.upAxis, base.tilt.upAxis),
    invert: typeof t.invert === 'boolean' ? t.invert : base.tilt.invert,
    fireDeg: clamp(num(t.fireDeg, base.tilt.fireDeg), 8, 45),
  };
  // The ref only comes from calibration (server side); the Lab can only clear it.
  if (base.tilt.ref && t.ref !== null) tilt.ref = base.tilt.ref;
  // Swipe directions likewise come only from recording; `left: null` clears both, `right: null` only the right.
  const w = (p.swipe && typeof p.swipe === 'object' ? p.swipe : {}) as Record<string, any>;
  const swipe: GestureConfig['swipe'] = { turnDeg: clamp(num(w.turnDeg, base.swipe.turnDeg), 15, 70) };
  if (base.swipe.left && w.left !== null) swipe.left = base.swipe.left;
  if (base.swipe.right && w.left !== null && w.right !== null) swipe.right = base.swipe.right;
  return {
    tilt,
    flickG: clamp(num(p.flickG, base.flickG), 1, 5),
    shakeG: clamp(num(p.shakeG, base.shakeG), 0.2, 1.5),
    swipe,
  };
}

const MIN_TILT_DEG = 12;

/**
 * Three-step tilt calibration from the Lab: average gravity with the hand at
 * rest, held tilted RIGHT, then held tilted LEFT. Right defines the roll plane
 * (any ring orientation); left only measures how far that side goes. The fire
 * angle becomes a share of the smaller tilt the user showed.
 */
export class TiltCalibrator {
  private acc: { x: number; y: number; z: number; n: number } | null = null;
  private neutral: Vec | null = null;

  /** Start averaging samples for `ms`, then resolve with the mean vector. */
  capture(ms: number): Promise<Vec> {
    this.acc = { x: 0, y: 0, z: 0, n: 0 };
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        const a = this.acc;
        this.acc = null;
        if (!a || a.n < 10) return reject(new Error('링 데이터가 들어오지 않아요. 실제 링 연결을 확인해 주세요.'));
        resolve({ x: a.x / a.n, y: a.y / a.n, z: a.z / a.n });
      }, ms);
    });
  }

  feed(s: Sample): void {
    if (!this.acc) return;
    this.acc.x += s.x;
    this.acc.y += s.y;
    this.acc.z += s.z;
    this.acc.n++;
  }

  setNeutral(v: Vec): void {
    if (norm(v) === 0) throw new Error('센서 값이 비어 있어요. 링 연결을 확인해 주세요.');
    this.neutral = v;
  }

  /** Right-tilt mean → new tilt settings (or a Korean error). */
  solveRight(right: Vec, base: GestureConfig['tilt']): GestureConfig['tilt'] {
    if (!this.neutral) throw new Error('먼저 손을 편하게 둔 상태를 측정해 주세요.');
    const ref = solveRight(this.neutral, right);
    if (ref.rightDeg < MIN_TILT_DEG) throw new Error('기울기가 너무 작아요. 오른쪽으로 더 크게 기울인 채로 다시 해 주세요.');
    return { ...base, invert: false, ref, fireDeg: fireDegFor(ref) };
  }

  /** Left-tilt mean → settings with the left range measured (or a Korean error). */
  solveLeft(left: Vec, base: GestureConfig['tilt']): GestureConfig['tilt'] {
    if (!base.ref) throw new Error('먼저 오른쪽 기울기를 측정해 주세요.');
    const roll = calibratedRoll(left, base.ref);
    if (roll === null) throw new Error('손목을 위아래로 꺾지 말고 좌우로만 기울여 주세요.');
    if (roll > MIN_TILT_DEG) throw new Error('오른쪽으로 인식됐어요. 왼쪽으로 기울인 채로 다시 해 주세요.');
    if (-roll < MIN_TILT_DEG) throw new Error('기울기가 너무 작아요. 왼쪽으로 더 크게 기울인 채로 다시 해 주세요.');
    const ref = { ...base.ref, leftDeg: Math.round(-roll) };
    return { ...base, ref, fireDeg: fireDegFor(ref) };
  }
}
