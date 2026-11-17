/** One accelerometer sample in raw ring counts. `t` is ms since epoch. */
export interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
}

export interface GestureEvent {
  gesture: string;
  t: number;
  detail?: Record<string, number | string>;
}

export type SourceKind = 'mock' | 'ring';
export type SourceState = 'idle' | 'connecting' | 'connected' | 'streaming' | 'error';

export interface SourceStatus {
  kind: SourceKind;
  state: SourceState;
  message?: string;
}

/** Anything that produces samples: the real ring or a stand-in. */
export interface SampleSource {
  readonly kind: SourceKind;
  start(onSample: (s: Sample) => void, onStatus: (s: SourceStatus) => void): void;
  stop(): void;
}
