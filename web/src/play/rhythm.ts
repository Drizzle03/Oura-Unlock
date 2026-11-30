/**
 * "Neon Pulse" rhythm game engine (Figma 09): three lanes, notes fall to a hit
 * line, ring gestures (tilt left / flick / tilt right) or keys hit them.
 * Drawing is canvas; scores and judgements go to React through callbacks.
 */
import type { Synth } from './sound';

export type Judge = 'perfect' | 'great' | 'good' | 'miss';
export type InputSource = 'ring' | 'keys' | 'touch';

export interface Note {
  t: number;
  lane: 0 | 1 | 2;
  /** Seconds of tail drawn above the head (a hold isn't required to score). */
  len: number;
  judged?: Judge;
}

export interface RhythmResult {
  score: number;
  accuracy: number;
  maxCombo: number;
  counts: Record<Judge, number>;
  total: number;
}

export const SONG = { title: 'Neon Pulse', level: 'NORMAL', bpm: 128 } as const;
const BEAT = 60 / SONG.bpm;
/** Count-in before the first note can arrive. */
const LEAD_BEATS = 8;
const SONG_BEATS = 120;
export const SONG_SECONDS = (LEAD_BEATS + SONG_BEATS + 4) * BEAT;

/** Seconds a note takes from the top of the field to the hit line. */
const APPROACH = 1.7;

/** Judgement windows (seconds); ring input is detected late and less precisely, so it gets wider windows. */
const WINDOWS: Record<InputSource, Record<Exclude<Judge, 'miss'>, number>> = {
  keys: { perfect: 0.08, great: 0.15, good: 0.24 },
  touch: { perfect: 0.09, great: 0.16, good: 0.26 },
  ring: { perfect: 0.14, great: 0.24, good: 0.36 },
};
const POINTS: Record<Judge, number> = { perfect: 1000, great: 700, good: 400, miss: 0 };
const WEIGHT: Record<Judge, number> = { perfect: 1, great: 0.75, good: 0.45, miss: 0 };

/** Deterministic chart: a note every two beats, pairs and tails as the song builds. */
export function makeChart(seed = 7): Note[] {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const notes: Note[] = [];
  let lane: 0 | 1 | 2 = 1;
  for (let b = 0; b < SONG_BEATS; b += 2) {
    const t = (LEAD_BEATS + b) * BEAT;
    const step = rnd() < 0.5 ? 1 : 2;
    lane = ((lane + step) % 3) as 0 | 1 | 2;
    const tail = b > 24 && b % 16 === 8 ? BEAT * 2 : 0;
    notes.push({ t, lane, len: tail });
    // Later phrases add a quick follow-up note one beat later in another lane.
    if (b > 40 && b % 8 === 4 && rnd() < 0.7) notes.push({ t: t + BEAT, lane: ((lane + 1 + Math.floor(rnd() * 2)) % 3) as 0 | 1 | 2, len: 0 });
  }
  return notes.sort((a, b) => a.t - b.t);
}

const LANE_COLORS = ['#5fd4ae', '#94bbb6', '#d7f5ea'];

/** The PC play layout (Figma PC 06) applies to wide landscape viewports. */
export const isWide = (w: number, h: number) => w >= 1024 && w > h;
/** Hit line height as a fraction of the field (mobile 646/874, PC 719/900). */
export const hitLine = (wide: boolean) => (wide ? 719 / 900 : 646 / 874);

interface Callbacks {
  onJudge: (j: Judge, lane: number, combo: number, score: number, accuracy: number) => void;
  onEnd: (r: RhythmResult) => void;
  onProgress: (p: number) => void;
  synth: Synth;
}

export class RhythmEngine {
  private ctx: CanvasRenderingContext2D;
  private notes: Note[] = makeChart();
  private raf = 0;
  /** Song time = (now - start) / 1000, frozen while paused. */
  private start = 0;
  private pausedAt: number | null = null;
  private running = false;
  private lastBeat = -1;
  private flash = [0, 0, 0];
  private combo = 0;
  private maxCombo = 0;
  private score = 0;
  private counts: Record<Judge, number> = { perfect: 0, great: 0, good: 0, miss: 0 };
  private lastProgress = -1;
  /** Seconds to subtract from ring gesture arrival (detector latency). */
  ringLag = 0.18;

  constructor(
    private canvas: HTMLCanvasElement,
    private cb: Callbacks,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
    this.draw(0);
  }

  get playing() {
    return this.running && this.pausedAt === null;
  }

  private now() {
    return ((this.pausedAt ?? performance.now()) - this.start) / 1000;
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const { clientWidth: w, clientHeight: h } = this.canvas;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!this.running) this.draw(this.now());
  }

  begin() {
    this.notes = makeChart();
    this.combo = this.maxCombo = this.score = 0;
    this.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    this.lastBeat = -1;
    this.lastProgress = -1;
    this.start = performance.now();
    this.pausedAt = null;
    this.running = true;
    cancelAnimationFrame(this.raf);
    this.loop();
  }

  pause() {
    if (!this.running || this.pausedAt !== null) return;
    this.pausedAt = performance.now();
    cancelAnimationFrame(this.raf);
  }

  resume() {
    if (this.pausedAt === null) return;
    this.start += performance.now() - this.pausedAt;
    this.pausedAt = null;
    this.loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /**
   * Lane geometry in CSS px, matching the 402px Figma frame (lanes x 81..321),
   * or the PC frame (1440×900: 187px lanes, hit line at 719) on wide landscape screens.
   */
  layout() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (isWide(w, h)) {
      const k = h / 900;
      const laneW = 187 * k;
      const s = laneW / 80;
      return { w, h, s, laneW, left: w / 2 - laneW * 1.5, hitY: h * (719 / 900), top: 124 * k, nw: 142 * k, nh: 27 * k, r: 6 * k, glowY: 26 * k, glowH: 54 * k, blur: 13.5 * k, shadow: 40 * k };
    }
    const s = Math.min(w / 402, 1.6);
    const laneW = 80 * s;
    const left = w / 2 - laneW * 1.5;
    const hitY = h * (646 / 874);
    const top = Math.min(h * 0.14, 124);
    return { w, h, s, laneW, left, hitY, top, nw: 61 * s, nh: 26 * s, r: 6 * s, glowY: 25 * s, glowH: 52 * s, blur: 13 * s, shadow: 30 * s };
  }

  /** Lane x center as a fraction of the width (for React overlays). */
  laneCenter(lane: number) {
    const { w, laneW, left } = this.layout();
    return (left + laneW * (lane + 0.5)) / w;
  }

  hit(lane: 0 | 1 | 2, source: InputSource): Judge | null {
    if (!this.playing) return null;
    this.flash[lane] = performance.now();
    const t = this.now() - (source === 'ring' ? this.ringLag : 0);
    const win = WINDOWS[source];
    let best: Note | null = null;
    for (const n of this.notes) {
      if (n.judged || n.lane !== lane) continue;
      if (n.t - t > win.good) break;
      if (Math.abs(n.t - t) <= win.good && (!best || Math.abs(n.t - t) < Math.abs(best.t - t))) best = n;
    }
    if (!best) return null;
    const d = Math.abs(best.t - t);
    const j: Judge = d <= win.perfect ? 'perfect' : d <= win.great ? 'great' : 'good';
    this.judge(best, j);
    this.cb.synth.collect(Math.min(10, Math.floor(this.combo / 4)));
    return j;
  }

  private judge(n: Note, j: Judge) {
    n.judged = j;
    this.counts[j]++;
    if (j === 'miss') this.combo = 0;
    else {
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      this.score += POINTS[j] + Math.min(50, this.combo) * 10;
    }
    this.cb.onJudge(j, n.lane, this.combo, this.score, this.accuracy());
  }

  accuracy() {
    const judged = this.counts.perfect + this.counts.great + this.counts.good + this.counts.miss;
    if (!judged) return 100;
    const sum = (Object.keys(this.counts) as Judge[]).reduce((a, k) => a + this.counts[k] * WEIGHT[k], 0);
    return (sum / judged) * 100;
  }

  private loop = () => {
    const t = this.now();
    // Metronome: kick on every beat, hats in between, accent each bar.
    const beat = Math.floor(t / BEAT);
    if (beat !== this.lastBeat && t >= 0) {
      this.lastBeat = beat;
      if (beat < LEAD_BEATS) this.cb.synth.tick(beat === LEAD_BEATS - 1);
      else if (beat < LEAD_BEATS + SONG_BEATS) this.cb.synth.beat(beat % 4 === 0);
    }
    for (const n of this.notes) {
      if (n.judged) continue;
      if (n.t > t) break;
      if (t - n.t > WINDOWS.ring.good + this.ringLag) this.judge(n, 'miss');
    }
    const p = Math.min(1, t / SONG_SECONDS);
    if (Math.abs(p - this.lastProgress) > 0.004) {
      this.lastProgress = p;
      this.cb.onProgress(p);
    }
    this.draw(t);
    if (t >= SONG_SECONDS) {
      this.running = false;
      const total = this.notes.length;
      this.cb.onEnd({ score: this.score, accuracy: this.accuracy(), maxCombo: this.maxCombo, counts: { ...this.counts }, total });
      return;
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  private draw(t: number) {
    const c = this.ctx;
    const { w, h, s, laneW, left, hitY, top, nw, nh, r, glowY, glowH, blur, shadow } = this.layout();
    const bg = c.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#080f12');
    bg.addColorStop(1, '#0d2b26');
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);

    const now = performance.now();
    for (let i = 0; i < 3; i++) {
      const x = left + laneW * i;
      const lit = Math.max(0, 1 - (now - this.flash[i]) / 220);
      c.fillStyle = `rgba(255,255,255,${0.03 + lit * 0.05})`;
      c.fillRect(x + 1, 0, laneW - 2, h);
    }
    c.fillStyle = 'rgba(255,255,255,0.08)';
    for (let i = 0; i <= 3; i++) c.fillRect(Math.round(left + laneW * i), 0, 1, h);

    // Hit glow + line.
    c.save();
    c.filter = `blur(${blur}px)`;
    c.fillStyle = 'rgba(95,212,174,0.35)';
    c.fillRect(left, hitY - glowY, laneW * 3, glowH);
    c.restore();
    c.fillStyle = '#9ff0d4';
    c.fillRect(left, hitY - 1, laneW * 3, 2);

    const speed = (hitY - top) / APPROACH;
    for (const n of this.notes) {
      const dy = (n.t - t) * speed;
      if (dy > hitY + 40) break;
      if (n.judged && n.judged !== 'miss') continue;
      const y = hitY - dy;
      if (y - n.len * speed > h + 40) continue;
      const x = left + laneW * n.lane + (laneW - nw) / 2;
      // Notes fade out once they pass the line (missed or about to be).
      const alpha = n.judged === 'miss' ? 0.2 : Math.max(0, Math.min(1, 1 - (y - hitY) / (60 * s)));
      if (alpha <= 0) continue;
      if (n.len) {
        c.fillStyle = `rgba(148,187,182,${0.55 * alpha})`;
        roundRect(c, x, y - n.len * speed - nh / 2, nw, n.len * speed + nh / 2, r);
        c.fill();
      }
      c.save();
      c.globalAlpha = alpha;
      c.shadowColor = 'rgba(94,212,173,0.5)';
      c.shadowBlur = n.judged ? 0 : shadow;
      c.fillStyle = LANE_COLORS[n.lane];
      roundRect(c, x, y - nh / 2, nw, nh, r);
      c.fill();
      c.restore();
    }
  }
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}
