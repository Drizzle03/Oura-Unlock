/**
 * The bridge's HealthSnapshot: latest event of each kind, the ring device and
 * the current source. Drops duplicates (a ring-stream restart re-reads the last
 * minute of history) and tells the server what to broadcast.
 */
import type { HealthEvent, HealthKind, HealthSnapshot, RingDevice } from '../../../shared/protocol.ts';
import type { HealthSink } from '../types.ts';

const SEEN_MAX = 5000;

export const HEALTH_KINDS: readonly HealthKind[] = ['heart', 'hrv', 'skinTemp', 'motion', 'wear', 'spo2Raw', 'activity', 'steps', 'battery'];

export interface HealthListener {
  event(e: HealthEvent): void;
  snapshot(s: HealthSnapshot): void;
}

export class HealthStore implements HealthSink {
  private source: HealthSnapshot['source'] = null;
  private dev: RingDevice | null = null;
  private latest: Partial<Record<HealthKind, HealthEvent>> = {};
  private seen = new Set<string>();
  private listener: HealthListener;

  constructor(listener: HealthListener) {
    this.listener = listener;
  }

  snapshot(): HealthSnapshot {
    return { source: this.source, device: this.dev, latest: { ...this.latest } };
  }

  /** A new source took over: forget the old one's values. */
  reset(source: HealthSnapshot['source']): void {
    this.source = source;
    this.dev = null;
    this.latest = {};
    this.seen.clear();
    this.listener.snapshot(this.snapshot());
  }

  /** Source went away or came back without its values changing. */
  setSource(source: HealthSnapshot['source']): void {
    if (this.source === source) return;
    this.source = source;
    this.listener.snapshot(this.snapshot());
  }

  event(e: HealthEvent): void {
    if (!HEALTH_KINDS.includes(e.kind) || !Number.isFinite(e.t)) return;
    const key = `${e.kind}:${e.t}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > SEEN_MAX) this.seen.delete(this.seen.values().next().value!);
    const prev = this.latest[e.kind];
    if (!prev || e.t >= prev.t) this.latest = { ...this.latest, [e.kind]: e };
    this.listener.event(e);
  }

  device(d: RingDevice): void {
    this.dev = { model: String(d.model ?? ''), firmware: String(d.firmware ?? ''), serial: String(d.serial ?? '') };
    this.listener.snapshot(this.snapshot());
  }
}
