/**
 * Calibrated wrist roll, shared by the bridge's tilt gestures and the web's
 * analog tilt (games, demo slides).
 *
 * Calibration stores the gravity direction with the hand at rest (`up`) and the
 * direction a right tilt moves it (`side`, orthogonal to `up`). Roll is the
 * angle of gravity inside that plane: 0 in the user's own resting pose, positive
 * to the right — whichever way the ring sits on the finger (no snapping to one
 * sensor axis), and unaffected by bending the wrist up or down.
 */

export interface Vec {
  x: number;
  y: number;
  z: number;
}

export interface TiltRef {
  /** Unit gravity with the hand at rest. */
  up: Vec;
  /** Unit direction a right tilt moves gravity, orthogonal to `up`. */
  side: Vec;
  /** How far the user tilted during calibration (degrees, positive). */
  rightDeg: number;
  leftDeg?: number;
}

const DEG = 180 / Math.PI;

export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z;
export const norm = (a: Vec) => Math.hypot(a.x, a.y, a.z);
const scale = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const unit = (a: Vec): Vec => scale(a, 1 / (norm(a) || 1));

/** Roll of gravity `g` in degrees (right positive), or null when the wrist is bent too far to tell. */
export function calibratedRoll(g: Vec, ref: TiltRef): number | null {
  const u = dot(g, ref.up);
  const s = dot(g, ref.side);
  if (Math.hypot(u, s) < 0.5 * norm(g)) return null;
  return Math.atan2(s, u) * DEG;
}

/** Builds the roll plane from the mean gravity at rest and held tilted right. */
export function solveRight(neutral: Vec, right: Vec): TiltRef {
  const up = unit(neutral);
  const r = unit(right);
  const along = dot(r, up);
  const off = { x: r.x - along * up.x, y: r.y - along * up.y, z: r.z - along * up.z };
  return { up, side: unit(off), rightDeg: Math.atan2(norm(off), along) * DEG };
}

/** Lab sensitivity default after calibration: fire at 55% of the smaller tilt the user showed. */
export function fireDegFor(ref: TiltRef): number {
  const shown = Math.min(ref.rightDeg, ref.leftDeg ?? ref.rightDeg);
  return Math.round(Math.min(40, Math.max(10, shown * 0.55)));
}

/** A value from storage or the network that should be a TiltRef. */
export function isTiltRef(v: unknown): v is TiltRef {
  const isVec = (a: any) => a && [a.x, a.y, a.z].every((n) => typeof n === 'number' && Number.isFinite(n));
  const r = v as any;
  return !!r && isVec(r.up) && isVec(r.side) && typeof r.rightDeg === 'number' && (r.leftDeg === undefined || typeof r.leftDeg === 'number');
}
