/**
 * 루멘 타이드 (Lumen Tide) — a short arcade round built for a ring controller.
 *
 * You are a ring of light drifting down a river of light through the night.
 *  - Tilt (analog, from raw samples) steers. Staying inside the river builds
 *    the 흐름 multiplier; light motes along it score and chain into combos.
 *  - Flick fires a 펄스: an expanding ring wave that purifies shadow thorns and
 *    makes closed buds bloom.
 *  - Shake calls 고요 (stillness): time slows and every thorn on screen
 *    dissolves. Long cooldown.
 * A round lasts until dawn (ROUND seconds) or until the three lights go out.
 *
 * Plain Canvas 2D; glows are pre-rendered radial sprites drawn additively.
 */
import type { Synth } from './sound';
import { store } from './common';

export type Phase = 'title' | 'ready' | 'play' | 'over';

export interface RoundResult {
  score: number;
  best: number;
  newBest: boolean;
  dawn: boolean;
  motes: number;
  purified: number;
  blooms: number;
  maxFlow: number;
  maxCombo: number;
}

export interface SteerInput {
  /** -1..1 */
  steer: number;
}

export const ROUND = 70; // seconds to dawn
const LIVES = 3;
const PULSE_CD = 0.5;
const STILL_CD = 18;
const STILL_TIME = 4.5;
const BEST_KEY = 'oura-unlock.game.best';
const FONT = "'Pretendard Variable', Pretendard, -apple-system, system-ui, sans-serif";

const TEAL = '148,187,182';
const SAGE = '86,123,115';
const GOLD = '244,231,193';
const EMBER = '214,112,96';

interface Mote { x: number; s: number; alive: boolean; pull: boolean; ph: number }
interface Thorn { x: number; s: number; r: number; rot: number; spin: number; drift: number; ph: number; alive: boolean; dying: number }
interface Bud { x: number; s: number; r: number; open: number; ph: number }
interface Pulse { x: number; s: number; r: number; max: number; t: number; dur: number; big: boolean }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; drag: number }
interface Popup { x: number; y: number; text: string; color: string; life: number; size: number; tag?: string }
interface Star { x: number; y: number; z: number; ph: number }

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const easeOut = (k: number) => 1 - Math.pow(1 - k, 3);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class LumenTide {
  phase: Phase = 'title';
  /** Measured frames per second (updated every 0.5 s). */
  fps = 0;
  stats = { pulses: 0, stills: 0, hits: 0 };

  private ctx: CanvasRenderingContext2D;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private fpsN = 0;
  private fpsT = 0;
  private sprites = new Map<string, HTMLCanvasElement>();

  // World
  private time = 0; // seconds since round start (game time)
  private clock = 0; // real seconds, always running
  private scroll = 0;
  private speed = 0;
  private ts = 1; // time scale
  private hitStop = 0;
  private readyT = 0;
  private lastCount = 0;
  private overAt = 0;

  // Player
  px = 0;
  private pvx = 0;
  private bank = 0;
  private pr = 14;
  private inv = 0;
  private trail: { x: number; s: number }[] = [];

  // Round state
  private lives = LIVES;
  private score = 0;
  private shown = 0;
  private flowT = 0;
  private outT = 0;
  mult = 1;
  private combo = 0;
  private comboT = 0;
  private pulseCd = 0;
  stillCd = 0;
  private stillT = 0;
  private result: RoundResult | null = null;
  private counts = { motes: 0, purified: 0, blooms: 0, maxFlow: 1, maxCombo: 0 };

  private motes: Mote[] = [];
  private thorns: Thorn[] = [];
  private buds: Bud[] = [];
  private pulses: Pulse[] = [];
  private parts: Particle[] = [];
  private pops: Popup[] = [];
  private stars: Star[] = [];
  private spawn = { mote: 0, thorn: 1.5, bud: 3, moteLane: 0 };
  private shakeT = 0;
  private flash = 0;
  private flowBroken = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private opts: { synth: Synth; input: () => SteerInput; onPhase: (p: Phase, r?: RoundResult) => void },
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.resize();
    for (let i = 0; i < 140; i++) this.stars.push({ x: Math.random(), y: Math.random(), z: rand(0.15, 1), ph: rand(0, 6.28) });
    this.px = this.W / 2;
  }

  get best() {
    return store.num(BEST_KEY);
  }

  start() {
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(1 / 30, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      this.fpsN++;
      this.fpsT += dt;
      if (this.fpsT >= 0.5) {
        this.fps = Math.round(this.fpsN / this.fpsT);
        this.fpsN = 0;
        this.fpsT = 0;
      }
      this.step(dt);
      this.draw();
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.opts.synth.stopDrone();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.max(1, Math.round(rect.width));
    const H = Math.max(1, Math.round(rect.height));
    if (W === this.W && H === this.H && dpr === this.dpr) return;
    if (this.W) this.px = (this.px / this.W) * W;
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.pr = clamp(Math.min(W, H) * 0.026, 10, 22);
  }

  // ── Commands ──────────────────────────────────────────────────────────────

  /** Main action. Starts / restarts the round outside of play. */
  flick() {
    const { synth } = this.opts;
    synth.unlock();
    if (this.phase === 'title') return this.begin();
    if (this.phase === 'over') {
      if (this.clock - this.overAt > 1.1) this.begin();
      return;
    }
    if (this.phase !== 'play') return;
    if (this.pulseCd > 0) return synth.denied();
    this.pulseCd = PULSE_CD;
    this.stats.pulses++;
    const max = Math.min(this.W, this.H) * 0.3 + this.pr * 4;
    this.pulses.push({ x: this.px, s: this.playerS(), r: this.pr, max, t: 0, dur: 0.5, big: false });
    this.burst(this.px, this.py, 14, TEAL, 260, 3);
    synth.pulse();
  }

  /** Special: stillness. */
  shake() {
    const { synth } = this.opts;
    synth.unlock();
    if (this.phase !== 'play') return;
    if (this.stillCd > 0) {
      this.pop(this.W / 2, this.H * 0.62, `고요 준비 중 · ${Math.ceil(this.stillCd)}초`, `rgba(${TEAL},0.8)`, 15);
      return synth.denied();
    }
    this.stillCd = STILL_CD;
    this.stillT = STILL_TIME;
    this.stats.stills++;
    const max = Math.hypot(this.W, this.H);
    this.pulses.push({ x: this.px, s: this.playerS(), r: this.pr, max, t: 0, dur: 1.1, big: true });
    this.pop(this.W / 2, this.H * 0.42, '고요', `rgba(${GOLD},1)`, 44);
    synth.still();
  }

  private begin() {
    this.phase = 'ready';
    this.readyT = 3;
    this.lastCount = 4;
    this.time = 0;
    this.lives = LIVES;
    this.score = 0;
    this.shown = 0;
    this.flowT = 0;
    this.outT = 0;
    this.mult = 1;
    this.combo = 0;
    this.pulseCd = 0;
    this.stillCd = 0;
    this.stillT = 0;
    this.inv = 0;
    this.thorns = [];
    this.buds = [];
    this.pulses = [];
    this.pops = [];
    this.result = null;
    this.counts = { motes: 0, purified: 0, blooms: 0, maxFlow: 1, maxCombo: 0 };
    this.spawn = { mote: 0, thorn: 1.2, bud: 2.5, moteLane: 0 };
    this.opts.synth.startDrone();
    this.opts.onPhase('ready');
  }

  private end(dawn: boolean) {
    this.phase = 'over';
    this.overAt = this.clock;
    const best = this.best;
    const score = Math.round(this.score);
    const newBest = score > best;
    if (newBest) store.set(BEST_KEY, String(score));
    this.result = { score, best: Math.max(best, score), newBest, dawn, ...this.counts };
    this.opts.synth.stopDrone();
    this.opts.synth.end(dawn);
    // Clear the field so nothing hovers over the results card.
    for (const th of this.thorns) th.alive = false;
    this.buds = [];
    if (dawn) {
      for (let i = 0; i < 80; i++) this.burst(rand(0, this.W), rand(0, this.H), 1, GOLD, 80, 3);
    }
    this.opts.onPhase('over', this.result);
  }

  // ── World geometry ────────────────────────────────────────────────────────

  private get progress() {
    return this.phase === 'play' ? clamp(this.time / ROUND, 0, 1) : this.phase === 'over' && this.result?.dawn ? 1 : 0;
  }
  private pyK = 0.88;
  private get py() {
    return this.H * this.pyK;
  }
  private playerS() {
    return this.scroll + (this.H - this.py);
  }
  private yOf(s: number) {
    return this.H - (s - this.scroll);
  }
  /** River centre at world position s. */
  private center(s: number) {
    const { W, H } = this;
    const amp = W * (0.1 + 0.1 * this.progress) + 0.02 * W;
    const f1 = (Math.PI * 2) / (H * 2.6);
    const f2 = (Math.PI * 2) / (H * 1.5);
    return W / 2 + amp * (0.62 * Math.sin(s * f1) + 0.38 * Math.sin(s * f2 + 1.3));
  }
  private halfWidth() {
    return Math.max(this.pr * 2.8, Math.min(this.W * (0.14 - 0.05 * this.progress), this.H * 0.32));
  }

  // ── Simulation ────────────────────────────────────────────────────────────

  private step(dtReal: number) {
    this.clock += dtReal;
    this.resize();
    const { W, H } = this;

    // Slow motion: stillness and the brief hit-stop.
    this.hitStop = Math.max(0, this.hitStop - dtReal);
    const targetTs = this.hitStop > 0 ? 0.2 : this.stillT > 0 ? 0.4 : 1;
    this.ts = lerp(this.ts, targetTs, 1 - Math.exp(-dtReal * 8));
    const dt = dtReal * this.ts;

    // Player steering: velocity follows the analog input, real-time so it stays responsive.
    const steer = clamp(this.opts.input().steer, -1, 1);
    const maxV = Math.max(W * 0.62, H * 0.3);
    this.pvx = lerp(this.pvx, steer * maxV, 1 - Math.exp(-dtReal * 9));
    this.px += this.pvx * dtReal;
    if (this.px < this.pr * 1.5) (this.px = this.pr * 1.5), (this.pvx = 0);
    if (this.px > W - this.pr * 1.5) (this.px = W - this.pr * 1.5), (this.pvx = 0);
    this.bank = lerp(this.bank, clamp(this.pvx / maxV, -1, 1), 1 - Math.exp(-dtReal * 10));

    // The ring sits lower on the title / results screens, clear of the cards.
    this.pyK = lerp(this.pyK, this.phase === 'title' || this.phase === 'over' ? 0.9 : 0.76, 1 - Math.exp(-dtReal * 3));

    // Scroll
    const p = this.progress;
    const base = this.phase === 'play' ? lerp(0.32, 0.78, p * p * 0.6 + p * 0.4) : 0.22;
    this.speed = H * base;
    const ds = this.speed * dt;
    this.scroll += ds;

    const sP = this.playerS();
    this.trail.unshift({ x: this.px, s: sP });
    if (this.trail.length > 26) this.trail.pop();

    if (this.phase === 'ready') {
      this.readyT -= dtReal;
      const n = Math.ceil(this.readyT);
      if (n !== this.lastCount && n >= 0) {
        this.lastCount = n;
        if (n > 0) this.opts.synth.tick();
        else this.opts.synth.tick(true);
      }
      if (this.readyT <= 0) {
        this.phase = 'play';
        this.opts.onPhase('play');
      }
    }

    if (this.phase === 'play') {
      this.time += dt;
      if (this.time >= ROUND) this.end(true);
    }
    const playing = this.phase === 'play';

    this.pulseCd = Math.max(0, this.pulseCd - dtReal);
    this.stillCd = Math.max(0, this.stillCd - dt);
    this.stillT = Math.max(0, this.stillT - dtReal);
    this.inv = Math.max(0, this.inv - dt);
    this.shakeT = Math.max(0, this.shakeT - dtReal);
    this.flash = Math.max(0, this.flash - dtReal * 1.8);
    this.flowBroken = Math.max(0, this.flowBroken - dtReal);
    this.comboT = Math.max(0, this.comboT - dt);
    if (this.comboT === 0) this.combo = 0;

    // Flow multiplier: stay in the river.
    const hw = this.halfWidth();
    const inRiver = Math.abs(this.px - this.center(sP)) < hw;
    if (playing) {
      if (inRiver) {
        this.outT = 0;
        this.flowT += dt;
        const m = Math.min(5, 1 + Math.floor(this.flowT / 2.5));
        if (m > this.mult) {
          this.pop(this.px, this.py - this.pr * 3, `흐름 ×${m}`, `rgba(${TEAL},1)`, 20);
          this.opts.synth.collect(m * 2);
        }
        this.mult = m;
        this.counts.maxFlow = Math.max(this.counts.maxFlow, m);
        this.score += dt * 4 * this.mult;
      } else {
        this.outT += dt;
        if (this.outT > 0.6 && this.flowT > 0) {
          if (this.mult > 1) this.flowBroken = 1.2;
          this.flowT = 0;
          this.mult = 1;
        }
      }
    }

    // Spawning (title / over keep the motes for an alive backdrop)
    const top = this.scroll + H + 40;
    this.spawn.mote -= dt;
    if (this.spawn.mote <= 0) {
      this.spawn.mote = playing ? 0.2 : 0.35;
      this.spawn.moteLane += rand(-0.35, 0.35);
      this.spawn.moteLane = clamp(this.spawn.moteLane, -0.65, 0.65);
      if (Math.random() < (playing ? 0.85 : 0.5))
        this.motes.push({ x: this.center(top) + this.spawn.moteLane * hw, s: top, alive: true, pull: false, ph: rand(0, 6.28) });
    }
    if (playing) {
      this.spawn.thorn -= dt;
      if (this.spawn.thorn <= 0) {
        this.spawn.thorn = lerp(1.5, 0.42, p) * rand(0.7, 1.25);
        const inside = Math.random() < 0.55;
        const x = inside ? this.center(top) + rand(-1, 1) * hw * 0.9 : rand(W * 0.05, W * 0.95);
        const r = this.pr * rand(1.05, 1.7);
        this.thorns.push({ x, s: top + r, r, rot: rand(0, 6.28), spin: rand(-1.5, 1.5), drift: rand(-0.5, 0.5) * W * 0.04, ph: rand(0, 6.28), alive: true, dying: 0 });
      }
      this.spawn.bud -= dt;
      if (this.spawn.bud <= 0) {
        this.spawn.bud = rand(3, 4.6);
        const side = Math.random() < 0.5 ? -1 : 1;
        this.buds.push({ x: this.center(top) + side * hw * rand(0.5, 1.05), s: top, r: this.pr * 1.25, open: 0, ph: rand(0, 6.28) });
      }
    }

    // Pulses
    for (const pu of this.pulses) {
      pu.t += pu.big ? dtReal : dt;
      const k = clamp(pu.t / pu.dur, 0, 1);
      pu.r = lerp(this.pr, pu.max, easeOut(k));
      const py = this.yOf(pu.s);
      for (const th of this.thorns) {
        if (!th.alive) continue;
        const d = Math.hypot(th.x - pu.x, this.yOf(th.s) - py);
        if (d < pu.r + th.r) this.purify(th, pu.big);
      }
      for (const b of this.buds) {
        if (b.open > 0) continue;
        if (Math.hypot(b.x - pu.x, this.yOf(b.s) - py) < pu.r + b.r) this.bloom(b);
      }
      for (const m of this.motes) if (m.alive && Math.hypot(m.x - pu.x, this.yOf(m.s) - py) < pu.r) m.pull = true;
    }
    this.pulses = this.pulses.filter((pu) => pu.t < pu.dur);

    // Motes
    const reach = this.pr * 3.2;
    for (const m of this.motes) {
      if (!m.alive) continue;
      const y = this.yOf(m.s);
      const dx = this.px - m.x;
      const dy = this.py - y;
      const d = Math.hypot(dx, dy);
      if (m.pull || (playing && d < reach)) {
        const k = 1 - Math.exp(-dt * (m.pull ? 9 : 6));
        m.x += dx * k;
        m.s -= dy * k;
      }
      if (d < this.pr * 1.3) {
        m.alive = false;
        if (playing) this.collect(m.x, y);
        else this.burst(m.x, y, 4, GOLD, 90, 2);
      }
    }
    this.motes = this.motes.filter((m) => m.alive && m.s > this.scroll - 40);

    // Thorns
    for (const th of this.thorns) {
      th.rot += th.spin * dt;
      th.ph += dt;
      th.s -= this.speed * 0.18 * dt;
      th.x += Math.sin(th.ph * 1.3) * th.drift * dt;
      if (!th.alive) {
        th.dying += dtReal * 2.5;
        continue;
      }
      if (playing && this.inv === 0 && Math.hypot(th.x - this.px, this.yOf(th.s) - this.py) < th.r * 0.78 + this.pr * 0.8) this.hit(th);
    }
    this.thorns = this.thorns.filter((th) => th.dying < 1 && th.s > this.scroll - 60);

    for (const b of this.buds) {
      b.ph += dt;
      if (b.open > 0) b.open += dt * 1.3;
    }
    this.buds = this.buds.filter((b) => b.open < 1.6 && b.s > this.scroll - 60);

    // Particles & popups (screen space, carried by the scroll)
    for (const pa of this.parts) {
      pa.life -= dt;
      pa.vx *= Math.exp(-pa.drag * dt);
      pa.vy *= Math.exp(-pa.drag * dt);
      pa.x += pa.vx * dt;
      pa.y += pa.vy * dt + ds;
    }
    this.parts = this.parts.filter((pa) => pa.life > 0);
    for (const po of this.pops) po.life -= dtReal;
    this.pops = this.pops.filter((po) => po.life > 0);

    // Ambient sparkle in the river
    if (Math.random() < dt * 30) {
      const y = rand(0, H);
      const s = this.scroll + H - y;
      this.parts.push({ x: this.center(s) + rand(-1, 1) * hw * 0.9, y, vx: 0, vy: -this.speed * 0.3, life: 1.2, max: 1.2, size: rand(1, 2.4), color: TEAL, drag: 0 });
    }

    this.shown = lerp(this.shown, this.score, 1 - Math.exp(-dtReal * 10));
  }

  private collect(x: number, y: number) {
    this.combo = this.comboT > 0 ? this.combo + 1 : 1;
    this.comboT = 1.6;
    this.counts.motes++;
    this.counts.maxCombo = Math.max(this.counts.maxCombo, this.combo);
    const pts = 10 * this.mult + Math.min(this.combo, 20) * 2;
    this.score += pts;
    // One running popup for a mote chain instead of a pile of overlapping numbers.
    const prev = this.pops.find((po) => po.tag === 'mote' && po.life > 0.75);
    if (prev) {
      prev.life = 0;
      this.pop(x, y - this.pr, `+${pts + Number(prev.text.slice(1))}`, `rgba(${GOLD},1)`, 15 + Math.min(this.combo, 10), 'mote');
    } else this.pop(x, y - this.pr, `+${pts}`, `rgba(${GOLD},1)`, 15 + Math.min(this.combo, 10), 'mote');
    this.burst(x, y, 6, GOLD, 120, 2.2);
    this.opts.synth.collect(this.combo);
  }

  private purify(th: Thorn, quiet: boolean) {
    th.alive = false;
    this.counts.purified++;
    const pts = 25 * this.mult;
    this.score += pts;
    const y = this.yOf(th.s);
    this.burst(th.x, y, 16, TEAL, 240, 2.6);
    this.burst(th.x, y, 6, EMBER, 120, 2);
    this.pop(th.x, y, quiet ? `+${pts}` : `정화 +${pts}`, `rgba(${TEAL},1)`, 17);
    if (!quiet) this.opts.synth.purify();
  }

  private bloom(b: Bud) {
    b.open = 0.01;
    this.counts.blooms++;
    const pts = 60 * this.mult;
    this.score += pts;
    const y = this.yOf(b.s);
    this.burst(b.x, y, 30, GOLD, 300, 3);
    this.burst(b.x, y, 16, TEAL, 200, 2.5);
    this.pop(b.x, y - b.r * 1.4, `개화 +${pts}`, `rgba(${GOLD},1)`, 22);
    this.opts.synth.bloom();
  }

  private hit(th: Thorn) {
    this.lives--;
    this.stats.hits++;
    this.inv = 1.6;
    this.shakeT = 0.45;
    this.flash = 1;
    this.hitStop = 0.18;
    this.combo = 0;
    if (this.mult > 1) this.flowBroken = 1.2;
    this.flowT = 0;
    this.mult = 1;
    th.alive = false;
    this.burst(this.px, this.py, 26, EMBER, 320, 3);
    this.opts.synth.hit();
    if (this.lives <= 0) this.end(false);
  }

  private burst(x: number, y: number, n: number, color: string, speed: number, size: number) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2);
      const v = speed * rand(0.25, 1);
      const life = rand(0.45, 1);
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, size: size * rand(0.6, 1.4), color, drag: 3.2 });
    }
    if (this.parts.length > 700) this.parts.splice(0, this.parts.length - 700);
  }

  private pop(x: number, y: number, text: string, color: string, size: number, tag?: string) {
    this.pops.push({ x, y, text, color, life: 1.1, size, tag });
  }

  // ── Rendering ─────────────────────────────────────────────────────────────

  /** Radial glow sprite (white core → color → transparent), cached. */
  private sprite(rgb: string, core = 0.15) {
    const key = rgb + core;
    let c = this.sprites.get(key);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d')!;
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, `rgba(255,255,255,1)`);
      grd.addColorStop(core, `rgba(${rgb},0.9)`);
      grd.addColorStop(0.45, `rgba(${rgb},0.25)`);
      grd.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = grd;
      g.fillRect(0, 0, 64, 64);
      this.sprites.set(key, c);
    }
    return c;
  }

  private glow(x: number, y: number, r: number, rgb: string, alpha = 1, core = 0.15) {
    if (alpha <= 0.01) return;
    const c = this.ctx;
    c.globalAlpha = alpha;
    c.drawImage(this.sprite(rgb, core), x - r, y - r, r * 2, r * 2);
    c.globalAlpha = 1;
  }

  private draw() {
    const c = this.ctx;
    const { W, H, dpr } = this;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.globalCompositeOperation = 'source-over';

    // Sky: Figma hero teal fading to black; warms toward dawn.
    const p = this.progress;
    const dawn = clamp((p - 0.72) / 0.28, 0, 1);
    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, mix([28, 53, 50], [62, 96, 88], dawn));
    sky.addColorStop(0.55, mix([4, 10, 10], [26, 36, 34], dawn));
    sky.addColorStop(1, mix([0, 0, 0], [52, 40, 28], dawn));
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);

    let ox = 0;
    let oy = 0;
    if (this.shakeT > 0) {
      const a = Math.min(W, H) * 0.022 * Math.pow(this.shakeT / 0.45, 2);
      ox = rand(-a, a);
      oy = rand(-a, a);
    }
    c.save();
    c.translate(ox, oy);

    this.drawContours();
    c.globalCompositeOperation = 'lighter';
    this.drawStars();
    this.drawRiver();
    c.globalCompositeOperation = 'source-over';
    this.drawBuds();
    this.drawThorns();
    c.globalCompositeOperation = 'lighter';
    this.drawMotes();
    this.drawPulses();
    for (const pa of this.parts) {
      const k = pa.life / pa.max;
      this.glow(pa.x, pa.y, pa.size * 4 * (0.5 + k * 0.5), pa.color, k);
    }
    c.globalCompositeOperation = 'source-over';
    this.drawPlayer();
    c.restore();

    // Depth fog at the top, vignette at the edges.
    const fog = c.createLinearGradient(0, 0, 0, H * 0.3);
    fog.addColorStop(0, mixA([10, 22, 21], [50, 80, 74], dawn, 0.85));
    fog.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = fog;
    c.fillRect(0, 0, W, H * 0.3);
    const vg = c.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.35, W / 2, H * 0.55, Math.hypot(W, H) * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = vg;
    c.fillRect(0, 0, W, H);
    if (dawn > 0) {
      const dg = c.createLinearGradient(0, 0, 0, H);
      dg.addColorStop(0, `rgba(224,190,140,${0.18 * dawn})`);
      dg.addColorStop(0.4, 'rgba(224,164,88,0)');
      c.fillStyle = dg;
      c.fillRect(0, 0, W, H);
    }
    if (this.stillT > 0) {
      const k = Math.min(1, this.stillT / 0.6, (STILL_TIME - this.stillT + 0.01) / 0.3);
      c.fillStyle = `rgba(${GOLD},${0.06 * k})`;
      c.fillRect(0, 0, W, H);
    }
    if (this.flash > 0) {
      const fg = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.hypot(W, H) * 0.6);
      fg.addColorStop(0, 'rgba(0,0,0,0)');
      fg.addColorStop(1, `rgba(${EMBER},${0.45 * this.flash})`);
      c.fillStyle = fg;
      c.fillRect(0, 0, W, H);
    }

    this.drawPops();
    if (this.phase === 'play' || this.phase === 'ready') this.drawHud();
    if (this.phase === 'ready') this.drawCountdown();
  }

  private drawContours() {
    const c = this.ctx;
    const { W, H } = this;
    const gap = H / 4.5;
    const off = (this.scroll * 0.55) % gap;
    c.lineWidth = 1;
    for (let i = -1; i < 6; i++) {
      const base = i * gap + off;
      const seed = Math.floor((this.scroll * 0.55) / gap) - i;
      c.strokeStyle = `rgba(${TEAL},0.05)`;
      c.beginPath();
      for (let x = 0; x <= W; x += 24) {
        const y = base + Math.sin(x * 0.006 + seed * 1.7) * 18 + Math.sin(x * 0.017 + seed) * 6;
        if (x === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    }
  }

  private drawStars() {
    const { W, H } = this;
    for (const st of this.stars) {
      const y = (((st.y * H + this.scroll * st.z * 0.3) % H) + H) % H;
      const tw = 0.5 + 0.5 * Math.sin(this.clock * (1 + st.z * 2) + st.ph);
      this.glow(st.x * W, y, 1.5 + st.z * 4, st.z > 0.8 ? GOLD : TEAL, (0.12 + 0.35 * st.z) * tw, 0.08);
    }
  }

  private drawRiver() {
    const c = this.ctx;
    const { H } = this;
    const hw = this.halfWidth();
    const step = 12;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let y = -step; y <= H + step; y += step) {
      ys.push(y);
      xs.push(this.center(this.scroll + H - y));
    }
    const energy = this.phase === 'play' ? 0.6 + this.mult * 0.12 : 0.7;
    // Body
    c.beginPath();
    for (let i = 0; i < ys.length; i++) c.lineTo(xs[i] - hw, ys[i]);
    for (let i = ys.length - 1; i >= 0; i--) c.lineTo(xs[i] + hw, ys[i]);
    c.closePath();
    c.fillStyle = `rgba(${SAGE},${0.13 * energy})`;
    c.fill();
    // Banks: wide soft glow + crisp line
    for (const [w, a] of [
      [14, 0.05],
      [5, 0.1],
      [1.6, 0.5],
    ] as const) {
      c.lineWidth = w;
      c.strokeStyle = `rgba(${TEAL},${a * energy})`;
      for (const side of [-1, 1]) {
        c.beginPath();
        for (let i = 0; i < ys.length; i++) c.lineTo(xs[i] + side * hw, ys[i]);
        c.stroke();
      }
    }
    // Current strands flowing downstream
    c.lineCap = 'round';
    const strands = [-0.62, -0.3, 0.05, 0.36, 0.7];
    strands.forEach((o, j) => {
      c.setLineDash([18 + j * 9, 46 + j * 13]);
      c.lineDashOffset = -(this.scroll * (1.25 + j * 0.08));
      c.lineWidth = j % 2 ? 1.2 : 2;
      c.strokeStyle = `rgba(${TEAL},${(0.12 + (j % 2) * 0.06) * energy})`;
      c.beginPath();
      for (let i = 0; i < ys.length; i++) c.lineTo(xs[i] + o * hw + Math.sin(ys[i] * 0.02 + j) * hw * 0.04, ys[i]);
      c.stroke();
    });
    c.setLineDash([]);
  }

  private drawMotes() {
    for (const m of this.motes) {
      const y = this.yOf(m.s);
      if (y < -20 || y > this.H + 20) continue;
      const tw = 0.75 + 0.25 * Math.sin(this.clock * 5 + m.ph);
      this.glow(m.x, y, this.pr * 1.6 * tw, GOLD, 0.9, 0.12);
      this.glow(m.x, y, this.pr * 0.5, '255,255,255', 0.9, 0.4);
    }
  }

  private drawThorns() {
    const c = this.ctx;
    for (const th of this.thorns) {
      const y = this.yOf(th.s);
      if (y < -60 || y > this.H + 60) continue;
      const k = th.alive ? 1 : 1 - th.dying;
      const r = th.r * (th.alive ? 1 + 0.06 * Math.sin(th.ph * 4) : 1 + th.dying * 0.8);
      c.globalCompositeOperation = 'lighter';
      this.glow(th.x, y, r * 2.4, EMBER, 0.28 * k, 0.02);
      c.globalCompositeOperation = 'source-over';
      c.save();
      c.translate(th.x, y);
      c.rotate(th.rot);
      c.globalAlpha = k;
      c.beginPath();
      const spikes = 7;
      for (let i = 0; i <= spikes * 2; i++) {
        const a = (i / (spikes * 2)) * Math.PI * 2;
        const rr = i % 2 ? r * 0.5 : r;
        c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      c.closePath();
      c.fillStyle = 'rgba(6,9,10,0.95)';
      c.fill();
      c.lineWidth = 1.6;
      c.strokeStyle = `rgba(${EMBER},0.8)`;
      c.stroke();
      c.beginPath();
      c.arc(0, 0, r * 0.22, 0, Math.PI * 2);
      c.fillStyle = `rgba(${EMBER},0.9)`;
      c.fill();
      c.restore();
    }
    c.globalAlpha = 1;
  }

  private drawBuds() {
    const c = this.ctx;
    for (const b of this.buds) {
      const y = this.yOf(b.s);
      if (y < -60 || y > this.H + 60) continue;
      const open = clamp(b.open, 0, 1);
      const fade = b.open > 1 ? 1 - (b.open - 1) / 0.6 : 1;
      const breathe = 1 + 0.08 * Math.sin(b.ph * 3);
      c.globalCompositeOperation = 'lighter';
      this.glow(b.x, y, b.r * (2.2 + open * 3) * breathe, open > 0 ? GOLD : TEAL, (open > 0 ? 0.6 : 0.3) * fade, 0.05);
      c.globalCompositeOperation = 'source-over';
      c.save();
      c.translate(b.x, y);
      c.rotate(b.ph * 0.4);
      c.globalAlpha = fade;
      const petals = 6;
      for (let i = 0; i < petals; i++) {
        c.save();
        c.rotate((i / petals) * Math.PI * 2);
        const len = b.r * (0.9 + open * 1.1) * breathe;
        c.beginPath();
        c.ellipse(0, -len * 0.55, b.r * (0.28 + open * 0.2), len * 0.55, 0, 0, Math.PI * 2);
        c.strokeStyle = open > 0 ? `rgba(${GOLD},0.9)` : `rgba(${TEAL},0.75)`;
        c.lineWidth = 1.5;
        c.stroke();
        if (open > 0) {
          c.fillStyle = `rgba(${GOLD},${0.18 * (1 - open * 0.5)})`;
          c.fill();
        }
        c.restore();
      }
      c.beginPath();
      c.arc(0, 0, b.r * 0.22, 0, Math.PI * 2);
      c.fillStyle = open > 0 ? `rgba(255,255,255,0.95)` : `rgba(${TEAL},0.8)`;
      c.fill();
      c.restore();
    }
    c.globalAlpha = 1;
  }

  private drawPulses() {
    const c = this.ctx;
    for (const pu of this.pulses) {
      const k = clamp(pu.t / pu.dur, 0, 1);
      const y = this.yOf(pu.s);
      const a = (1 - k) * (pu.big ? 0.7 : 0.9);
      const rgb = pu.big ? GOLD : TEAL;
      for (const [w, f] of [
        [pu.big ? 40 : 18, 0.12],
        [pu.big ? 10 : 6, 0.3],
        [2, 1],
      ] as const) {
        c.lineWidth = w;
        c.strokeStyle = `rgba(${rgb},${a * f})`;
        c.beginPath();
        c.arc(pu.x, y, pu.r, 0, Math.PI * 2);
        c.stroke();
      }
    }
  }

  private drawPlayer() {
    const c = this.ctx;
    const { pr } = this;
    const x = this.px;
    const y = this.py;
    const blink = this.inv > 0 && Math.floor(this.inv * 12) % 2 === 0;

    // Trail
    c.globalCompositeOperation = 'lighter';
    for (let i = this.trail.length - 1; i > 0; i--) {
      const t = this.trail[i];
      const k = 1 - i / this.trail.length;
      this.glow(t.x, this.yOf(t.s), pr * (0.5 + k * 1.1), TEAL, 0.35 * k, 0.1);
    }
    this.glow(x, y, pr * 5.5, TEAL, blink ? 0.2 : 0.55, 0.05);
    if (this.stillT > 0) this.glow(x, y, pr * 8, GOLD, 0.25, 0.02);
    c.globalCompositeOperation = 'source-over';
    if (blink) return;

    // The ring: a circle seen from above, squashed as it banks.
    c.save();
    c.translate(x, y);
    c.rotate(this.bank * 0.28);
    c.scale(1 - Math.abs(this.bank) * 0.42, 1);
    const g = c.createLinearGradient(-pr, -pr, pr, pr);
    g.addColorStop(0, '#f2fffc');
    g.addColorStop(0.5, '#94bbb6');
    g.addColorStop(1, '#567b73');
    c.lineWidth = pr * 0.42;
    c.strokeStyle = g;
    c.beginPath();
    c.arc(0, 0, pr, 0, Math.PI * 2);
    c.stroke();
    c.lineWidth = pr * 0.12;
    c.strokeStyle = 'rgba(255,255,255,0.85)';
    c.beginPath();
    c.arc(0, 0, pr * 1.02, -2.4, -1.2);
    c.stroke();
    c.restore();

    // Pulse cooldown arc
    if (this.phase === 'play' && this.pulseCd > 0) {
      c.lineWidth = 2;
      c.strokeStyle = `rgba(${TEAL},0.6)`;
      c.beginPath();
      c.arc(x, y, pr * 1.9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - this.pulseCd / PULSE_CD));
      c.stroke();
    }
  }

  private drawPops() {
    const c = this.ctx;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const po of this.pops) {
      const k = 1 - po.life / 1.1;
      const rise = easeOut(Math.min(1, k * 1.6)) * 34;
      const scale = k < 0.12 ? 0.6 + (k / 0.12) * 0.55 : 1.15 - Math.min(0.15, (k - 0.12) * 0.6);
      c.globalAlpha = k > 0.6 ? 1 - (k - 0.6) / 0.4 : 1;
      c.font = `700 ${Math.round(po.size * scale)}px ${FONT}`;
      c.fillStyle = 'rgba(0,0,0,0.45)';
      c.fillText(po.text, po.x, po.y - rise + 2);
      c.fillStyle = po.color;
      c.fillText(po.text, po.x, po.y - rise);
    }
    c.globalAlpha = 1;
  }

  private drawHud() {
    const c = this.ctx;
    const { W, H } = this;
    const compact = W < 640;
    const top = compact ? 108 : 84;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';

    // Time to dawn
    const p = this.phase === 'play' ? clamp(this.time / ROUND, 0, 1) : 0;
    const barW = Math.min(W * 0.5, 420);
    c.fillStyle = 'rgba(255,255,255,0.1)';
    roundRect(c, W / 2 - barW / 2, top - 22, barW, 3, 1.5);
    c.fill();
    const bg = c.createLinearGradient(W / 2 - barW / 2, 0, W / 2 + barW / 2, 0);
    bg.addColorStop(0, `rgba(${TEAL},0.9)`);
    bg.addColorStop(1, `rgba(${GOLD},1)`);
    c.fillStyle = bg;
    roundRect(c, W / 2 - barW / 2, top - 22, Math.max(3, barW * p), 3, 1.5);
    c.fill();

    // Score
    c.font = `700 ${compact ? 34 : 46}px ${FONT}`;
    c.fillStyle = '#fff';
    c.fillText(Math.round(this.shown).toLocaleString('ko-KR'), W / 2, top + (compact ? 22 : 30));

    // Flow multiplier + combo
    c.font = `600 ${compact ? 13 : 15}px ${FONT}`;
    const flowTxt = this.flowBroken > 0 ? '흐름 끊김' : `흐름 ×${this.mult}`;
    c.fillStyle = this.flowBroken > 0 ? `rgba(${EMBER},${0.5 + this.flowBroken * 0.4})` : `rgba(${TEAL},${0.55 + this.mult * 0.09})`;
    let line = flowTxt;
    if (this.combo >= 3) line += `  ·  콤보 ${this.combo}`;
    c.fillText(line, W / 2, top + (compact ? 44 : 56));

    // Lives as small rings under the flow line
    const ly = top + (compact ? 62 : 78);
    for (let i = 0; i < LIVES; i++) {
      const on = i < this.lives;
      c.beginPath();
      c.arc(W / 2 + (i - 1) * 20, ly, 5.5, 0, Math.PI * 2);
      c.lineWidth = 2.5;
      c.strokeStyle = on ? `rgba(${TEAL},1)` : 'rgba(255,255,255,0.15)';
      c.stroke();
    }

    // Stillness meter, bottom centre
    const cx = W / 2;
    const cy = H - (compact ? 112 : 46);
    const ready = this.stillCd === 0 && this.phase === 'play';
    c.beginPath();
    c.arc(cx - (compact ? 46 : 58), cy - 5, 9, 0, Math.PI * 2);
    c.lineWidth = 2.5;
    c.strokeStyle = 'rgba(255,255,255,0.12)';
    c.stroke();
    c.beginPath();
    c.arc(cx - (compact ? 46 : 58), cy - 5, 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - this.stillCd / STILL_CD));
    c.strokeStyle = ready ? `rgba(${GOLD},${0.75 + 0.25 * Math.sin(this.clock * 5)})` : `rgba(${TEAL},0.6)`;
    c.stroke();
    c.textAlign = 'left';
    c.font = `600 ${compact ? 12 : 14}px ${FONT}`;
    c.fillStyle = ready ? `rgba(${GOLD},0.95)` : 'rgba(255,255,255,0.45)';
    c.fillText(ready ? '흔들어서 고요' : `고요 ${Math.ceil(this.stillCd)}초`, cx - (compact ? 32 : 42), cy);
  }

  private drawCountdown() {
    const c = this.ctx;
    const { W, H } = this;
    const n = Math.ceil(this.readyT);
    const k = 1 - (this.readyT - Math.floor(this.readyT));
    const text = n > 0 ? String(n) : '';
    if (!text) return;
    const scale = 1.5 - easeOut(Math.min(1, k * 2)) * 0.5;
    c.globalAlpha = 1 - Math.max(0, k - 0.7) / 0.3;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `800 ${Math.round(Math.min(W, H) * 0.2 * scale)}px ${FONT}`;
    c.fillStyle = '#fff';
    c.fillText(text, W / 2, H * 0.45);
    c.font = `500 ${Math.min(W, H) < 500 ? 15 : 19}px ${FONT}`;
    c.fillStyle = `rgba(${TEAL},0.9)`;
    c.globalAlpha = 1;
    c.fillText('링을 기울여 빛의 물결을 따라가세요', W / 2, H * 0.45 + Math.min(W, H) * 0.15);
  }
}

function mix(a: number[], b: number[], k: number) {
  return `rgb(${a.map((v, i) => Math.round(lerp(v, b[i], k))).join(',')})`;
}
function mixA(a: number[], b: number[], k: number, alpha: number) {
  return `rgba(${a.map((v, i) => Math.round(lerp(v, b[i], k))).join(',')},${alpha})`;
}
function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}
