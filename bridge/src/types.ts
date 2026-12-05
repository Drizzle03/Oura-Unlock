import type { HealthEvent, RingDevice } from '../../shared/protocol.ts';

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
  /** Korean, user-facing (e.g. "링을 찾는 중… (재시도 2/10)"). */
  message?: string;
  /** Korean guidance for the last failure (what the user can do about it). */
  hint?: string;
  /** Automatic reconnect attempt in progress (1-based) and the cap. */
  attempt?: number;
  maxAttempts?: number;
}

/** Where a source delivers health ingredients (see HealthEvent in shared/protocol.ts). */
export interface HealthSink {
  event(e: HealthEvent): void;
  device(d: RingDevice): void;
}

/** Anything that produces samples (and health ingredients): the real ring or a stand-in. */
export interface SampleSource {
  readonly kind: SourceKind;
  start(onSample: (s: Sample) => void, onStatus: (s: SourceStatus) => void, health: HealthSink): void;
  stop(): void;
}
