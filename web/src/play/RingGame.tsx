import { useCallback, useEffect, useRef, useState } from 'react';
import { IconChevronBottom, IconSettingsSliderThree, IconTarget2, IconVolumeFull, IconVolumeOff } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { GESTURES, type GestureId } from '../../../shared/protocol.ts';
import type { Bridge } from '../bridge';
import { cn } from '@/lib/utils';
import { CloseButton, FullscreenButton, IconButton, SuspendChip, store, useBodyLock, useFullscreen, useGestures, useSuspendActions } from './common';
import { GestureIcon } from './icons';
import { LumenTide, ROUND, type Phase, type RoundResult } from './lumen';
import { Synth } from './sound';
import { TiltReader } from './tilt';

export const GAME_NAME = '루멘 타이드';

type Source = 'ring' | 'keys' | 'touch';

const MOTION_LABEL: Record<string, string> = { tilt_left: '← 기울이기', tilt_right: '기울이기 →', flick: '튕기기', shake: '흔들기' };
const DEV_KEY = 'oura-unlock.game.dev';

/** Full-screen ring game. Gestures drive it; keyboard / touch are the fallback. */
export function RingGame({ bridge, onClose }: { bridge: Bridge; onClose: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<LumenTide | null>(null);
  const synthRef = useRef<Synth>(null as unknown as Synth);
  if (!synthRef.current) synthRef.current = new Synth();
  const tiltRef = useRef<TiltReader>(null as unknown as TiltReader);
  if (!tiltRef.current) tiltRef.current = new TiltReader(bridge.samples, bridge.gestureConfigRef);
  const input = useRef({ left: false, right: false, keySteer: 0, touch: null as null | { id: number; x0: number; t0: number; steer: number; moved: boolean }, source: 'keys' as Source, steer: 0, lastT: 0 });
  const [phase, setPhase] = useState<Phase>('title');
  const [result, setResult] = useState<RoundResult | null>(null);
  const [muted, setMuted] = useState(synthRef.current.muted);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [lastGesture, setLastGesture] = useState<{ id: GestureId; n: number } | null>(null);
  const fs = useFullscreen(rootRef);

  useBodyLock();
  useSuspendActions(bridge);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const tilt = tiltRef.current;
    const inp = input.current;
    const game = new LumenTide(canvas, {
      synth: synthRef.current,
      onPhase: (p, r) => {
        setPhase(p);
        if (r) setResult(r);
      },
      input: () => {
        const now = performance.now();
        const dt = inp.lastT ? Math.min(0.05, (now - inp.lastT) / 1000) : 0;
        inp.lastT = now;
        tilt.update(now);
        const key = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        // Keys ramp in, so a tap is a nudge and a hold is full steering.
        inp.keySteer = key === 0 ? 0 : clamp(inp.keySteer + key * dt * 5, -1, 1);
        if (key && Math.sign(inp.keySteer) !== key) inp.keySteer = key * 0.2;
        if (inp.touch) {
          inp.source = 'touch';
          inp.steer = inp.touch.steer;
        } else if (key) {
          inp.source = 'keys';
          inp.steer = inp.keySteer;
        } else if (tilt.live) {
          inp.source = 'ring';
          inp.steer = tilt.steer;
        } else {
          inp.steer = 0;
        }
        return { steer: inp.steer };
      },
    });
    gameRef.current = game;
    game.start();
    const ro = new ResizeObserver(() => game.resize());
    ro.observe(canvas);
    const synth = synthRef.current;
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__lumen = { game, tilt, input: inp };
    return () => {
      ro.disconnect();
      game.destroy();
      synth.close();
      gameRef.current = null;
    };
  }, []);

  const flick = useCallback(() => gameRef.current?.flick(), []);
  const shake = useCallback(() => gameRef.current?.shake(), []);

  useGestures(bridge, (g) => {
    setLastGesture((p) => ({ id: g, n: (p?.n ?? 0) + 1 }));
    if (g === 'flick') flick();
    else if (g === 'shake') shake();
  });

  const toggleMute = useCallback(() => {
    const s = synthRef.current;
    s.unlock();
    s.setMuted(!s.muted);
    setMuted(s.muted);
  }, []);

  // Keyboard fallback
  useEffect(() => {
    const inp = input.current;
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, select, textarea')) return;
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'a' || k === 'A') inp.left = true;
      else if (k === 'ArrowRight' || k === 'd' || k === 'D') inp.right = true;
      else if (k === ' ' || k === 'Enter' || k === 'ArrowUp') {
        if (!e.repeat) flick();
      } else if (k === 's' || k === 'S' || k === 'ArrowDown') {
        if (!e.repeat) shake();
      } else if (k === 'm' || k === 'M') toggleMute();
      else if (k === 'f' || k === 'F') fs.toggle();
      else if (k === 'Escape' && !document.fullscreenElement) onClose();
      else return;
      e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'a' || k === 'A') inp.left = false;
      if (k === 'ArrowRight' || k === 'd' || k === 'D') inp.right = false;
    };
    const blur = () => {
      inp.left = inp.right = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [flick, shake, toggleMute, fs, onClose]);

  // Touch / mouse: drag sideways to steer, tap to flick, second finger to shake.
  const onPointerDown = (e: React.PointerEvent) => {
    synthRef.current.unlock();
    const inp = input.current;
    if (inp.touch) {
      shake();
      return;
    }
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    inp.touch = { id: e.pointerId, x0: e.clientX, t0: performance.now(), steer: 0, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const t = input.current.touch;
    if (!t || t.id !== e.pointerId) return;
    const dx = e.clientX - t.x0;
    if (Math.abs(dx) > 10) t.moved = true;
    const span = Math.max(50, Math.min(window.innerWidth * 0.14, 160));
    t.steer = clamp(dx / span, -1, 1);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const inp = input.current;
    const t = inp.touch;
    if (!t || t.id !== e.pointerId) return;
    if (!t.moved && performance.now() - t.t0 < 350) flick();
    inp.touch = null;
  };

  const best = gameRef.current?.best ?? store.num('oura-unlock.game.best');

  return (
    <div ref={rootRef} className="fixed inset-0 z-[80] overflow-hidden bg-black text-white select-none" role="dialog" aria-label={`링 게임 ${GAME_NAME}`}>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 size-full touch-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        aria-label="게임 화면. 왼쪽·오른쪽으로 끌어 조종, 탭해서 펄스"
      />

      {/* Top bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 px-4 pt-[max(16px,env(safe-area-inset-top))] sm:px-6 sm:pt-5 [&>*]:pointer-events-auto">
        <div className="flex min-w-0 items-center gap-2">
          <CloseButton onClose={onClose} />
          <SuspendChip bridge={bridge} label="게임 중 · 모드 동작 일시정지" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <IconButton label={muted ? '소리 켜기' : '소리 끄기'} onClick={toggleMute} pressed={!muted}>
            {muted ? <IconVolumeOff className="size-[18px]" /> : <IconVolumeFull className="size-[18px]" />}
          </IconButton>
          <IconButton label="링 조종 설정" onClick={() => setSettingsOpen((o) => !o)} pressed={settingsOpen}>
            <IconSettingsSliderThree className="size-[18px]" />
          </IconButton>
          <FullscreenButton fs={fs} />
        </div>
      </div>

      {settingsOpen && <TiltSettingsPanel tilt={tiltRef.current} onClose={() => setSettingsOpen(false)} />}

      <TiltIndicator tilt={tiltRef.current} input={input} lastGesture={lastGesture} />
      <DevPanel bridge={bridge} />

      {phase === 'title' && (
        <TitleCard best={best} onStart={flick} onCalibrate={() => setSettingsOpen(true)} />
      )}
      {phase === 'over' && result && <OverCard result={result} onRestart={flick} />}
    </div>
  );
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const HOW = [
  { icon: 'tilt' as const, title: '기울이기', sub: '조종', body: '기울인 만큼 부드럽게 흘러가요' },
  { icon: 'flick' as const, title: '튕기기', sub: '빛 펄스', body: '가시를 정화하고 꽃을 피워요' },
  { icon: 'shake' as const, title: '흔들기', sub: '고요', body: '시간이 느려지고 가시가 사라져요' },
];

const CARD = 'rounded-[20px] border border-white/10 bg-black/40 backdrop-blur-xl';

function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center overflow-y-auto bg-[radial-gradient(ellipse_60%_55%_at_50%_50%,rgba(0,0,0,0.55),rgba(0,0,0,0))] px-4 py-20 break-keep animate-in fade-in duration-500">
      <div className="pointer-events-auto flex w-full max-w-[760px] flex-col items-center text-center">{children}</div>
    </div>
  );
}

function TitleCard({ best, onStart, onCalibrate }: { best: number; onStart: () => void; onCalibrate: () => void }) {
  return (
    <Overlay>
      <p className="text-xs font-semibold tracking-[0.28em] text-teal/80">OURA UNLOCK · RING GAME</p>
      <h1 className="mt-3 bg-[linear-gradient(180deg,#ffffff,#cfe6e2_55%,#94bbb6)] bg-clip-text text-[52px] leading-[1.05] font-bold tracking-tight text-transparent sm:text-[76px]">
        {GAME_NAME}
      </h1>
      <p className="mt-2 text-sm font-medium tracking-[0.4em] text-white/50">LUMEN TIDE</p>
      <p className="mt-5 max-w-[30em] text-[15px] leading-relaxed text-white/75 sm:text-base">
        링을 기울여 밤의 빛 물결을 따라 흐르세요. 물결 안에 머물수록 점수가 커지고, {ROUND}초 뒤 새벽이 와요.
      </p>
      <ul className="mt-7 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3">
        {HOW.map((h) => (
          <li key={h.icon} className={cn(CARD, 'flex items-center gap-4 px-4 py-3.5 text-left sm:flex-col sm:items-center sm:gap-2 sm:px-4 sm:py-5 sm:text-center')}>
            <GestureIcon kind={h.icon} className="size-11 shrink-0 text-teal sm:size-14" />
            <span className="flex flex-col gap-0.5">
              <span className="text-base font-semibold">
                {h.title} <span className="text-teal">· {h.sub}</span>
              </span>
              <span className="text-[13px] text-white/60">{h.body}</span>
            </span>
          </li>
        ))}
      </ul>
      <button
        onClick={onStart}
        className="mt-8 inline-flex h-14 items-center gap-3 rounded-full bg-primary px-8 text-lg font-semibold shadow-[0_0_40px_rgba(148,187,182,0.35)] transition-[background-color,transform] duration-150 hover:bg-[#62897f] active:scale-[0.97] motion-safe:animate-[pulse-soft_2.4s_ease-in-out_infinite]"
      >
        <GestureIcon kind="flick" className="size-7" />
        손가락을 튕겨 시작
      </button>
      <p className="mt-3 text-xs text-white/45">
        키보드: ←/→ 조종 · 스페이스 펄스 · S 고요 &nbsp;|&nbsp; 터치: 끌어서 조종 · 탭 펄스
      </p>
      <div className="mt-5 flex items-center gap-3 text-sm text-white/60">
        {best > 0 && <span>최고 기록 <strong className="font-semibold text-white tabular-nums">{best.toLocaleString('ko-KR')}</strong></span>}
        <button onClick={onCalibrate} className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs text-white/75 hover:bg-white/5">
          <IconTarget2 className="size-3.5" /> 링 보정
        </button>
      </div>
    </Overlay>
  );
}

function OverCard({ result, onRestart }: { result: RoundResult; onRestart: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), 1100);
    return () => clearTimeout(t);
  }, []);
  const stats = [
    { label: '빛 조각', value: result.motes },
    { label: '정화한 가시', value: result.purified },
    { label: '피운 꽃', value: result.blooms },
    { label: '최고 흐름', value: `×${result.maxFlow}` },
  ];
  return (
    <Overlay>
      <p className={cn('text-sm font-semibold tracking-[0.2em]', result.dawn ? 'text-[#f4e7c1]' : 'text-teal/80')}>
        {result.dawn ? 'DAWN · 완주' : 'NIGHT · 게임 오버'}
      </p>
      <h2 className="mt-2 text-[34px] font-bold sm:text-5xl">{result.dawn ? '새벽이 밝았어요' : '빛이 모두 꺼졌어요'}</h2>
      <div className="mt-6 flex flex-col items-center">
        <span className="text-xs font-medium text-white/50">점수</span>
        <span className="text-[64px] leading-none font-bold tabular-nums sm:text-[88px] animate-in zoom-in-75 duration-500">
          {result.score.toLocaleString('ko-KR')}
        </span>
        {result.newBest ? (
          <span className="mt-3 rounded-full bg-[#f4e7c1] px-3 py-1 text-xs font-bold text-black animate-in fade-in slide-in-from-bottom-2 delay-300 duration-500 fill-mode-both">
            최고 기록 갱신!
          </span>
        ) : (
          <span className="mt-3 text-sm text-white/55">
            최고 기록 <strong className="text-white tabular-nums">{result.best.toLocaleString('ko-KR')}</strong>
          </span>
        )}
      </div>
      <ul className="mt-7 grid w-full max-w-[560px] grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map((s) => (
          <li key={s.label} className={cn(CARD, 'flex flex-col gap-1 px-3 py-3')}>
            <span className="text-xl font-semibold tabular-nums">{s.value}</span>
            <span className="text-xs text-white/55">{s.label}</span>
          </li>
        ))}
      </ul>
      <button
        onClick={onRestart}
        disabled={!armed}
        className="mt-8 inline-flex h-14 items-center gap-3 rounded-full bg-primary px-8 text-lg font-semibold shadow-[0_0_40px_rgba(148,187,182,0.35)] transition-[background-color,transform,opacity] duration-300 hover:bg-[#62897f] active:scale-[0.97] disabled:opacity-40"
      >
        <GestureIcon kind="flick" className="size-7" />
        다시 하기
      </button>
      <p className="mt-3 text-xs text-white/45">손가락을 튕기거나 스페이스</p>
    </Overlay>
  );
}

/** Corner widget: live tilt angle + input source, so viewers see the ring driving. */
function TiltIndicator({ tilt, input, lastGesture }: { tilt: TiltReader; input: React.RefObject<{ source: Source; steer: number }>; lastGesture: { id: GestureId; n: number } | null }) {
  const dial = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const deg = useRef<HTMLSpanElement>(null);
  const src = useRef<HTMLSpanElement>(null);
  const [flash, setFlash] = useState<{ id: GestureId; n: number } | null>(null);
  useEffect(() => {
    if (!lastGesture) return;
    setFlash(lastGesture);
    const t = setTimeout(() => setFlash(null), 1200);
    return () => clearTimeout(t);
  }, [lastGesture]);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const inp = input.current;
      if (!inp) return;
      const angle = inp.source === 'ring' ? tilt.angle : inp.steer * tilt.settings.range;
      if (dial.current) dial.current.style.transform = `rotate(${clamp(angle, -70, 70)}deg)`;
      if (bar.current) {
        const s = clamp(inp.steer, -1, 1);
        bar.current.style.left = s < 0 ? `${50 + s * 50}%` : '50%';
        bar.current.style.width = `${Math.abs(s) * 50}%`;
      }
      const r = Math.round(angle);
      if (deg.current) deg.current.textContent = `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}°`;
      if (src.current) src.current.textContent = inp.source === 'touch' ? '터치' : inp.source === 'keys' ? '키보드' : '링 기울기';
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [tilt, input]);
  return (
    <div className="pointer-events-none absolute bottom-[max(16px,env(safe-area-inset-bottom))] left-4 flex items-center gap-3 rounded-[18px] border border-white/10 bg-black/45 py-2.5 pr-4 pl-2.5 backdrop-blur-md sm:bottom-5 sm:left-6" aria-hidden>
      <div className="relative grid size-11 place-items-center rounded-full border border-white/15">
        <div ref={dial} className="absolute inset-[5px] will-change-transform">
          <span className="absolute top-1/2 left-0 h-[2px] w-full -translate-y-1/2 rounded-full bg-teal shadow-[0_0_8px_var(--teal)]" />
          <span className="absolute top-[3px] left-1/2 size-[5px] -translate-x-1/2 rounded-full bg-white" />
        </div>
      </div>
      <div className="flex w-[92px] flex-col gap-1">
        <span className="flex items-baseline justify-between gap-2">
          <span ref={src} className="text-[11px] font-medium text-white/55">링 기울기</span>
          <span ref={deg} className="text-sm font-semibold tabular-nums">+0°</span>
        </span>
        <span className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/10">
          <span ref={bar} className="absolute top-0 h-full rounded-full bg-teal" />
          <span className="absolute top-0 left-1/2 h-full w-px bg-white/40" />
        </span>
      </div>
      {flash && (
        <span key={flash.n} className="absolute -top-9 left-0 flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-xs font-semibold whitespace-nowrap text-white shadow-[0_0_24px_rgba(148,187,182,0.45)] animate-in fade-in slide-in-from-bottom-1 duration-200">
          <GestureIcon kind={flash.id} className="size-4" />
          {GESTURES[flash.id].label}
        </span>
      )}
    </div>
  );
}

function TiltSettingsPanel({ tilt, onClose }: { tilt: TiltReader; onClose: () => void }) {
  const [s, setS] = useState(tilt.settings);
  const [calib, setCalib] = useState<'idle' | 'busy' | 'ok' | 'fail'>('idle');
  const live = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (live.current)
        live.current.textContent = tilt.live ? `좌우 ${tilt.roll.toFixed(0)}° · 앞뒤 ${tilt.pitch.toFixed(0)}°` : '링 샘플 없음';
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [tilt]);
  const patch = (p: Partial<typeof s>) => {
    tilt.set(p);
    setS(tilt.settings);
  };
  const calibrate = async () => {
    setCalib('busy');
    const ok = await tilt.calibrate(1000);
    setS(tilt.settings);
    setCalib(ok ? 'ok' : 'fail');
  };
  const seg = (on: boolean) =>
    cn('h-8 flex-1 rounded-full px-3 text-xs font-medium transition-colors', on ? 'bg-primary text-white' : 'text-white/60 hover:bg-white/5');
  return (
    <div className="absolute top-[calc(max(16px,env(safe-area-inset-top))+52px)] right-4 z-10 w-[300px] max-w-[calc(100vw-32px)] rounded-[20px] border border-white/10 bg-[#0e0e0e]/95 p-4 text-sm shadow-2xl backdrop-blur-xl animate-in fade-in slide-in-from-top-2 duration-200 sm:right-6">
      <div className="flex items-center justify-between">
        <strong className="text-base font-semibold">링 조종 설정</strong>
        <button onClick={onClose} className="text-xs text-white/50 hover:text-white">닫기</button>
      </div>
      <p ref={live} className="mt-1 text-xs text-white/45 tabular-nums" />
      <div className="mt-4 flex flex-col gap-3">
        <div>
          <span className="text-xs text-white/55">조종 축</span>
          <div className="mt-1.5 flex gap-1 rounded-full bg-white/5 p-[3px]">
            <button className={seg(s.axis === 'roll')} onClick={() => patch({ axis: 'roll' })}>좌우 (roll)</button>
            <button className={seg(s.axis === 'pitch')} onClick={() => patch({ axis: 'pitch' })}>앞뒤 (pitch)</button>
          </div>
        </div>
        <div>
          <span className="text-xs text-white/55">최대 각도</span>
          <div className="mt-1.5 flex gap-1 rounded-full bg-white/5 p-[3px]">
            {[10, 15, 20, 30].map((r) => (
              <button key={r} className={seg(s.range === r)} onClick={() => patch({ range: r })}>{r}°</button>
            ))}
          </div>
        </div>
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <span>방향 반대로</span>
          <input type="checkbox" checked={s.invert} onChange={(e) => patch({ invert: e.target.checked })} className="size-4 accent-[#567b73]" />
        </label>
        <button
          onClick={calibrate}
          disabled={calib === 'busy'}
          className="mt-1 inline-flex h-10 items-center justify-center gap-2 rounded-full border border-teal/50 text-teal transition-colors hover:bg-teal/15 disabled:opacity-60"
        >
          <IconTarget2 className="size-4" />
          {calib === 'busy' ? '1초간 가만히…' : '보정 (지금 자세를 가운데로)'}
        </button>
        {tilt.labCalibrated && s.axis === 'roll' && <p className="text-xs text-white/45">좌우는 센서 랩 보정을 쓰고 있어요.</p>}
        {calib === 'ok' && <p className="text-xs text-teal">보정했어요. 기준 {s.offsetRoll.toFixed(0)}° / {s.offsetPitch.toFixed(0)}°</p>}
        {calib === 'fail' && <p className="text-xs text-destructive-foreground">링 샘플이 없어서 보정하지 못했어요.</p>}
      </div>
    </div>
  );
}

/** Collapsible virtual-ring controls so the game can be demoed without a ring. */
function DevPanel({ bridge }: { bridge: Bridge }) {
  const [open, setOpen] = useState(() => store.num(DEV_KEY) === 1);
  const { mockMotions, send, connected, status } = bridge;
  const mock = status?.kind === 'mock';
  const toggle = () => {
    setOpen((o) => {
      store.set(DEV_KEY, o ? '0' : '1');
      return !o;
    });
  };
  const motions = mockMotions.length ? mockMotions : ['tilt_left', 'tilt_right', 'flick', 'shake'];
  return (
    <div className="absolute right-4 bottom-[max(16px,env(safe-area-inset-bottom))] flex flex-col items-end gap-2 sm:right-6 sm:bottom-5">
      {open && (
        <div className="flex w-[228px] flex-col gap-2 rounded-[18px] max-sm:mb-10 border border-white/10 bg-black/55 p-3 backdrop-blur-md animate-in fade-in slide-in-from-bottom-1 duration-150">
          <span className="text-[11px] text-white/50">
            {!connected ? '브리지 연결 안 됨' : mock ? '가상 링 동작 재생 (mock.play)' : '실제 링 사용 중 · 가상 동작 불가'}
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {motions.map((m) => (
              <button
                key={m}
                disabled={!connected || !mock}
                onClick={() => send({ type: 'mock.play', motion: m })}
                className="h-8 rounded-full border border-teal/40 text-xs font-medium text-teal transition-colors hover:bg-teal/15 disabled:opacity-35"
              >
                {MOTION_LABEL[m] ?? m}
              </button>
            ))}
          </div>
        </div>
      )}
      <button onClick={toggle} aria-expanded={open} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/[0.06] px-3 text-xs text-white/60 backdrop-blur-md hover:text-white">
        가상 링 <IconChevronBottom className={cn('size-3.5 transition-transform', open ? '' : 'rotate-180')} />
      </button>
    </div>
  );
}
