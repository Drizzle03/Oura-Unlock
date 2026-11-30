/**
 * 09 리듬게임 플레이: full-screen rhythm game driven by ring gestures
 * (tilt left / flick / tilt right = lanes, shake = pause), with keyboard and
 * touch pads as the fallback. Mode actions are suspended while it is open.
 */
import { IconCrossMedium, IconVolumeFull, IconVolumeOff } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GestureId } from '../../../shared/protocol.ts';
import type { Bridge } from '../bridge';
import { A } from '../ui/assets';
import { Btn, Glyph } from '../ui/kit';
import { cn } from '@/lib/utils';
import { useBodyLock, useGestures, useSuspendActions } from './common';
import { RhythmEngine, SONG, hitLine, isWide, type InputSource, type Judge, type RhythmResult } from './rhythm';
import { Synth } from './sound';

export const RHYTHM_NAME = SONG.title;

type Phase = 'ready' | 'play' | 'paused' | 'over';

const LANES: { gesture: GestureId; label: string; keys: string[] }[] = [
  { gesture: 'tilt_left', label: '← 기울이기', keys: ['ArrowLeft', 'a', 'j'] },
  { gesture: 'flick', label: '튕기기', keys: ['ArrowDown', 'ArrowUp', ' ', 's', 'k'] },
  { gesture: 'tilt_right', label: '기울이기 →', keys: ['ArrowRight', 'd', 'l'] },
];

const JUDGE_TEXT: Record<Judge, string> = { perfect: 'PERFECT', great: 'GREAT', good: 'GOOD', miss: 'MISS' };

const subscribeResize = (cb: () => void) => {
  window.addEventListener('resize', cb);
  return () => window.removeEventListener('resize', cb);
};
/** PC play layout (Figma PC 06) on wide landscape viewports. */
const useWide = () => useSyncExternalStore(subscribeResize, () => isWide(window.innerWidth, window.innerHeight));

const BEST_KEY = 'oura-unlock.rhythm-best';
function readBest(): RhythmResult | null {
  try {
    const r = JSON.parse(localStorage.getItem(BEST_KEY) ?? 'null') as RhythmResult | null;
    return r && typeof r.score === 'number' ? r : null;
  } catch {
    return null;
  }
}
function saveBest(r: RhythmResult) {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(r));
  } catch {
    /* private mode */
  }
}

export function RhythmGame({ bridge, onClose }: { bridge: Bridge; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RhythmEngine | null>(null);
  const synthRef = useRef<Synth>(null as unknown as Synth);
  if (!synthRef.current) synthRef.current = new Synth();
  const progressRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>('ready');
  const [score, setScore] = useState(0);
  const [accuracy, setAccuracy] = useState(100);
  const [combo, setCombo] = useState(0);
  const [judge, setJudge] = useState<{ j: Judge; lane: number; n: number } | null>(null);
  const [pressed, setPressed] = useState<{ lane: number; n: number } | null>(null);
  const [result, setResult] = useState<RhythmResult | null>(null);
  const [muted, setMuted] = useState(synthRef.current.muted);
  const [lastSource, setLastSource] = useState<InputSource | null>(null);
  const [rate, setRate] = useState(0);
  const [best, setBest] = useState(readBest);
  const wide = useWide();
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useBodyLock();
  useSuspendActions(bridge);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const engine = new RhythmEngine(canvas, {
      synth: synthRef.current,
      onJudge: (j, lane, c, s, acc) => {
        setJudge((p) => ({ j, lane, n: (p?.n ?? 0) + 1 }));
        setCombo(c);
        setScore(s);
        setAccuracy(acc);
      },
      onProgress: (p) => {
        if (progressRef.current) progressRef.current.style.width = `${p * 100}%`;
      },
      onEnd: (r) => {
        setResult(r);
        setBest((b) => {
          if (b && b.score >= r.score) return b;
          saveBest(r);
          return r;
        });
        setPhase('over');
        synthRef.current.end(r.accuracy >= 70);
      },
    });
    engineRef.current = engine;
    const ro = new ResizeObserver(() => engine.resize());
    ro.observe(canvas);
    const synth = synthRef.current;
    return () => {
      ro.disconnect();
      engine.stop();
      synth.close();
    };
  }, []);

  const start = useCallback(() => {
    synthRef.current.unlock();
    setScore(0);
    setAccuracy(100);
    setCombo(0);
    setJudge(null);
    setResult(null);
    engineRef.current?.begin();
    setPhase('play');
  }, []);

  const togglePause = useCallback(() => {
    const e = engineRef.current;
    if (!e) return;
    if (phaseRef.current === 'play') {
      e.pause();
      setPhase('paused');
    } else if (phaseRef.current === 'paused') {
      synthRef.current.unlock();
      e.resume();
      setPhase('play');
    }
  }, []);

  const hit = useCallback((lane: 0 | 1 | 2, source: InputSource) => {
    setLastSource(source);
    setPressed({ lane, n: performance.now() });
    engineRef.current?.hit(lane, source);
  }, []);

  useGestures(bridge, (g) => {
    if (g === 'shake') return togglePause();
    const lane = LANES.findIndex((l) => l.gesture === g);
    if (lane < 0) return;
    if ((phaseRef.current === 'ready' || phaseRef.current === 'over') && g === 'flick') return start();
    hit(lane as 0 | 1 | 2, 'ring');
  });

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === 'Escape') {
        if (phaseRef.current === 'play' || phaseRef.current === 'paused') togglePause();
        else onClose();
        return e.preventDefault();
      }
      if (k === 'p') return togglePause();
      if ((k === 'Enter' || k === ' ') && (phaseRef.current === 'ready' || phaseRef.current === 'over')) {
        e.preventDefault();
        return start();
      }
      const lane = LANES.findIndex((l) => l.keys.includes(k));
      if (lane >= 0 && phaseRef.current === 'play') {
        e.preventDefault();
        hit(lane as 0 | 1 | 2, 'keys');
      }
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [hit, start, togglePause, onClose]);

  // Pad highlight fades shortly after a press.
  useEffect(() => {
    if (!pressed) return;
    const t = window.setTimeout(() => setPressed(null), 200);
    return () => clearTimeout(t);
  }, [pressed]);

  // Live sample rate, shown in the ring status card.
  const { onSamples } = bridge;
  useEffect(() => {
    let n = 0;
    const off = onSamples((s) => (n += s.length));
    const t = window.setInterval(() => {
      setRate(n);
      n = 0;
    }, 1000);
    return () => {
      off();
      clearInterval(t);
    };
  }, [onSamples]);

  // Pause when the tab is hidden.
  useEffect(() => {
    const vis = () => document.hidden && phaseRef.current === 'play' && togglePause();
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [togglePause]);

  const laneX = (lane: number) => `${(engineRef.current?.laneCenter(lane) ?? (lane + 1) / 4) * 100}%`;
  const { connected, status } = bridge;
  const ringLive = connected && (status?.state === 'streaming' || status?.state === 'connected');
  const ringTitle = !connected ? '맥 브리지 꺼짐 · 키보드로 플레이' : status?.kind === 'ring' ? '오우라링으로 플레이 중' : '가상 링 연결됨 · 키보드도 돼요';

  return (
    <div role="application" aria-label={`리듬 게임 ${SONG.title}`} className="fixed inset-0 z-[80] overflow-hidden bg-[#050909] text-white select-none animate-in fade-in duration-300">
      <canvas ref={canvasRef} className="absolute inset-0 size-full" />

      {/* HUD */}
      <div className={wide ? 'absolute inset-x-10 top-8 flex flex-col gap-4' : 'absolute inset-x-0 top-0 mx-auto flex w-full max-w-[560px] flex-col gap-3 px-6 pt-[max(60px,calc(env(safe-area-inset-top)+16px))]'}>
        <div className={cn('flex items-center', wide ? 'h-14 gap-4' : 'h-11 gap-3')}>
          <button
            onClick={phase === 'play' || phase === 'paused' ? togglePause : onClose}
            aria-label={phase === 'play' ? '일시정지' : phase === 'paused' ? '계속하기' : '닫기'}
            className={cn('grid shrink-0 place-items-center rounded-full bg-white/5 backdrop-blur transition-colors hover:bg-white/10', wide ? 'size-12' : 'size-10')}
          >
            {phase === 'play' ? (
              <span className={cn('flex justify-between', wide ? 'h-4 w-3.5' : 'h-3.5 w-3')} aria-hidden>
                <span className={cn('rounded-[1px] bg-white', wide ? 'w-[5px]' : 'w-1')} />
                <span className={cn('rounded-[1px] bg-white', wide ? 'w-[5px]' : 'w-1')} />
              </span>
            ) : phase === 'paused' ? (
              <span aria-hidden className="ml-0.5 size-0 border-y-[7px] border-l-[11px] border-y-transparent border-l-white" />
            ) : (
              <IconCrossMedium className="size-5" aria-hidden />
            )}
          </button>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className={cn('truncate', wide ? 'text-title-md' : 'text-title-sm')}>{SONG.title}</span>
            <span className="truncate text-body-sm text-tertiary">
              {SONG.level} · {SONG.bpm} BPM
            </span>
          </div>
          <div className="flex shrink-0 flex-col items-end">
            <span className={cn('tabular-nums', wide ? 'text-title-lg' : 'text-title-sm')}>{score.toLocaleString('en-US')}</span>
            <span className="text-body-sm text-mint tabular-nums">정확도 {accuracy.toFixed(1)}%</span>
          </div>
        </div>
        <div className="h-[3px] overflow-hidden rounded-[2px] bg-white/[0.08]">
          <div ref={progressRef} className="h-full w-0 rounded-[2px] bg-mint-strong" />
        </div>
      </div>

      {/* Judgement */}
      {judge && phase === 'play' && (
        <div
          key={judge.n}
          aria-live="polite"
          className={cn('pointer-events-none absolute inset-x-0 flex flex-col items-center animate-out fade-out fill-mode-forwards delay-500 duration-300', wide ? 'top-[55%]' : 'top-[52%]')}
        >
          <span className={cn('leading-none font-bold tracking-[0.08em] animate-in zoom-in-110 duration-150', wide ? 'text-[54px]' : 'text-[44px]', judge.j === 'miss' ? 'text-white/40' : 'text-[#d7f5ea]')}>
            {JUDGE_TEXT[judge.j]}
          </span>
          {combo > 1 && <span className={cn('font-medium text-teal tabular-nums', wide ? 'mt-3.5 text-[23px]' : 'mt-3 text-[19px]')}>{combo} COMBO</span>}
        </div>
      )}
      {judge && judge.j !== 'miss' && phase === 'play' && (
        <img
          key={`ring-${judge.n}`}
          src={A.hitRing}
          alt=""
          aria-hidden
          className={cn('pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 animate-out fade-out zoom-out-75 fill-mode-forwards duration-500', wide ? 'size-[168px]' : 'size-24')}
          style={{ left: laneX(judge.lane), top: `${hitLine(wide) * 100}%` }}
        />
      )}

      {/* Pads */}
      <div className="absolute inset-x-0 flex justify-center" style={{ top: `calc(${hitLine(wide) * 100}% + ${wide ? 25 : 17}px)` }}>
        <div className={cn('flex', wide ? 'gap-3' : 'gap-2')}>
          {LANES.map((l, i) => {
            const on = pressed?.lane === i;
            return (
              <button
                key={l.gesture}
                onPointerDown={(e) => {
                  e.preventDefault();
                  if (phaseRef.current === 'play') hit(i as 0 | 1 | 2, 'touch');
                }}
                aria-label={`${i + 1}번 레인 (${l.label})`}
                className={cn(
                  'flex h-14 touch-none items-center justify-center rounded-[14px] transition-colors duration-200',
                  wide ? 'text-label-md' : 'w-[72px] text-label-sm',
                  on ? 'bg-[rgb(95_212_174/0.18)] text-mint' : 'bg-white/5 text-sub',
                )}
                style={wide ? { width: `calc(100dvh * ${187 / 900} - 12px)` } : undefined}
              >
                {l.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Ring status */}
      <div className={wide ? 'absolute bottom-10 left-10 max-w-[420px]' : 'absolute inset-x-0 bottom-[max(72px,calc(env(safe-area-inset-bottom)+24px))] mx-auto w-full max-w-[560px] px-6'}>
        <div className={cn('flex items-center rounded-[20px] backdrop-blur-[15px]', wide ? 'gap-3 bg-[rgb(9_11_12/0.5)] py-3 pr-5 pl-3.5' : 'gap-2.5 bg-surface py-2.5 pr-4 pl-3')}>
          <img src={A.ringPng} alt="" aria-hidden className={cn('shrink-0 object-cover', wide ? 'size-10' : 'size-8')} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-label-md">{ringTitle}</span>
            <span className="truncate text-body-sm text-tertiary">
              {connected ? `센서 ${rate}Hz` : '← ↓ → 또는 화면 패드'}
              {lastSource && ` · 마지막 입력 ${lastSource === 'ring' ? '링' : lastSource === 'keys' ? '키보드' : '터치'}`}
            </span>
          </div>
          <button
            onClick={() => {
              synthRef.current.setMuted(!muted);
              setMuted(!muted);
            }}
            aria-label={muted ? '소리 켜기' : '소리 끄기'}
            className="-m-1 rounded-full p-1 text-white/70 hover:text-white"
          >
            {muted ? <IconVolumeOff className="size-4" /> : <IconVolumeFull className="size-4" />}
          </button>
          {ringLive ? <Glyph src={A.liveDot} size={8} /> : <span className="size-2 rounded-full bg-faint" />}
        </div>
      </div>

      {/* Best record (PC frame only). */}
      {wide && (
        <div className="absolute right-10 bottom-10 flex flex-col gap-1 rounded-[20px] bg-[rgb(9_11_12/0.5)] px-5 py-4 backdrop-blur-[15px]">
          <span className="text-label-md tabular-nums">{best ? `최고 기록 ${best.score.toLocaleString('en-US')}` : '최고 기록 없음'}</span>
          <span className="text-body-sm text-tertiary tabular-nums">
            {best ? `PERFECT ${best.counts.perfect} · GREAT ${best.counts.great} · MISS ${best.counts.miss}` : '끝까지 플레이하면 기록이 남아요'}
          </span>
        </div>
      )}

      {phase !== 'play' && (
        <div className="absolute inset-0 grid place-items-center bg-black/60 px-6 backdrop-blur-[2px] animate-in fade-in duration-200">
          <div role="dialog" aria-modal="true" aria-label={phase === 'over' ? '결과' : phase === 'paused' ? '일시정지' : '게임 시작'} className="flex w-full max-w-[354px] flex-col gap-5 rounded-2xl bg-sheet p-6">
            {phase === 'ready' && (
              <>
                <div className="flex flex-col gap-1">
                  <span className="text-label-sm text-mint">리듬 게임</span>
                  <h2 className="text-title-lg">{SONG.title}</h2>
                  <p className="text-body-md text-sub">노트가 선에 닿을 때 링으로 제스처를 하세요.</p>
                </div>
                <ul className="flex flex-col rounded-lg bg-surface px-4 py-1 [&>*+*]:border-t [&>*+*]:border-line-subtle">
                  {LANES.map((l, i) => (
                    <li key={l.gesture} className="flex items-center gap-3 py-3 text-body-md">
                      <span className="text-sub">{['왼쪽', '가운데', '오른쪽'][i]} 레인</span>
                      <span className="ml-auto font-medium">{l.label}</span>
                    </li>
                  ))}
                  <li className="flex items-center gap-3 py-3 text-body-md">
                    <span className="text-sub">일시정지</span>
                    <span className="ml-auto font-medium">손 흔들기</span>
                  </li>
                </ul>
                <p className="text-body-sm text-tertiary">키보드: ← ↓ → (또는 A S D) · Esc 일시정지. 링으로는 ‘튕기기’로 시작해요.</p>
                <div className="flex gap-2.5">
                  <Btn variant="secondary" onClick={onClose}>
                    나가기
                  </Btn>
                  <Btn className="min-w-0 flex-1" onClick={start} autoFocus>
                    시작하기
                  </Btn>
                </div>
              </>
            )}
            {phase === 'paused' && (
              <>
                <h2 className="text-title-lg">일시정지</h2>
                <p className="-mt-3 text-body-md text-sub">손을 흔들거나 Esc를 누르면 이어서 해요.</p>
                <div className="flex flex-col gap-2">
                  <Btn onClick={togglePause} autoFocus>
                    계속하기
                  </Btn>
                  <Btn variant="secondary" onClick={start}>
                    처음부터
                  </Btn>
                  <Btn variant="ghost" size="sm" className="self-center" onClick={onClose}>
                    나가기
                  </Btn>
                </div>
              </>
            )}
            {phase === 'over' && result && (
              <>
                <div className="flex flex-col gap-1">
                  <span className="text-label-sm text-mint">결과</span>
                  <h2 className="text-title-lg tabular-nums">{result.score.toLocaleString('en-US')}</h2>
                  <p className="text-body-md text-sub">
                    정확도 {result.accuracy.toFixed(1)}% · 최대 {result.maxCombo} COMBO
                  </p>
                </div>
                <div className="grid grid-cols-4 gap-2 text-center">
                  {(['perfect', 'great', 'good', 'miss'] as const).map((j) => (
                    <div key={j} className="flex flex-col gap-0.5 rounded-[10px] bg-surface py-2.5">
                      <span className="text-label-md tabular-nums">{result.counts[j]}</span>
                      <span className="text-[10px] tracking-wide text-tertiary">{JUDGE_TEXT[j]}</span>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2.5">
                  <Btn variant="secondary" onClick={onClose}>
                    나가기
                  </Btn>
                  <Btn className="min-w-0 flex-1" onClick={start} autoFocus>
                    다시 하기
                  </Btn>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
