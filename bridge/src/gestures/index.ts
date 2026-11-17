import type { Detector } from './detector.ts';
import { FlickDetector } from './flick.ts';
import { ShakeDetector } from './shake.ts';
import { TiltHoldDetector } from './tilt.ts';

export function createDetectors(): Detector[] {
  return [new TiltHoldDetector(), new FlickDetector(), new ShakeDetector()];
}
