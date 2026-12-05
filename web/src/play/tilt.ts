/**
 * Continuous tilt from the raw accelerometer stream (the bridge's `samples`).
 *
 * Gravity is low-pass filtered, then turned into roll/pitch angles:
 *   roll  ≈ atan2(y, z)
 *   pitch ≈ atan2(-x, sqrt(y² + z²))
 * Which axis is "left/right" on the real ring is unknown, so the steering axis
 * and its sign are settings, and "보정" stores the neutral pose as an offset.
 * Once the Sensor Lab calibration exists (gestureConfig.tilt.ref), roll comes
 * from it instead — the same angle the bridge's tilt gestures use, already
 * zero in the user's resting pose — and the roll offset is ignored.
 */
import type { RefObject } from 'react';
import { calibratedRoll } from '../../../shared/tilt.ts';
import type { GestureConfig, Sample } from '../bridge';
import { store } from './common';

export interface TiltSettings {
  axis: 'roll' | 'pitch';
  invert: boolean;
  /** Degrees of tilt for full steering. */
  range: number;
  offsetRoll: number;
  offsetPitch: number;
}

const KEY = 'oura-unlock.tilt';
export const DEFAULT_TILT: TiltSettings = { axis: 'roll', invert: false, range: 15, offsetRoll: 0, offsetPitch: 0 };

export const loadTilt = (): TiltSettings => {
  const saved = store.get<TiltSettings & { v?: number }>(KEY, DEFAULT_TILT);
  // 30° was the old default and felt sluggish on the real ring; keep the user's axis/calibration.
  if (!saved.v && saved.range === 30) return { ...saved, range: DEFAULT_TILT.range };
  return saved;
};
export const saveTilt = (s: TiltSettings) => store.set(KEY, { ...s, v: 2 });

const DEG = 180 / Math.PI;
const DEAD = 2.5; // degrees

export class TiltReader {
  settings: TiltSettings = loadTilt();
  /** Filtered angles, offsets applied (degrees). */
  roll = 0;
  pitch = 0;
  /** Angle on the chosen axis, sign-corrected (degrees). */
  angle = 0;
  /** -1..1 steering from `angle`. */
  steer = 0;
  /** True while samples keep arriving. */
  live = false;
  private g = { x: 0, y: 0, z: 0 };
  /** Slow average of |a|: gravity in raw counts, whatever the ring's scale turns out to be. */
  private gMag = 0;
  private primed = false;
  private lastT = 0;
  private lastSampleAt = 0;
  private calib: { until: number; n: number; roll: number; pitch: number; done: (ok: boolean) => void } | null = null;

  private labRoll = 0;
  /** "가운데 맞추기" on top of the Lab calibration (this view only). */
  private labOffset = 0;

  constructor(
    private samples: RefObject<Sample[]>,
    private lab?: RefObject<GestureConfig | null>,
  ) {}

  /** The Sensor Lab calibration is in use for roll. */
  get labCalibrated() {
    return !!this.lab?.current?.tilt.ref;
  }

  /** Consume new samples; call once per animation frame. */
  update(now = performance.now()) {
    const all = this.samples.current ?? [];
    let i = all.length;
    while (i > 0 && all[i - 1].t > this.lastT) i--;
    for (; i < all.length; i++) this.feed(all[i]);
    if (all.length) this.lastT = Math.max(this.lastT, all[all.length - 1].t);
    this.live = now - this.lastSampleAt < 600;

    const rawRoll = Math.atan2(this.g.y, this.g.z) * DEG;
    const rawPitch = Math.atan2(-this.g.x, Math.hypot(this.g.y, this.g.z)) * DEG;
    if (this.calib) {
      if (now >= this.calib.until) {
        const c = this.calib;
        this.calib = null;
        if (c.n >= 10) {
          this.settings = { ...this.settings, offsetRoll: c.roll / c.n, offsetPitch: c.pitch / c.n };
          saveTilt(this.settings);
          c.done(true);
        } else c.done(false);
      }
    }
    const lab = this.lab?.current?.tilt;
    if (lab?.ref) {
      // Keep the last angle while the wrist is bent too far to read roll.
      const r = calibratedRoll(this.g, lab.ref);
      if (r !== null) this.labRoll = lab.invert ? -r : r;
      this.roll = this.primed ? this.labRoll - this.labOffset : 0;
    } else this.roll = this.primed ? wrap(rawRoll - this.settings.offsetRoll) : 0;
    this.pitch = this.primed ? rawPitch - this.settings.offsetPitch : 0;
    const a = (this.settings.axis === 'roll' ? this.roll : this.pitch) * (this.settings.invert ? -1 : 1);
    this.angle = this.live ? a : 0;
    const mag = Math.max(0, Math.abs(this.angle) - DEAD) / Math.max(5, this.settings.range - DEAD);
    this.steer = Math.sign(this.angle) * Math.min(1, mag);
  }

  private feed(s: Sample) {
    this.lastSampleAt = performance.now();
    const mag = Math.hypot(s.x, s.y, s.z);
    this.gMag = this.gMag ? this.gMag + 0.02 * (mag - this.gMag) : mag;
    // Skip jolts (flicks, shakes): they aren't orientation.
    if (this.primed && Math.abs(mag / this.gMag - 1) > 0.25) return;
    const a = this.primed ? 0.18 : 1;
    this.primed = true;
    this.g.x += a * (s.x - this.g.x);
    this.g.y += a * (s.y - this.g.y);
    this.g.z += a * (s.z - this.g.z);
    if (this.calib) {
      this.calib.n++;
      this.calib.roll += Math.atan2(this.g.y, this.g.z) * DEG;
      this.calib.pitch += Math.atan2(-this.g.x, Math.hypot(this.g.y, this.g.z)) * DEG;
    }
  }

  /** Hold still for `ms`; the average pose becomes neutral. Resolves false without samples. */
  calibrate(ms = 1000): Promise<boolean> {
    if (this.labCalibrated) {
      return new Promise((done) =>
        setTimeout(() => {
          this.labOffset = this.labRoll;
          done(this.live);
        }, ms),
      );
    }
    return new Promise((done) => {
      this.calib = { until: performance.now() + ms, n: 0, roll: 0, pitch: 0, done };
    });
  }

  get calibrating() {
    return !!this.calib;
  }

  set(patch: Partial<TiltSettings>) {
    this.settings = { ...this.settings, ...patch };
    saveTilt(this.settings);
  }
}

const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
