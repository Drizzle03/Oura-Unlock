import { MockHealth } from '../health/mock.ts';
import type { HealthSink, Sample, SampleSource, SourceStatus } from '../types.ts';

/**
 * Stand-in for the ring until it is paired. Emits a resting wrist with sensor
 * noise at the ring's ~50 Hz, and can play scripted motions on demand. Also
 * emits plausible fake health ingredients (see ../health/mock.ts).
 *
 * G is raw counts per 1 g, measured on a real Ring 5 (|a| ≈ 1000–1070 at rest).
 */
export const G = 1024;
const HZ = 50;

type Motion = (k: number) => { roll: number; pitch: number; jolt: [number, number, number] };

/** Each motion is a function of progress k in [0, 1] over its duration. */
const MOTIONS: Record<string, { ms: number; f: Motion }> = {
  tilt_left: { ms: 1200, f: (k) => ({ roll: -50 * envelope(k), pitch: 0, jolt: [0, 0, 0] }) },
  tilt_right: { ms: 1200, f: (k) => ({ roll: 50 * envelope(k), pitch: 0, jolt: [0, 0, 0] }) },
  flick: {
    ms: 250,
    f: (k) => ({ roll: 0, pitch: 0, jolt: [0, 2.5 * G * Math.sin(Math.PI * k) * Math.exp(-6 * k), 0] }),
  },
  shake: {
    ms: 1000,
    f: (k) => ({ roll: 0, pitch: 0, jolt: [1.2 * G * Math.sin(2 * Math.PI * 4 * k), 0, 0] }),
  },
  // Sideways sweep: push (+y for left), then brake. Matches the swipe detector's default direction.
  swipe_left: { ms: 450, f: (k) => ({ roll: 0, pitch: 0, jolt: [0, 0.9 * G * Math.sin(2 * Math.PI * k), 0] }) },
  swipe_right: { ms: 450, f: (k) => ({ roll: 0, pitch: 0, jolt: [0, -0.9 * G * Math.sin(2 * Math.PI * k), 0] }) },
};

/** Ramp up, hold, ramp down. */
function envelope(k: number): number {
  if (k < 0.2) return k / 0.2;
  if (k > 0.8) return (1 - k) / 0.2;
  return 1;
}

const noise = () => (Math.random() - 0.5) * 0.02 * G;

export const MOCK_MOTIONS = Object.keys(MOTIONS);

export class MockSource implements SampleSource {
  readonly kind = 'mock' as const;
  private timer: NodeJS.Timeout | undefined;
  private active: { name: string; startedAt: number } | undefined;
  private health = new MockHealth();

  start(onSample: (s: Sample) => void, onStatus: (s: SourceStatus) => void, health: HealthSink): void {
    onStatus({ kind: 'mock', state: 'streaming' });
    this.timer = setInterval(() => onSample(this.next()), 1000 / HZ);
    this.health.start(health);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.health.stop();
  }

  play(name: string): boolean {
    if (!MOTIONS[name]) return false;
    this.active = { name, startedAt: Date.now() };
    return true;
  }

  private next(): Sample {
    const t = Date.now();
    let roll = 0;
    let pitch = 0;
    let jolt: [number, number, number] = [0, 0, 0];
    if (this.active) {
      const m = MOTIONS[this.active.name];
      const k = (t - this.active.startedAt) / m.ms;
      if (k >= 1) this.active = undefined;
      else ({ roll, pitch, jolt } = m.f(k));
    }
    const r = (roll * Math.PI) / 180;
    const p = (pitch * Math.PI) / 180;
    // Gravity seen by a sensor lying flat (z up), rotated by roll then pitch.
    return {
      t,
      x: Math.round(G * Math.sin(p) + jolt[0] + noise()),
      y: Math.round(G * Math.sin(r) * Math.cos(p) + jolt[1] + noise()),
      z: Math.round(G * Math.cos(r) * Math.cos(p) + jolt[2] + noise()),
    };
  }
}
