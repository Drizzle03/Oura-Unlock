/**
 * 장애물 피하기: full-screen dodge game for the ring. Tilt the hand left/right
 * and the light ring follows (the tilt angle IS the position, so it reads at a
 * glance on a projector); dodge the falling blocks, pick up motes. Keyboard
 * arrows and dragging are the fallback. Mode actions are suspended while open.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconTarget2, IconVolumeFull, IconVolumeOff } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import type { Bridge } from '../bridge';
import { cn } from '@/lib/utils';
import { CloseButton, FullscreenButton, IconButton, SuspendChip, store, useBodyLock, useFullscreen, useGestures, useSuspendActions } from './common';
import { Synth } from './sound';
import { TiltReader } from './tilt';

export const DODGE_NAME = '장애물 피하기';

type Phase = 'title' | 'ready' | 'play' | 'over';
type Source = 'ring' | 'keys' | 'touch';

interface Block {
  x: number;
  y: number;
  w: number;
  h: number;
  passed: boolean;
}
interface Mote {
  x: number;
  y: number;
  got: boolean;
}

const BEST_KEY = 'oura-unlock.dodge.best';
const LIVES = 3;
const READY_S = 3;
/** Tilt for full travel (degrees), per sensitivity step. */
const RANGES = [{ label: '높음', deg: 10 }, { label: '보통', deg: 15 }, { label: '낮음', deg: 25 }];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function DodgeGame({ bridge, onClose, onHome }: { bridge: Bridge; onClose: () => void; onHome: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const synthRef = useRef<Synth>(null as unknown as Synth);
  if (!synthRef.current) synthRef.current = new Synth();
  const tiltRef = useRef<TiltReader>(null as unknown as TiltReader);
  if (!tiltRef.current) tiltRef.current = new TiltReader(bridge.samples, bridge.gestureConfigRef);
  const fs = useFullscreen(rootRef);
  const [phase, setPhaseState] = useState<Phase>('title');
  const [result, setResult] = useState<{ score: number; best: number; newBest: boolean; time: number } | null>(null);
  const [muted, setMuted] = useState(synthRef.current.muted);
  const [range, setRange] = useState(() => Math.max(0, RANGES.findIndex((r) => r.deg === tiltRef.current.settings.range)));
  const [centering, setCentering] = useState(false);
  const meterRef = useRef<HTMLSpanElement>(null);

  // Everything the frame loop touches lives in one mutable object.
  const g = useRef({
    phase: 'title' as Phase,
    t: 0,
    readyLeft: READY_S,
    px: 0.5,
    lives: LIVES,
    score: 0,
    invuln: 0,
    shake: 0,
    blocks: [] as Block[],
    motes: [] as Mote[],
    spawnIn: 0,
    combo: 0,
    scroll: 0,
    source: 'keys' as Source,
    keys: { left: false, right: false },
    touchX: null as number | null,
  });

  useBodyLock();
  useSuspendActions(bridge);

  const setPhase = useCallback((p: Phase) => {
    g.current.phase = p;
    setPhaseState(p);
  }, []);

  const start = useCallback(() => {
    const s = g.current;
    if (s.phase === 'ready' || s.phase === 'play') return;
    synthRef.current.unlock();
    Object.assign(s, { t: 0, readyLeft: READY_S, lives: LIVES, score: 0, invuln: 0, shake: 0, blocks: [], motes: [], spawnIn: 0.6, combo: 0 });
    setResult(null);
    setPhase('ready');
  }, [setPhase]);

  // Frame loop.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const tilt = tiltRef.current;
    const synth = synthRef.current;
    let raf = 0;
    let last = performance.now();
    let W = 0;
    let H = 0;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const s = g.current;
      tilt.update(now);

      // ── Input → player x (0..1) ──
      const key = (s.keys.right ? 1 : 0) - (s.keys.left ? 1 : 0);
      if (s.touchX !== null) {
        s.source = 'touch';
        s.px += (s.touchX - s.px) * Math.min(1, dt * 14);
      } else if (key) {
        s.source = 'keys';
        s.px += key * dt * 1.1;
      } else if (tilt.live) {
        s.source = 'ring';
        // Position control: the tilt angle maps straight onto the track.
        const target = 0.5 + tilt.steer * 0.5;
        s.px += (target - s.px) * Math.min(1, dt * 12);
      }
      s.px = clamp(s.px, 0, 1);
      if (meterRef.current) meterRef.current.style.left = `${s.px * 100}%`;

      const unit = Math.min(W, H) / 800;
      const R = clamp(24 * unit, 14, 30);
      const margin = R + 12;
      const playerX = margin + s.px * (W - margin * 2);
      const playerY = H - Math.max(90, H * 0.14);

      // ── Simulation ──
      const speed = H * Math.min(1.15, 0.38 + 0.022 * s.t);
      s.scroll = (s.scroll + speed * dt) % 80;
      if (s.phase === 'ready') {
        const before = Math.ceil(s.readyLeft);
        s.readyLeft -= dt;
        if (Math.ceil(s.readyLeft) !== before && s.readyLeft > 0) synth.tick();
        if (s.readyLeft <= 0) {
          synth.tick(true);
          setPhase('play');
        }
      } else if (s.phase === 'play') {
        s.t += dt;
        s.score += dt * 10;
        s.invuln = Math.max(0, s.invuln - dt);
        s.spawnIn -= dt;
        if (s.spawnIn <= 0) {
          spawn(s, W, R);
          s.spawnIn = Math.max(0.42, 1.05 - 0.018 * s.t) * (0.85 + Math.random() * 0.3);
        }
        for (const b of s.blocks) {
          b.y += speed * dt;
          if (!b.passed && b.y > playerY + R) {
            b.passed = true;
            s.score += 5;
          }
          if (s.invuln <= 0 && hitsRect(playerX, playerY, R * 0.86, b)) {
            s.lives--;
            s.invuln = 1.3;
            s.shake = 0.35;
            s.combo = 0;
            synth.hit();
            if (s.lives <= 0) {
              const score = Math.round(s.score);
              const prev = store.num(BEST_KEY);
              if (score > prev) store.set(BEST_KEY, String(score));
              synth.end(false);
              setResult({ score, best: Math.max(prev, score), newBest: score > prev, time: s.t });
              setPhase('over');
            }
          }
        }
        for (const m of s.motes) {
          m.y += speed * dt;
          if (!m.got && Math.hypot(m.x * W - playerX, m.y - playerY) < R + 12) {
            m.got = true;
            s.combo++;
            s.score += 50;
            synth.collect(s.combo);
          }
        }
        s.blocks = s.blocks.filter((b) => b.y < H + 40);
        s.motes = s.motes.filter((m) => m.y < H + 40 && !m.got);
      }
      s.shake = Math.max(0, s.shake - dt);

      // ── Draw ──
      ctx.save();
      if (s.shake > 0) ctx.translate((Math.random() - 0.5) * 14 * s.shake, (Math.random() - 0.5) * 14 * s.shake);
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#06100e');
      bg.addColorStop(1, '#0c1d19');
      ctx.fillStyle = bg;
      ctx.fillRect(-20, -20, W + 40, H + 40);
      // Speed lines.
      ctx.strokeStyle = 'rgba(148,187,182,0.06)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 6; i++) {
        const x = (W / 6) * i;
        for (let y = -80 + s.scroll; y < H; y += 80) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + 36);
          ctx.stroke();
        }
      }
      // Track edges.
      ctx.fillStyle = 'rgba(148,187,182,0.08)';
      ctx.fillRect(0, 0, 3, H);
      ctx.fillRect(W - 3, 0, 3, H);

      for (const m of s.motes) {
        const x = m.x * W;
        const glow = ctx.createRadialGradient(x, m.y, 0, x, m.y, 22);
        glow.addColorStop(0, 'rgba(148,230,210,0.9)');
        glow.addColorStop(1, 'rgba(148,230,210,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, m.y, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e6fff8';
        ctx.beginPath();
        ctx.arc(x, m.y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const b of s.blocks) {
        ctx.shadowColor = 'rgba(232,112,90,0.6)';
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#e0705a';
        roundRect(ctx, b.x, b.y, b.w, b.h, 8);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        roundRect(ctx, b.x + 4, b.y + 3, b.w - 8, 4, 2);
        ctx.fill();
      }

      // Player: a ring of light (blinks while invulnerable).
      const visible = s.invuln <= 0 || Math.floor(s.invuln * 10) % 2 === 0;
      if (visible) {
        const halo = ctx.createRadialGradient(playerX, playerY, R * 0.4, playerX, playerY, R * 2.6);
        halo.addColorStop(0, 'rgba(148,187,182,0.45)');
        halo.addColorStop(1, 'rgba(148,187,182,0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(playerX, playerY, R * 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#d8f3ec';
        ctx.lineWidth = R * 0.32;
        ctx.beginPath();
        ctx.arc(playerX, playerY, R * 0.8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(playerX, playerY - R * 0.8, R * 0.14, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // HUD.
      if (s.phase === 'play' || s.phase === 'over') {
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.font = `600 ${Math.round(clamp(30 * unit, 20, 34))}px Pretendard, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(String(Math.round(s.score)), W / 2, Math.max(78, H * 0.1));
        for (let i = 0; i < LIVES; i++) {
          ctx.fillStyle = i < s.lives ? '#94bbb6' : 'rgba(255,255,255,0.15)';
          ctx.beginPath();
          ctx.arc(W / 2 - 22 + i * 22, Math.max(102, H * 0.1 + 24), 6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (s.phase === 'ready') {
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.font = `700 ${Math.round(clamp(120 * unit, 64, 140))}px Pretendard, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(Math.max(1, Math.ceil(s.readyLeft))), W / 2, H * 0.42);
        ctx.textBaseline = 'alphabetic';
      }
    };
    raf = requestAnimationFrame(frame);
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__dodge = { g, tilt };
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      synth.close();
    };
  }, [setPhase]);

  // A flick starts / restarts.
  useGestures(bridge, (id) => {
    if (id === 'flick') start(); // not swipes: a tilt now also counts as a swipe, and tilting is how you steer
  });

  const toggleMute = useCallback(() => {
    const s = synthRef.current;
    s.unlock();
    s.setMuted(!s.muted);
    setMuted(s.muted);
  }, []);

  const center = useCallback(async () => {
    setCentering(true);
    await tiltRef.current.calibrate(800);
    setCentering(false);
  }, []);

  const cycleRange = useCallback(() => {
    setRange((i) => {
      const next = (i + 1) % RANGES.length;
      tiltRef.current.set({ range: RANGES[next].deg });
      return next;
    });
  }, []);

  // Keyboard.
  useEffect(() => {
    const keys = g.current.keys;
    const down = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = true;
      else if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = true;
      else if (k === ' ' || k === 'Enter') {
        if (!e.repeat) start();
      } else if (k === 'm' || k === 'M') toggleMute();
      else if (k === 'f' || k === 'F') fs.toggle();
      else if (k === 'Escape' && !document.fullscreenElement) onClose();
      else return;
      e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = false;
      if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = false;
    };
    const blur = () => {
      keys.left = keys.right = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [start, toggleMute, fs, onClose]);

  // Drag anywhere to steer.
  const touchAt = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    g.current.touchX = clamp((e.clientX - r.left) / r.width, 0, 1);
  };

  const ringLive = bridge.connected && tiltRef.current.live;
  const best = result?.best ?? store.num(BEST_KEY);

  return (
    <div ref={rootRef} className="fixed inset-0 z-50 select-none bg-[#06100e] text-white" role="application" aria-label={DODGE_NAME}>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 size-full touch-none"
        onPointerDown={(e) => {
          if (g.current.phase !== 'play') return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          touchAt(e);
        }}
        onPointerMove={(e) => g.current.touchX !== null && touchAt(e)}
        onPointerUp={() => (g.current.touchX = null)}
        onPointerCancel={() => (g.current.touchX = null)}
      />

      <div className="absolute inset-x-0 top-0 flex items-center gap-2 p-4 pt-[max(16px,env(safe-area-inset-top))] sm:p-6">
        <SuspendChip bridge={bridge} label="게임 중 · 모드 동작 일시정지" />
        <span className="flex-1" />
        <IconButton label={`감도 ${RANGES[range].label}`} onClick={cycleRange} className="w-auto px-3 text-xs font-medium">
          감도 {RANGES[range].label}
        </IconButton>
        <IconButton label="지금 손 위치를 가운데로 맞추기" onClick={center}>
          <IconTarget2 className={cn('size-[18px]', centering && 'animate-pulse text-teal')} />
        </IconButton>
        <IconButton label={muted ? '소리 켜기' : '소리 끄기'} onClick={toggleMute}>
          {muted ? <IconVolumeOff className="size-[18px]" /> : <IconVolumeFull className="size-[18px]" />}
        </IconButton>
        <FullscreenButton fs={fs} />
        <CloseButton onClose={onClose} />
      </div>

      {(phase === 'title' || phase === 'over') && (
        <div className="absolute inset-0 grid place-items-center bg-black/45 p-6 backdrop-blur-[2px] animate-in fade-in duration-300">
          <div className="flex w-full max-w-[420px] flex-col items-center gap-6 text-center">
            {phase === 'title' ? (
              <>
                <p className="text-sm font-medium tracking-wide text-teal">OURA RING 게임</p>
                <h1 className="text-[44px] leading-tight font-bold">{DODGE_NAME}</h1>
                <p className="text-base text-white/70 break-keep">손을 기울이는 쪽으로 링이 움직여요. 빨간 장애물은 피하고, 빛 구슬은 모으세요.</p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium tracking-wide text-teal">{result?.newBest ? '새 최고 기록!' : '게임 오버'}</p>
                <h1 className="text-[64px] leading-none font-bold tabular-nums">{result?.score ?? 0}</h1>
                <p className="text-base text-white/60 tabular-nums">
                  {Math.round(result?.time ?? 0)}초 버텼어요 · 최고 기록 {best}
                </p>
              </>
            )}
            {/* Live tilt meter: shows the ring is steering before the round starts. */}
            <div className="flex w-full flex-col gap-2">
              <div className="relative h-3 w-full rounded-full bg-white/10">
                <span className="absolute top-1/2 left-1/2 h-5 w-px -translate-y-1/2 bg-white/25" />
                <span ref={meterRef} className="absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-teal shadow-[0_0_14px_var(--teal)] transition-[left] duration-75" />
              </div>
              <p className="text-xs text-white/45">{ringLive ? '손을 기울여 보세요. 점이 따라 움직이면 준비 끝!' : '링이 안 잡히면 ← → 키나 화면을 끌어서도 할 수 있어요'}</p>
            </div>
            <button
              onClick={start}
              className="h-14 w-full rounded-full bg-[#5e8b80] text-lg font-semibold transition-[background-color,transform] hover:bg-[#6b9a8e] active:scale-[0.98]"
              autoFocus
            >
              {phase === 'title' ? '시작하기' : '다시 하기'}
            </button>
            <button onClick={onHome} className="h-11 w-full rounded-full text-base font-medium text-white/70 transition-colors hover:bg-white/[0.06] hover:text-white">
              홈 화면으로 돌아가기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Adds a block (sometimes a wall with one gap) and maybe a mote, always leaving room to pass. */
function spawn(s: { t: number; blocks: Block[]; motes: Mote[] }, W: number, R: number) {
  const h = 26;
  const gap = Math.max(R * 4.2, W * 0.2);
  if (s.t > 8 && Math.random() < 0.28) {
    // Wall with a gap.
    const gx = R * 2 + Math.random() * (W - gap - R * 4);
    s.blocks.push({ x: 0, y: -h, w: gx, h, passed: false }, { x: gx + gap, y: -h, w: W - gx - gap, h, passed: false });
    s.motes.push({ x: (gx + gap / 2) / W, y: -h - 70, got: false });
    return;
  }
  const w = W * (0.12 + Math.random() * Math.min(0.22, 0.08 + s.t * 0.006));
  const x = Math.random() * (W - w);
  s.blocks.push({ x, y: -h, w, h, passed: false });
  if (Math.random() < 0.35) {
    // A mote off to the side of the block.
    const left = x > W - x - w;
    const mx = left ? Math.random() * Math.max(10, x - 30) + 15 : x + w + 15 + Math.random() * Math.max(10, W - x - w - 30);
    s.motes.push({ x: clamp(mx / W, 0.04, 0.96), y: -h - 120, got: false });
  }
}

function hitsRect(cx: number, cy: number, r: number, b: Block) {
  const nx = clamp(cx, b.x, b.x + b.w);
  const ny = clamp(cy, b.y, b.y + b.h);
  return Math.hypot(cx - nx, cy - ny) < r;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
