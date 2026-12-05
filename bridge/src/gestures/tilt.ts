import type { Detector } from './detector.ts';
import type { GestureEvent, Sample } from '../types.ts';

type Axis = 'x' | 'y' | 'z';

export interface TiltOptions {
  sideAxis: Axis;
  upAxis: Axis;
  fireDeg: number;
  neutralDeg: number;
  holdMs: number;
  /** Flip left/right (set by calibration when the ring's axis points the other way). */
  invert: boolean;
}

/**
 * Tilt-and-hold, from the planning notes: lean the hand one way and hold to
 * fire once; must come back to neutral before it can fire again.
 *
 * Which axis is "roll" on the real ring is unknown until we record data, so the
 * axes and thresholds are constructor options.
 */
export class TiltHoldDetector implements Detector {
  readonly id = 'tilt';
  readonly label = '기울이고 유지';
  private gravity = { x: 0, y: 0, z: 0 };
  private primed = false;
  private armed = true;
  private holdSince: { dir: 'left' | 'right'; t: number } | undefined;
  private opts: TiltOptions;

  constructor(opts: Partial<TiltOptions> = {}) {
    this.opts = { sideAxis: 'y', upAxis: 'z', fireDeg: 25, neutralDeg: 10, holdMs: 200, invert: false, ...opts };
  }

  update(s: Sample): GestureEvent | null {
    // Low-pass to separate gravity (orientation) from jolts.
    const a = this.primed ? 0.15 : 1;
    this.primed = true;
    this.gravity.x += a * (s.x - this.gravity.x);
    this.gravity.y += a * (s.y - this.gravity.y);
    this.gravity.z += a * (s.z - this.gravity.z);

    const raw = (Math.atan2(this.gravity[this.opts.sideAxis], this.gravity[this.opts.upAxis]) * 180) / Math.PI;
    const roll = this.opts.invert ? -raw : raw;

    if (Math.abs(roll) < this.opts.neutralDeg) {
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
    this.armed = true;
    this.holdSince = undefined;
  }
}
