import type { GestureEvent, Sample } from '../types.ts';

/**
 * A gesture detector consumes the sample stream and occasionally reports a
 * gesture. The gesture set is still being decided, so detectors are plug-ins:
 * add a file, register it in ./index.ts.
 */
export interface Detector {
  readonly id: string;
  readonly label: string;
  update(s: Sample): GestureEvent | null;
  reset(): void;
}
