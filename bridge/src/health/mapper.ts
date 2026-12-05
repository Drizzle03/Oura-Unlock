/**
 * Turns ring history events (ring-stream `{"type":"history",…}` lines) into
 * HealthEvents per shared/protocol.ts: picks the useful fields, maps ring time
 * to wall clock, and filters implausible heartbeats.
 *
 * Heartbeats need neighbours to filter and the ring sends two overlapping
 * series (ibi_and_amplitude and the cleaner green_ibi_quality), so heart lines
 * are buffered until a batch goes quiet (HEART_FLUSH_MS) and filtered together.
 */
import type { HealthEvent } from '../../../shared/protocol.ts';

export interface HistoryLine {
  name: string;
  /** Ring timestamp, deciseconds since ring boot. */
  ts: number;
  /** Estimated unix seconds of `ts` (null until ring-stream has a clock). */
  unix: number | null;
  decoded: Record<string, unknown>;
}

const HEART_FLUSH_MS = 400;
/** Heart events without a clock estimate are assumed this old. */
const UNKNOWN_AGE_MS = 20_000;
const IBI_MIN = 300; // 200 bpm
const IBI_MAX = 1500; // 40 bpm
const OUTLIER = 0.3;
const HRV_STEP_MS = 5 * 60_000;

interface Beat {
  t: number;
  ibi: number;
  green: boolean;
}

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isFinite(n)) : []);
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** "worn" from the ring's state text, when it says so; null when it doesn't. */
export function wornFromText(text: string): boolean | null {
  const s = text.toLowerCase();
  if (/off|remov|not.?worn|no.?finger|charg/.test(s)) return false;
  if (/\bon\b|worn|finger|wear/.test(s)) return true;
  return null;
}

/** Drops implausible beats: out of 40–200 bpm, or > 30% off the median of the nearest 5. */
export function filterBeats(beats: Beat[]): Beat[] {
  const plausible = beats.filter((b) => b.ibi >= IBI_MIN && b.ibi <= IBI_MAX).sort((a, b) => a.t - b.t);
  return plausible.filter((b, i) => {
    const lo = Math.max(0, Math.min(i - 2, plausible.length - 5));
    const around = plausible.slice(lo, lo + 5).map((x) => x.ibi);
    if (around.length < 3) return true;
    const m = median(around);
    return Math.abs(b.ibi - m) <= OUTLIER * m;
  });
}

export class HealthMapper {
  private emit: (e: HealthEvent) => void;
  private beats: Beat[] = [];
  /** Time ranges covered by green_ibi_quality in the pending batch. */
  private greenSpans: [number, number][] = [];
  private flushTimer: NodeJS.Timeout | undefined;

  constructor(emit: (e: HealthEvent) => void) {
    this.emit = emit;
  }

  /** Wall-clock ms of a history line. */
  private time(l: HistoryLine, fallbackAgeMs = UNKNOWN_AGE_MS): number {
    return typeof l.unix === 'number' && Number.isFinite(l.unix) ? Math.round(l.unix * 1000) : Date.now() - fallbackAgeMs;
  }

  history(l: HistoryLine): void {
    const d = l.decoded ?? {};
    const t = this.time(l);
    switch (l.name) {
      case 'ibi_and_amplitude_event':
      case 'green_ibi_quality_event':
        this.heart(l.name === 'green_ibi_quality_event', t, d);
        return;
      case 'hrv_event': {
        const hr = nums(d.hr_bpm);
        const rmssd = nums(d.rmssd_ms);
        rmssd.forEach((r, i) => {
          if (r > 0 && hr[i] > 0) this.emit({ kind: 'hrv', t: t + i * HRV_STEP_MS, rmssdMs: r, bpm: hr[i] });
        });
        return;
      }
      case 'temp_event':
      case 'temp_period':
      case 'sleep_temp_event': {
        const c = nums(d.temps_c)[0];
        if (c !== undefined && c >= 20 && c <= 42) this.emit({ kind: 'skinTemp', t, celsius: round(c, 2) });
        return;
      }
      case 'motion_event': {
        const high = Number(d.high_intensity ?? 0);
        const low = Number(d.low_intensity ?? 0);
        const seconds = Number(d.motion_seconds ?? 0);
        const intensity = high > 0 ? 'high' : low > 0 || seconds > 0 ? 'low' : 'still';
        this.emit({ kind: 'motion', t, intensity, seconds, orientation: Number(d.orientation ?? 0) });
        return;
      }
      case 'wear_event':
      case 'state_change': {
        const text = String(d.text ?? '');
        const worn = wornFromText(text);
        if (worn !== null) this.emit({ kind: 'wear', t, worn, text });
        return;
      }
      case 'spo2_r_pi_event': {
        const r = nums(d.r).filter((x) => x > 0);
        const pi = nums(d.perfusion_index).filter((x) => x > 0);
        if (r.length && pi.length) this.emit({ kind: 'spo2Raw', t, r: round(median(r), 3), perfusion: round(median(pi), 4) });
        return;
      }
      case 'activity_information': {
        const met = nums(d.met);
        if (met.length) this.emit({ kind: 'activity', t, met: round(met.reduce((a, b) => a + b, 0) / met.length, 2) });
        return;
      }
      case 'real_step_event_feature_1':
        this.emit({ kind: 'steps', t });
        return;
    }
  }

  battery(percent: number): void {
    if (Number.isFinite(percent) && percent >= 0 && percent <= 100) this.emit({ kind: 'battery', t: Date.now(), percent });
  }

  /** Emit any buffered heartbeats now (e.g. on stop). */
  flush(): void {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    const spans = this.greenSpans;
    // Where the green series covers a time range, its good beats replace the amplitude series.
    const beats = this.beats.filter((b) => b.green || !spans.some(([a, z]) => b.t >= a && b.t <= z));
    this.beats = [];
    this.greenSpans = [];
    for (const b of filterBeats(beats)) {
      this.emit({ kind: 'heart', t: Math.round(b.t), bpm: Math.round(60_000 / b.ibi), ibiMs: b.ibi });
    }
  }

  stop(): void {
    this.flush();
  }

  private heart(green: boolean, t0: number, d: Record<string, unknown>): void {
    const ibi = nums(d.ibi_ms);
    const quality = nums(d.quality);
    const amplitude = nums(d.amplitude);
    let t = t0;
    ibi.forEach((ms, i) => {
      // Spread beats over the event by cumulative IBI (bad beats still take time).
      t += ms > 0 && ms < 3000 ? ms : 0;
      const keep = green ? quality[i] === 1 : amplitude[i] !== 0;
      if (keep) this.beats.push({ t, ibi: ms, green });
    });
    if (green && ibi.length) this.greenSpans.push([t0, t]);
    clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => this.flush(), HEART_FLUSH_MS);
  }
}
