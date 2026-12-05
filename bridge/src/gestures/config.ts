import { join } from 'node:path';
import { DATA_DIR, readJson, writeJsonAtomic } from '../storage.ts';
import type { Sample } from '../types.ts';

type Axis = 'x' | 'y' | 'z';

/** Per-ring gesture tuning, persisted in data/gestures.json and editable from the Lab. */
export interface GestureConfig {
  tilt: { sideAxis: Axis; upAxis: Axis; invert: boolean; fireDeg: number };
  /** Flick: sample-to-sample jump (g) that counts as a flick. Lower = more sensitive. */
  flickG: number;
  /** Shake: swing amplitude (g) per direction change. Higher = harder to trigger by accident. */
  shakeG: number;
}

export const DEFAULT_GESTURES: GestureConfig = {
  tilt: { sideAxis: 'y', upAxis: 'z', invert: false, fireDeg: 25 },
  flickG: 0.14,
  // 0.35 g fired constantly on the real ring while still; start stricter.
  shakeG: 0.6,
};

const FILE = join(DATA_DIR, 'gestures.json');

export function loadGestureConfig(): GestureConfig {
  const c = readJson<Partial<GestureConfig>>(FILE, {});
  return { ...DEFAULT_GESTURES, ...c, tilt: { ...DEFAULT_GESTURES.tilt, ...(c.tilt ?? {}) } };
}

export function saveGestureConfig(c: GestureConfig): void {
  writeJsonAtomic(FILE, c);
}

const AXES: Axis[] = ['x', 'y', 'z'];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Merge a partial update from the Lab, keeping values in sane ranges. */
export function mergeGestureConfig(base: GestureConfig, patch: unknown): GestureConfig {
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, any>;
  const t = (p.tilt && typeof p.tilt === 'object' ? p.tilt : {}) as Record<string, any>;
  const axis = (v: unknown, d: Axis) => (AXES.includes(v as Axis) ? (v as Axis) : d);
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return {
    tilt: {
      sideAxis: axis(t.sideAxis, base.tilt.sideAxis),
      upAxis: axis(t.upAxis, base.tilt.upAxis),
      invert: typeof t.invert === 'boolean' ? t.invert : base.tilt.invert,
      fireDeg: clamp(num(t.fireDeg, base.tilt.fireDeg), 12, 60),
    },
    flickG: clamp(num(p.flickG, base.flickG), 0.06, 0.6),
    shakeG: clamp(num(p.shakeG, base.shakeG), 0.2, 1.5),
  };
}

/**
 * Two-step tilt calibration: average the gravity vector while the hand rests
 * ("neutral"), then while it is held tilted to the RIGHT. The axis that changed
 * most is the side axis, the dominant axis at rest is the up axis, and the sign
 * makes a right tilt read as positive roll.
 */
export class TiltCalibrator {
  private acc: { x: number; y: number; z: number; n: number } | null = null;
  private neutral: { x: number; y: number; z: number } | null = null;

  /** Start averaging samples for `ms`, then resolve with the mean vector. */
  capture(ms: number): Promise<{ x: number; y: number; z: number }> {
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

  setNeutral(v: { x: number; y: number; z: number }): void {
    this.neutral = v;
  }

  /** Given the right-tilt mean, derive the tilt settings (or throw a Korean error). */
  solve(right: { x: number; y: number; z: number }): GestureConfig['tilt'] {
    const n = this.neutral;
    if (!n) throw new Error('먼저 손을 편하게 둔 상태를 측정해 주세요.');
    const d = { x: right.x - n.x, y: right.y - n.y, z: right.z - n.z };
    const sideAxis = AXES.reduce((a, b) => (Math.abs(d[b]) > Math.abs(d[a]) ? b : a));
    const rest = AXES.filter((a) => a !== sideAxis);
    const upAxis = rest.reduce((a, b) => (Math.abs(n[b]) > Math.abs(n[a]) ? b : a));
    const mag = Math.hypot(n.x, n.y, n.z) || 1;
    if (Math.abs(d[sideAxis]) < mag * 0.25) throw new Error('기울기가 너무 작아요. 오른쪽으로 더 크게 기울인 채로 다시 해 주세요.');
    const roll = (v: { x: number; y: number; z: number }) => Math.atan2(v[sideAxis], v[upAxis]);
    const invert = roll(right) - roll(n) < 0;
    return { sideAxis, upAxis, invert, fireDeg: DEFAULT_GESTURES.tilt.fireDeg };
  }
}
