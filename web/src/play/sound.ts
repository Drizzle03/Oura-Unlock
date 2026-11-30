/** Tiny WebAudio synth for the game: every sound is generated, no assets. */
import { store } from './common';

const KEY = 'oura-unlock.game.muted';
// Pentatonic (D major-ish) so rising combo notes always sound pleasant.
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export class Synth {
  muted = store.num(KEY) === 1;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private drone: { stop: () => void } | null = null;

  /** Must run inside a user gesture at least once (browser autoplay rules). */
  unlock() {
    try {
      if (!this.ctx) {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.ctx = new Ctx();
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.connect(this.ctx.destination);
        this.out = this.ctx.createGain();
        this.out.gain.value = this.muted ? 0 : 0.55;
        this.out.connect(comp);
        const len = this.ctx.sampleRate;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    store.set(KEY, m ? '1' : '0');
    if (this.ctx && this.out) this.out.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.05);
  }

  private ready() {
    return this.ctx && this.out && this.ctx.state === 'running' ? this.ctx : null;
  }

  private tone(freq: number, dur: number, { type = 'sine' as OscillatorType, gain = 0.2, attack = 0.005, glide = 0, at = 0 } = {}) {
    const ctx = this.ready();
    if (!ctx || !this.out) return;
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * glide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(dur: number, { freq = 800, q = 1, gain = 0.15, sweep = 1, type = 'bandpass' as BiquadFilterType } = {}) {
    const ctx = this.ready();
    if (!ctx || !this.out || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(freq * sweep, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.out);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  private note(step: number, base = 587.33) {
    const n = SCALE[Math.min(SCALE.length - 1, step)];
    return base * Math.pow(2, n / 12);
  }

  collect(combo: number) {
    const f = this.note(combo % SCALE.length);
    this.tone(f, 0.22, { type: 'triangle', gain: 0.12 });
    this.tone(f * 2, 0.12, { gain: 0.04, at: 0.01 });
  }
  pulse() {
    this.noise(0.4, { freq: 300, sweep: 6, q: 0.8, gain: 0.18 });
    this.tone(196, 0.35, { glide: 1.9, gain: 0.14 });
  }
  purify() {
    this.tone(880, 0.18, { type: 'triangle', gain: 0.07, glide: 1.5 });
  }
  bloom() {
    [0, 4, 7, 12].forEach((s, i) => this.tone(this.note(s, 392), 0.9, { type: 'sine', gain: 0.09, at: i * 0.06, attack: 0.01 }));
  }
  hit() {
    this.tone(110, 0.5, { type: 'sawtooth', glide: 0.4, gain: 0.16 });
    this.noise(0.3, { freq: 200, type: 'lowpass', gain: 0.25 });
  }
  still() {
    [0, 7, 12, 16].forEach((s, i) => this.tone(this.note(s, 220), 2.2, { type: 'sine', gain: 0.08, attack: 0.4, at: i * 0.08 }));
    this.noise(1.6, { freq: 3000, sweep: 0.2, q: 0.5, gain: 0.08 });
  }
  denied() {
    this.tone(220, 0.12, { type: 'square', gain: 0.03 });
  }
  tick(last = false) {
    this.tone(last ? 1174.66 : 587.33, last ? 0.4 : 0.15, { type: 'triangle', gain: 0.1 });
  }
  /** Rhythm game backing beat: kick (+ accent on the bar) and an off-beat hat. */
  beat(accent = false) {
    this.tone(accent ? 70 : 60, 0.22, { type: 'sine', glide: 0.5, gain: accent ? 0.32 : 0.24 });
    this.noise(0.05, { freq: 7000, type: 'highpass', gain: 0.05 });
    const ctx = this.ready();
    if (ctx) this.tone(this.note(accent ? 0 : 4, 293.66), 0.18, { type: 'triangle', gain: 0.035, at: 60 / 128 / 2 });
  }
  end(won: boolean) {
    const seq = won ? [0, 4, 7, 12, 16] : [7, 4, 2, 0];
    seq.forEach((s, i) => this.tone(this.note(s, 293.66), 0.7, { type: 'triangle', gain: 0.1, at: i * 0.12 }));
  }

  /** Soft low pad under the game. */
  startDrone() {
    const ctx = this.ready();
    if (!ctx || !this.out || this.drone) return;
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    g.gain.exponentialRampToValueAtTime(0.045, ctx.currentTime + 2);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 600;
    const oscs = [73.42, 110, 146.83].map((freq, i) => {
      const o = ctx.createOscillator();
      o.type = i === 1 ? 'triangle' : 'sine';
      o.frequency.value = freq;
      o.detune.value = (i - 1) * 6;
      o.connect(f);
      o.start();
      return o;
    });
    f.connect(g).connect(this.out);
    this.drone = {
      stop: () => {
        const t = ctx.currentTime;
        g.gain.setTargetAtTime(0.0001, t, 0.3);
        oscs.forEach((o) => o.stop(t + 1.5));
      },
    };
  }
  stopDrone() {
    this.drone?.stop();
    this.drone = null;
  }

  close() {
    this.stopDrone();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
