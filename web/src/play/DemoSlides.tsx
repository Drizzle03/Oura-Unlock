import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconChevronLeft, IconChevronRight } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { GESTURES, type GestureId } from '../../../shared/protocol.ts';
import type { Bridge } from '../bridge';
import { A } from '../ui/assets';
import { Logo } from '../ui/kit';
import { cn } from '@/lib/utils';
import { CloseButton, FullscreenButton, IconButton, SuspendChip, useBodyLock, useFullscreen, useGestures, useSuspendActions } from './common';
import { GestureIcon } from './icons';
import { GAME_NAME } from './RingGame';
import { TiltReader } from './tilt';

const ringPng = A.ringPng;

const NAV_COOLDOWN = 450;
const LIVE_INDEX = 4;

interface SlideProps {
  bridge: Bridge;
  openGame: () => void;
  lastGesture: { id: GestureId; t: number } | null;
}

const SLIDES: { id: string; title: string; render: (p: SlideProps) => React.ReactNode }[] = [
  { id: 'title', title: '표지', render: () => <TitleSlide /> },
  { id: 'problem', title: '문제', render: () => <ProblemSlide /> },
  { id: 'idea', title: '아이디어', render: () => <IdeaSlide /> },
  { id: 'how', title: '작동 방식', render: () => <HowSlide /> },
  { id: 'live', title: '라이브 데모', render: (p) => <LiveSlide {...p} /> },
  { id: 'thanks', title: '감사합니다', render: () => <ThanksSlide /> },
];

type Toast = { n: number; gesture: GestureId; note: string; dir: -1 | 0 | 1 };

/** Built-in 16:9 deck about Oura Unlock, driven by ring gestures. */
export function DemoSlides({ bridge, onClose, openGame }: { bridge: Bridge; onClose: () => void; openGame: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(rootRef);
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState<{ index: number; key: number } | null>(null);
  const [dir, setDir] = useState(1);
  const [toast, setToast] = useState<Toast | null>(null);
  const [lastGesture, setLastGesture] = useState<{ id: GestureId; t: number } | null>(null);
  const [chrome, setChrome] = useState(true);
  /** Screen blanked (flick or B), like PowerPoint's black screen. */
  const [blank, setBlank] = useState(false);
  const lastNav = useRef(0);
  const indexRef = useRef(0);
  const seq = useRef(0);
  const stage = useStageSize();

  useBodyLock();
  useSuspendActions(bridge);

  const go = useCallback((to: number) => {
    const from = indexRef.current;
    const next = Math.max(0, Math.min(SLIDES.length - 1, to));
    if (next === from) return false;
    indexRef.current = next;
    setDir(next > from ? 1 : -1);
    setLeaving({ index: from, key: ++seq.current });
    setIndex(next);
    return true;
  }, []);
  const step = useCallback((d: 1 | -1) => go(indexRef.current + d), [go]);

  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLeaving(null), 320);
    return () => clearTimeout(t);
  }, [leaving]);

  useGestures(bridge, (g) => {
    setLastGesture({ id: g, t: Date.now() });
    const now = performance.now();
    // A flick blanks / unblanks the screen.
    if (g === 'flick') {
      setBlank((b) => !b);
      return;
    }
    // Swipe left = turn the page forward (like the PPT template). Tilts arrive as swipes too
    // (the bridge turns each tilt into a swipe the same way), so they aren't read here.
    const d: -1 | 0 | 1 = g === 'swipe_right' ? -1 : g === 'swipe_left' ? 1 : 0;
    if (g === 'tilt_left' || g === 'tilt_right') return;
    let note = '';
    if (d !== 0) {
      if (blank) setBlank(false);
      if (now - lastNav.current < NAV_COOLDOWN) return;
      lastNav.current = now;
      const moved = step(d);
      note = moved ? (d > 0 ? '다음 슬라이드' : '이전 슬라이드') : d > 0 ? '마지막 슬라이드예요' : '첫 슬라이드예요';
    } else if (indexRef.current === LIVE_INDEX) return; // the live slide shows it itself
    else note = '제스처 인식';
    setToast({ n: ++seq.current, gesture: g, note, dir: d });
  });

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1750);
    return () => clearTimeout(t);
  }, [toast]);

  // Keyboard
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const k = e.key;
      if (['ArrowRight', ' ', 'PageDown', 'Enter'].includes(k)) step(1);
      else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(k)) step(-1);
      else if (k === 'Home') go(0);
      else if (k === 'End') go(SLIDES.length - 1);
      else if (k === 'f' || k === 'F') fs.toggle();
      else if (k === 'b' || k === 'B' || k === '.') setBlank((b) => !b);
      else if (k === 'Escape' && !document.fullscreenElement) onClose();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [step, go, fs, onClose]);

  // Chrome (close / fullscreen) hides when the pointer is idle, so it never ends up on camera.
  useEffect(() => {
    let t = window.setTimeout(() => setChrome(false), 2500);
    const wake = () => {
      setChrome(true);
      clearTimeout(t);
      t = window.setTimeout(() => setChrome(false), 2500);
    };
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
    };
  }, []);

  const onStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    const r = e.currentTarget.getBoundingClientRect();
    step(e.clientX - r.left < r.width * 0.3 ? -1 : 1);
  };

  const props: SlideProps = { bridge, openGame, lastGesture };

  return (
    <div ref={rootRef} className="fixed inset-0 z-[80] overflow-hidden bg-black break-keep text-white select-none" role="dialog" aria-label="데모 발표" aria-roledescription="프레젠테이션">
      <div
        onClick={onStageClick}
        className="@container absolute top-1/2 left-1/2 overflow-hidden bg-black"
        style={{ width: stage.w, height: stage.h, transform: `translate(-50%, -50%) scale(${stage.scale})` }}
      >
        <Backdrop index={index} />
        {leaving && (
          <div key={`l${leaving.key}`} className="absolute inset-0 slide-leave" style={{ '--dir': dir } as React.CSSProperties} aria-hidden>
            {SLIDES[leaving.index].render(props)}
          </div>
        )}
        <section
          key={`s${index}`}
          className="absolute inset-0 slide-enter"
          style={{ '--dir': dir } as React.CSSProperties}
          aria-roledescription="슬라이드"
          aria-label={`${index + 1} / ${SLIDES.length}: ${SLIDES[index].title}`}
        >
          {SLIDES[index].render(props)}
        </section>

        {/* Progress */}
        <div className="absolute inset-x-0 bottom-[44px] flex items-center justify-center gap-3" aria-hidden>
          {SLIDES.map((s, i) => (
            <span key={s.id} className={cn('h-[8px] rounded-full transition-all duration-300', i === index ? 'w-[40px] bg-teal' : 'w-[8px] bg-white/25')} />
          ))}
        </div>
        <span className="absolute right-[64px] bottom-[36px] text-[22px] font-medium text-white/45 tabular-nums" aria-hidden>
          {String(index + 1).padStart(2, '0')} <span className="text-white/25">/ {String(SLIDES.length).padStart(2, '0')}</span>
        </span>
        <span className={cn('absolute bottom-[38px] left-[64px] origin-left scale-[1.1] transition-opacity duration-300', index === 0 ? 'opacity-0' : 'opacity-60')} aria-hidden>
          <Logo />
        </span>

        {toast && <GestureToast key={toast.n} toast={toast} />}

        {/* Blank screen (flick / B): everything hidden until the next flick, swipe or B. */}
        <div className={cn('absolute inset-0 z-10 flex items-end justify-center bg-black pb-[48px] transition-opacity duration-300', blank ? 'opacity-100' : 'pointer-events-none opacity-0')} aria-hidden={!blank}>
          <span className="text-[18px] text-white/20">다시 튕기면 화면이 돌아와요</span>
        </div>
      </div>

      {/* Chrome, outside the scaled stage */}
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 px-4 pt-[max(16px,env(safe-area-inset-top))] transition-opacity duration-300 sm:px-6 sm:pt-5',
          chrome ? 'opacity-100 [&>*]:pointer-events-auto' : 'opacity-0',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <CloseButton onClose={onClose} />
          <SuspendChip bridge={bridge} label="발표 중 · 모드 동작 일시정지" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <IconButton label="이전 슬라이드" onClick={() => step(-1)}>
            <IconChevronLeft className="size-5" />
          </IconButton>
          <IconButton label="다음 슬라이드" onClick={() => step(1)}>
            <IconChevronRight className="size-5" />
          </IconButton>
          <FullscreenButton fs={fs} />
        </div>
      </div>
    </div>
  );
}

/** Logical stage: 1600×900 in landscape; 900 wide and taller in portrait so text stays readable on a phone. */
function useStageSize() {
  const calc = () => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw >= vh * 0.9) {
      const scale = Math.min(vw / 1600, vh / 900);
      return { w: 1600, h: 900, scale };
    }
    const h = Math.round(Math.min(1950, Math.max(1200, (900 * vh) / vw)));
    return { w: 900, h, scale: Math.min(vw / 900, vh / h) };
  };
  const [s, setS] = useState(calc);
  useLayoutEffect(() => {
    const on = () => setS(calc());
    window.addEventListener('resize', on);
    document.addEventListener('fullscreenchange', on);
    return () => {
      window.removeEventListener('resize', on);
      document.removeEventListener('fullscreenchange', on);
    };
  }, []);
  return s;
}

function GestureToast({ toast }: { toast: Toast }) {
  const arrow = toast.dir > 0 ? '→' : toast.dir < 0 ? '←' : '';
  return (
    <div className="pointer-events-none absolute bottom-[96px] left-1/2 flex items-center gap-4 rounded-full border border-teal/40 bg-[#0d1716]/90 py-3 pr-8 pl-3.5 shadow-[0_0_48px_rgba(148,187,182,0.3)] backdrop-blur-xl gesture-toast" role="status">
      <span className="grid size-[52px] place-items-center rounded-full bg-primary">
        <GestureIcon kind={toast.gesture} className="size-[36px] text-white" />
      </span>
      <span className="flex flex-col">
        <span className="text-[26px] leading-tight font-bold whitespace-nowrap">
          {toast.dir < 0 && <span className="mr-3 text-teal">{arrow}</span>}
          {GESTURES[toast.gesture].label}
          {toast.dir > 0 && <span className="ml-3 text-teal">{arrow}</span>}
        </span>
        <span className="text-[17px] whitespace-nowrap text-white/60">링 제스처 · {toast.note}</span>
      </span>
    </div>
  );
}

function Backdrop({ index }: { index: number }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div
        className="absolute inset-0 transition-[background-position] duration-700"
        style={{
          background: `radial-gradient(120% 75% at ${30 + index * 8}% -10%, #1c3532 0%, rgba(28,53,50,0.35) 45%, rgba(0,0,0,0) 75%)`,
        }}
      />
      <svg className="absolute inset-0 size-full opacity-[0.08]" preserveAspectRatio="none" viewBox="0 0 1600 900">
        {Array.from({ length: 9 }, (_, i) => (
          <path
            key={i}
            d={`M0 ${560 + i * 48} C 300 ${520 + i * 44 - index * 6}, 700 ${640 + i * 40}, 1000 ${580 + i * 46} S 1450 ${520 + i * 50}, 1600 ${560 + i * 44}`}
            fill="none"
            stroke="#94bbb6"
            strokeWidth="1.5"
            className="transition-all duration-700"
          />
        ))}
      </svg>
    </div>
  );
}

// ── Slide layouts ───────────────────────────────────────────────────────────

const PAD = 'absolute inset-0 flex flex-col px-[72px] pt-[110px] pb-[130px] @5xl:px-[120px] @5xl:pt-[100px]';
const EYEBROW = 'text-[24px] font-semibold tracking-[0.22em] text-teal';
const H1 = 'mt-5 text-[64px] leading-[1.12] font-bold tracking-tight @5xl:text-[80px]';
const LEAD = 'mt-6 max-w-[30em] text-[30px] leading-[1.5] text-white/65';
const CARD = 'rounded-[28px] border border-white/10 bg-white/[0.05]';

function GlowRing({ size = 520 }: { size?: number }) {
  return (
    <div className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }} aria-hidden>
      <div className="absolute inset-[6%] rounded-full bg-[radial-gradient(circle,rgba(148,187,182,0.35),rgba(148,187,182,0)_65%)]" />
      <div className="absolute inset-0 orbit rounded-full border border-teal/25">
        <span className="absolute top-[-6px] left-1/2 size-[12px] -translate-x-1/2 rounded-full bg-teal shadow-[0_0_20px_var(--teal)]" />
      </div>
      <div className="absolute inset-[12%] orbit rounded-full border border-white/10 [animation-direction:reverse] [animation-duration:26s]">
        <span className="absolute bottom-[-4px] left-1/2 size-[8px] -translate-x-1/2 rounded-full bg-[#f4e7c1] shadow-[0_0_16px_#f4e7c1]" />
      </div>
      <img src={ringPng} alt="" className="relative w-[58%] object-contain drop-shadow-[0_30px_60px_rgba(0,0,0,0.6)]" />
    </div>
  );
}

function TitleSlide() {
  return (
    <div className={cn(PAD, 'justify-center gap-10 @5xl:flex-row @5xl:items-center @5xl:justify-between')}>
      <div className="flex flex-col">
        <p className={EYEBROW}>TEAM DEMO</p>
        <span className="mt-8 block h-[62px] origin-top-left scale-[3]">
          <Logo />
        </span>
        <h1 className="mt-10 text-[72px] leading-[1.1] font-bold tracking-tight @5xl:text-[88px]">
          서랍 속 링을,
          <br />
          <span className="bg-[linear-gradient(90deg,#ffffff,#94bbb6)] bg-clip-text text-transparent">손끝의 리모컨으로</span>
        </h1>
        <p className={LEAD}>Oura Ring 5를 맥의 제스처 컨트롤러로 바꾸는 프로토타입</p>
      </div>
      <div className="self-center @5xl:-mr-10">
        <GlowRing size={500} />
      </div>
      <p className="absolute right-[64px] bottom-[96px] hidden items-center gap-3 text-[22px] text-white/45 @5xl:flex">
        <GestureIcon kind="swipe_left" className="size-[34px] text-teal" /> 손을 왼쪽으로 넘기면 다음 장
      </p>
    </div>
  );
}

function ProblemSlide() {
  const metrics = [
    { k: '수면 점수', v: '82', u: '점' },
    { k: '안정 심박', v: '58', u: 'bpm' },
    { k: '오늘 걸음', v: '6,240', u: '보' },
  ];
  return (
    <div className={PAD}>
      <p className={EYEBROW}>문제</p>
      <h1 className={H1}>링은 지금, 재기만 해요</h1>
      <p className={LEAD}>하루 종일 손가락 위에 있는 정밀한 센서. 하지만 할 수 있는 일은 ‘측정’뿐이고, 새 링을 사면 구형 링은 서랍 속으로 들어가요.</p>
      <div className="mt-auto grid grid-cols-1 gap-6 @5xl:grid-cols-3">
        {metrics.map((m) => (
          <div key={m.k} className={cn(CARD, 'flex flex-col gap-2 px-9 py-8')}>
            <span className="text-[24px] text-white/50">{m.k}</span>
            <span className="text-[64px] leading-none font-bold tabular-nums">
              {m.v}
              <span className="ml-2 text-[28px] font-medium text-white/45">{m.u}</span>
            </span>
            <span className="mt-2 inline-flex w-fit items-center gap-2 rounded-full bg-white/[0.06] px-4 py-1.5 text-[20px] text-white/55">
              <span className="size-2 rounded-full bg-white/40" /> 읽기 전용
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function IdeaSlide() {
  const rows = [
    { g: 'swipe_left' as const, what: '손 넘기기', to: '슬라이드 넘기기' },
    { g: 'flick' as const, what: '손가락 튕기기', to: '화면 가리기 · 재생' },
    { g: 'shake' as const, what: '손 흔들기', to: '무엇이든 · AI로 만들기' },
  ];
  return (
    <div className={cn(PAD, 'gap-12 @5xl:flex-row @5xl:items-center')}>
      <div className="flex flex-col @5xl:w-[44%]">
        <p className={EYEBROW}>아이디어</p>
        <h1 className={H1}>
          링의 잠금을
          <br />
          풀다
        </h1>
        <p className={LEAD}>링의 가속도 센서를 그대로 읽어서, 손짓 하나를 맥의 동작으로 바꿔요.</p>
      </div>
      <ul className="flex flex-1 flex-col gap-5">
        {rows.map((r) => (
          <li key={r.g} className={cn(CARD, 'flex items-center gap-7 px-8 py-7')}>
            <span className="grid size-[92px] shrink-0 place-items-center rounded-full bg-primary/30 text-teal">
              <GestureIcon kind={r.g} className="size-[64px]" />
            </span>
            <span className="text-[34px] font-semibold whitespace-nowrap">{r.what}</span>
            <span className="text-[34px] text-teal">→</span>
            <span className="text-[30px] text-white/75">{r.to}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HowSlide() {
  const nodes = [
    { t: 'Oura Ring 5', s: 'BLE · 가속도 50Hz', ring: true },
    { t: '맥 브리지', s: '제스처 인식' },
    { t: '모드 엔진', s: '권한 승인 · 샌드박스', ai: true },
    { t: '맥 동작', s: '키 · 미디어 · 앱' },
  ];
  return (
    <div className={PAD}>
      <p className={EYEBROW}>작동 방식</p>
      <h1 className={H1}>링 → 맥 브리지 → 모드</h1>
      <p className={LEAD}>링의 움직임을 맥이 읽고, 내가 승인한 모드만 맥을 움직여요.</p>
      <div className="mt-auto flex flex-col items-stretch gap-0 @5xl:flex-row @5xl:items-center">
        {nodes.map((n, i) => (
          <div key={n.t} className="flex flex-col items-stretch @5xl:flex-1 @5xl:flex-row @5xl:items-center">
            <div className={cn(CARD, 'relative flex flex-col items-center gap-3 px-6 py-8 text-center @5xl:min-h-[236px] @5xl:flex-1 @5xl:justify-center', n.ring && 'border-teal/40 bg-primary/15')}>
              {n.ring ? <img src={ringPng} alt="" className="h-[74px] object-contain" /> : <span className="grid size-[64px] place-items-center rounded-2xl bg-white/[0.07] text-[28px] font-bold text-teal">{i + 1}</span>}
              <span className="text-[34px] font-semibold">{n.t}</span>
              <span className="text-[24px] text-white/55">{n.s}</span>
              {n.ai && (
                <span className="absolute -bottom-[26px] left-1/2 -translate-x-1/2 rounded-full border border-teal/40 bg-[#0d1716] px-5 py-2 text-[20px] whitespace-nowrap text-teal">
                  ✦ AI가 모드를 만들어요
                </span>
              )}
            </div>
            {i < nodes.length - 1 && (
              <div className="relative mx-auto h-[56px] w-[3px] bg-white/12 @5xl:mx-0 @5xl:h-[3px] @5xl:w-[64px]">
                <span className="absolute top-1/2 hidden size-[12px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-teal shadow-[0_0_14px_var(--teal)] flow-dot @5xl:block" style={{ animationDelay: `${i * 0.5}s` }} />
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-[64px] flex flex-wrap gap-4 text-[22px] text-white/60">
        {['테스트 모드 기본값', '모드별 권한 승인', '스크립트 샌드박스'].map((x) => (
          <span key={x} className="inline-flex items-center gap-3 rounded-full bg-white/[0.06] px-5 py-2.5">
            <span className="size-2.5 rounded-full bg-teal" /> {x}
          </span>
        ))}
      </div>
    </div>
  );
}

function LiveSlide({ bridge, openGame, lastGesture }: SlideProps) {
  const { status, connected } = bridge;
  const tiltRef = useRef<TiltReader | null>(null);
  if (!tiltRef.current) tiltRef.current = new TiltReader(bridge.samples, bridge.gestureConfigRef);
  const dial = useRef<HTMLDivElement>(null);
  const deg = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const tilt = tiltRef.current!;
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      tilt.update();
      const a = Math.max(-70, Math.min(70, tilt.angle));
      if (dial.current) dial.current.style.transform = `rotate(${a}deg)`;
      const r = Math.round(a);
      if (deg.current) deg.current.textContent = tilt.live ? `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}°` : '—';
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  const recent = lastGesture && Date.now() - lastGesture.t < 4000 ? lastGesture : null;
  const src = !connected ? '연결 해제됨' : status?.kind === 'ring' ? 'Oura Ring 5 · 실시간' : '가상 링 · 실시간';
  const map = [
    { g: 'swipe_left' as const, a: '다음' },
    { g: 'swipe_right' as const, a: '이전' },
  ];
  return (
    <div className={cn(PAD, 'gap-10 @5xl:flex-row @5xl:items-center')}>
      <div className="flex flex-col @5xl:w-[46%]">
        <p className={cn(EYEBROW, 'flex items-center gap-3')}>
          <span className="size-3 animate-pulse rounded-full bg-[#e06c5a]" /> 라이브 데모
        </p>
        <h1 className={H1}>
          이 발표도
          <br />
          링으로 넘기는 중
        </h1>
        <ul className="mt-10 flex flex-col gap-3">
          {map.map((m) => (
            <li key={m.g} className="flex items-center gap-5 text-[28px]">
              <GestureIcon kind={m.g} className="size-[48px] text-teal" />
              <span>{GESTURES[m.g].label}</span>
              <span className="text-white/40">→ {m.a}</span>
            </li>
          ))}
        </ul>
        <button
          onClick={openGame}
          className="mt-10 inline-flex h-[76px] w-fit items-center gap-4 rounded-full bg-primary px-10 text-[28px] font-semibold shadow-[0_0_50px_rgba(148,187,182,0.35)] transition-transform active:scale-[0.97]"
        >
          링 게임 {GAME_NAME} 열기 →
        </button>
      </div>
      <div className={cn(CARD, 'flex flex-1 flex-col items-center gap-8 px-10 py-12')}>
        <span className="flex items-center gap-3 text-[24px] text-white/60">
          <span className={cn('size-3 rounded-full', connected ? 'bg-teal shadow-[0_0_12px_var(--teal)]' : 'bg-white/30')} />
          {src}
        </span>
        <div className="relative grid size-[300px] place-items-center rounded-full border-2 border-white/12">
          <div className="absolute inset-[18px] rounded-full bg-[radial-gradient(circle,rgba(148,187,182,0.18),transparent_70%)]" />
          <div ref={dial} className="absolute inset-[26px] will-change-transform">
            <span className="absolute top-1/2 left-0 h-[6px] w-full -translate-y-1/2 rounded-full bg-teal shadow-[0_0_24px_var(--teal)]" />
            <span className="absolute top-[6px] left-1/2 size-[16px] -translate-x-1/2 rounded-full bg-white" />
          </div>
          <span ref={deg} className="relative mt-[170px] text-[40px] font-bold tabular-nums">—</span>
        </div>
        <div className="flex h-[96px] items-center">
          {recent ? (
            <span key={recent.t} className="flex items-center gap-4 rounded-full bg-primary px-8 py-4 text-[32px] font-semibold animate-in zoom-in-90 fade-in duration-200">
              <GestureIcon kind={recent.id} className="size-[48px]" />
              {GESTURES[recent.id].label}
            </span>
          ) : (
            <span className="text-[26px] text-white/40">제스처를 기다리는 중…</span>
          )}
        </div>
      </div>
    </div>
  );
}

function ThanksSlide() {
  return (
    <div className={cn(PAD, 'items-center justify-center text-center')}>
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-40">
        <GlowRing size={760} />
      </div>
      <p className={cn(EYEBROW, 'relative')}>OURA UNLOCK</p>
      <h1 className="relative mt-6 text-[120px] leading-none font-bold tracking-tight @5xl:text-[150px]">감사합니다</h1>
      <p className="relative mt-8 text-[34px] text-white/65">질문 받을게요 — 링도 직접 껴보세요</p>
    </div>
  );
}
