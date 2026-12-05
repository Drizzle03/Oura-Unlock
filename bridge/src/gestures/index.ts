import type { Detector } from './detector.ts';
import { DEFAULT_GESTURES, type GestureConfig } from './config.ts';
import { FlickDetector } from './flick.ts';
import { ShakeDetector } from './shake.ts';
import { SwipeDetector } from './swipe.ts';
import { TiltHoldDetector } from './tilt.ts';

export function createDetectors(cfg: GestureConfig = DEFAULT_GESTURES): Detector[] {
  return [
    new TiltHoldDetector({ ...cfg.tilt }),
    new FlickDetector({ fireG: cfg.flickG }),
    new ShakeDetector({ swingG: cfg.shakeG }),
    new SwipeDetector({ ...cfg.swipe }),
  ];
}
