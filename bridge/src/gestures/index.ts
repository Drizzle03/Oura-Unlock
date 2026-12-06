import type { Detector } from './detector.ts';
import type { Vec } from '../../../shared/tilt.ts';
import { DEFAULT_GESTURES, type GestureConfig } from './config.ts';
import { FlickDetector } from './flick.ts';
import { ShakeDetector } from './shake.ts';
import { SwipeDetector } from './swipe.ts';
import { TiltHoldDetector } from './tilt.ts';

const negate = (v: Vec): Vec => ({ x: -v.x, y: -v.y, z: -v.z });

export function createDetectors(cfg: GestureConfig = DEFAULT_GESTURES): Detector[] {
  return [
    new TiltHoldDetector({ ...cfg.tilt }),
    new FlickDetector({ fireG: cfg.flickG }),
    new ShakeDetector({ swingG: cfg.shakeG }),
    // Left/right come from the tilt calibration when there is one (invert flips it like the tilt).
    new SwipeDetector({ ...cfg.swipe, rightAxis: cfg.tilt.ref ? (cfg.tilt.invert ? negate(cfg.tilt.ref.side) : cfg.tilt.ref.side) : undefined }),
  ];
}
