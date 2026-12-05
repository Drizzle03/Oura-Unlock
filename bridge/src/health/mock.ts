/**
 * Plausible fake health ingredients for building and testing mini-apps without
 * a ring. Mimics the real timing: heartbeats happen every ~0.8 s but arrive in
 * batches every ~20 s, ~15 s late; skin temperature every ~40 s, motion every
 * ~30 s, occasional walking windows, HRV (every 60 s here instead of 5 min) and
 * battery every 3 min. The ring is "worn" from the start.
 */
import type { HealthSink } from '../types.ts';

const BATCH_MS = 20_000;
const DELAY_MS = 15_000;

export class MockHealth {
  private timers: NodeJS.Timeout[] = [];
  private beatT = 0;
  private phase = Math.random() * 100;
  private temp = 33.6;
  private battery = 76;

  start(sink: HealthSink): void {
    this.stop();
    const now = Date.now();
    sink.device({ model: 'Oura Ring 5 (가상)', firmware: 'mock', serial: 'MOCK-0000' });
    sink.event({ kind: 'wear', t: now - DELAY_MS, worn: true, text: '가상 링 착용' });
    sink.event({ kind: 'battery', t: now, percent: this.battery });
    // Backfill the last batch so a fresh client sees values right away.
    this.beatT = now - DELAY_MS - BATCH_MS;
    this.heart(sink);
    this.skinTemp(sink);
    this.motion(sink);
    this.hrv(sink);
    this.every(BATCH_MS, () => this.heart(sink));
    this.every(40_000, () => this.skinTemp(sink));
    this.every(30_000, () => this.motion(sink));
    this.every(60_000, () => this.hrv(sink));
    this.every(180_000, () => {
      this.battery = Math.max(5, this.battery - 1);
      sink.event({ kind: 'battery', t: Date.now(), percent: this.battery });
    });
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  private every(ms: number, fn: () => void): void {
    this.timers.push(setInterval(fn, ms));
  }

  /** Resting heart rate wandering between ~68 and ~80 bpm. */
  private bpmAt(t: number): number {
    const s = t / 1000 + this.phase;
    return 74 + 4 * Math.sin(s / 40) + 2 * Math.sin(s / 7) + (Math.random() - 0.5) * 2;
  }

  private heart(sink: HealthSink): void {
    const until = Date.now() - DELAY_MS;
    while (this.beatT < until) {
      const ibi = Math.round(60_000 / this.bpmAt(this.beatT));
      this.beatT += ibi;
      sink.event({ kind: 'heart', t: this.beatT, bpm: Math.round(60_000 / ibi), ibiMs: ibi });
    }
  }

  private skinTemp(sink: HealthSink): void {
    this.temp = Math.min(35, Math.max(33, this.temp + (Math.random() - 0.45) * 0.15));
    sink.event({ kind: 'skinTemp', t: Date.now() - 40_000, celsius: Math.round(this.temp * 100) / 100 });
  }

  private motion(sink: HealthSink): void {
    const t = Date.now() - 20_000;
    const r = Math.random();
    const intensity = r < 0.55 ? 'still' : r < 0.9 ? 'low' : 'high';
    const seconds = intensity === 'still' ? 0 : Math.round(3 + Math.random() * 25);
    sink.event({ kind: 'motion', t, intensity, seconds, orientation: Math.floor(Math.random() * 8) });
    sink.event({ kind: 'activity', t, met: intensity === 'still' ? 1 : intensity === 'low' ? 1.8 : 3.5 });
    // Walking now and then: a gait window, like real_step_event.
    if (intensity !== 'still' && Math.random() < 0.6) sink.event({ kind: 'steps', t: t - 10_000 });
  }

  private hrv(sink: HealthSink): void {
    sink.event({ kind: 'hrv', t: Date.now() - 30_000, rmssdMs: Math.round(35 + Math.random() * 25), bpm: Math.round(this.bpmAt(Date.now())) });
  }
}
