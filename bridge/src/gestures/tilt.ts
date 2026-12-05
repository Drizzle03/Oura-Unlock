import type { Detector } from './detector.ts';
import { calibratedRoll, type TiltRef } from '../../../shared/tilt.ts';
import type { GestureEvent, Sample } from '../types.ts';

type Axis = 'x' | 'y' | 'z';

export interface TiltOptions {
  /** Raw sensor axes, used only without a calibration `ref`. */
  sideAxis: Axis;
  upAxis: Axis;
  /** Degrees from the resting pose that fire. */
  fireDeg: number;
  holdMs: number;
  /** Flip left/right. */
  invert: boolean;
  /** Lab calibration (see shared/tilt.ts): roll measured from the user's own resting pose. */
  ref?: TiltRef;
}

/**
 * Tilt-and-hold, from the planning notes: lean the hand one way and hold to
 * fire once; must come back near neutral before it can fire again.
 */
export class TiltHoldDetector implements Detector {
  readonly id = 'tilt';
  readonly label = '기울이고 유지';
  /** Latest roll in degrees (right positive), for the Lab's live gauge; null = unknown. */
  roll: number | null = null;
  private gravity = { x: 0, y: 0, z: 0 };
  private gMag = 0;
  private primed = false;
  private armed = true;
  private holdSince: { dir: 'left' | 'right'; t: number } | undefined;
  private opts: TiltOptions;

  constructor(opts: Partial<TiltOptions> = {}) {
    this.opts = { sideAxis: 'y', upAxis: 'z', fireDeg: 25, holdMs: 200, invert: false, ...opts };
  }

  /** Re-arms once back within this angle; scales with fireDeg so small fire angles still re-arm. */
  private get neutralDeg(): number {
    return Math.min(10, this.opts.fireDeg * 0.45);
  }

  update(s: Sample): GestureEvent | null {
    // Skip jolts (flicks, shakes): they aren't orientation.
    const mag = Math.hypot(s.x, s.y, s.z);
    this.gMag = this.gMag ? this.gMag + 0.02 * (mag - this.gMag) : mag;
    if (this.primed && Math.abs(mag / this.gMag - 1) > 0.3) return null;
    // Low-pass to separate gravity (orientation) from jolts.
    const a = this.primed ? 0.15 : 1;
    this.primed = true;
    this.gravity.x += a * (s.x - this.gravity.x);
    this.gravity.y += a * (s.y - this.gravity.y);
    this.gravity.z += a * (s.z - this.gravity.z);

    const raw = this.opts.ref
      ? calibratedRoll(this.gravity, this.opts.ref)
      : (Math.atan2(this.gravity[this.opts.sideAxis], this.gravity[this.opts.upAxis]) * 180) / Math.PI;
    const roll = raw === null ? null : this.opts.invert ? -raw : raw;
    this.roll = roll;
    if (roll === null) {
      this.holdSince = undefined;
      return null;
    }

    if (Math.abs(roll) < this.neutralDeg) {
      this.armed = true;
      this.holdSince = undefined;
      return null;
    }
    if (!this.armed || Math.abs(roll) < this.opts.fireDeg) {
      this.holdSince = undefined;
      return null;
    }
    const dir = roll < 0 ? 'left' : 'right';
    if (this.holdSince?.dir !== dir) {
      this.holdSince = { dir, t: s.t };
      return null;
    }
    if (s.t - this.holdSince.t < this.opts.holdMs) return null;

    this.armed = false;
    this.holdSince = undefined;
    return { gesture: `tilt_${dir}`, t: s.t, detail: { roll: Math.round(roll) } };
  }

  reset(): void {
    this.primed = false;
    this.gMag = 0;
    this.roll = null;
    this.armed = true;
    this.holdSince = undefined;
  }
}
