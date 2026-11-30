/**
 * PC "발표화면": what the laptop shows in presentation mode — a slide that the
 * ring moves through, with the Oura Unlock widget (ring, last gesture, key map)
 * in the corner. Slide count follows the active mode's executed actions (same
 * usePresentation state as the phone remote).
 */
import { useEffect, useLayoutEffect, useState } from 'react';
import { GESTURES } from '../../../shared/protocol.ts';
import { cn } from '@/lib/utils';
import { useProfile } from '../local';
import { useApp } from '../nav';
import { actionLabel, usePresentation } from '../screens/Present';
import { ago, ringInfo } from '../screens/shared';
import { A, PC } from '../ui/assets';
import { Glyph, Logo } from '../ui/kit';

const W = 1440;
const H = 900;
const TOTAL = 12;
const BARS = [133, 182, 160, 228, 274, 342];
const SHORT = { next: '다음', prev: '이전', end: '종료' } as const;

function useStageScale() {
  const calc = () => Math.min(window.innerWidth / W, window.innerHeight / H);
  const [s, setS] = useState(calc);
  useLayoutEffect(() => {
    const on = () => setS(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return s;
}

export function DesktopPresent() {
  const { bridge, back } = useApp();
  const { profile } = useProfile();
  const { mode, modeState, now, slide, log, dirs } = usePresentation();
  const ring = ringInfo(bridge, profile.name);
  const scale = useStageScale();
  const [widget, setWidget] = useState(true);
  const last = log[0];
  const page = Math.min(TOTAL, slide);
  const hi = (page + 2) % BARS.length;

  useEffect(() => {
    const down = (e: KeyboardEvent) => e.key === 'Escape' && back();
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [back]);

  return (
    <div role="dialog" aria-modal="true" aria-label="발표 화면" className="fixed inset-0 z-[70] overflow-hidden bg-black animate-in fade-in duration-300">
      <div className="absolute top-1/2 left-1/2 overflow-hidden bg-[#f7faf9] text-[#0e1111]" style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${scale})` }}>
        <section aria-roledescription="슬라이드" aria-label={`${page} / ${TOTAL}`}>
          <p className="absolute top-[90px] left-[96px] text-[22px] font-medium tracking-[-0.01em] text-primary">Q4 REVIEW · {String(page).padStart(2, '0')}</p>
          <h1 className="absolute top-[130px] left-[96px] text-[64px] font-bold tracking-[-0.01em]">2026 사용자 성장 리포트</h1>
          <p className="absolute top-[230px] left-[96px] text-[26px] tracking-[-0.01em] text-[#5e6664]">월간 활성 사용자와 템플릿 공유 수 추이</p>
          {BARS.map((h, i) => (
            <span
              key={i}
              aria-hidden
              className={cn('absolute bottom-[90px] w-[110px] rounded-[10px] transition-colors duration-500', i === hi ? 'bg-primary' : 'bg-[#b3d6cc]')}
              style={{ left: 96 + i * 160, height: h }}
            />
          ))}
          <p className="absolute top-[420px] left-[1080px] text-[96px] leading-[1.2] font-bold tracking-[-0.01em] text-primary">+38%</p>
          <p className="absolute top-[540px] left-[1086px] text-[26px] tracking-[-0.01em] text-[#5e6664]">전년 대비 성장</p>
        </section>

        <span className="absolute bottom-8 left-8 rounded-[14px] bg-[rgb(9_11_12/0.6)] px-3.5 py-1.5 text-label-md text-white tabular-nums">
          {page} / {TOTAL}
        </span>

        {widget ? (
          <div className="absolute right-8 bottom-8 flex w-[320px] flex-col gap-3.5 rounded-[20px] bg-[rgb(9_11_12/0.82)] px-5 py-[18px] text-white shadow-[0_12px_32px_rgb(0_0_0/0.25)] backdrop-blur-[20px]">
            <div className="flex items-center gap-2">
              <Logo scale={0.7} />
              <span className="flex-1" />
              <button onClick={() => setWidget(false)} aria-label="위젯 숨기기" className="-m-1.5 rounded-full p-1.5 hover:bg-white/10">
                <Glyph src={PC.close} size={16} />
              </button>
            </div>
            <div className="flex items-center gap-2.5">
              <img src={A.ringPng} alt="" aria-hidden className="size-10 shrink-0 object-cover" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-label-md">{ring.name}</span>
                <span className="truncate text-body-sm text-tertiary">
                  {mode ? `${mode.name} 실행 중` : '적용 중인 기능 없음'}
                  {modeState?.dryRun ? ' · 테스트 모드' : ''}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-[12px] bg-surface px-3 py-2.5">
              {last ? (
                <>
                  <Glyph src={A.check16} size={14} />
                  <span key={last.t} className="min-w-0 flex-1 truncate text-label-md text-mint animate-in fade-in">
                    {actionLabel(last)}
                  </span>
                  <span className="shrink-0 text-body-sm text-tertiary">{now - last.t < 5000 ? '방금' : ago(last.t, now)}</span>
                </>
              ) : (
                <span className="min-w-0 flex-1 truncate text-label-md text-tertiary">{ring.live ? '링 제스처를 기다리는 중' : '링 연결을 기다리는 중'}</span>
              )}
            </div>
            {mode && mode.bindings.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {mode.bindings.map((b) => {
                  const d = dirs.get(b.gesture);
                  return (
                    <span key={b.gesture} className="rounded-[8px] bg-surface px-2 py-1 text-label-sm text-sub">
                      {GESTURES[b.gesture]?.label ?? b.gesture}: {d ? SHORT[d] : b.label}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <button onClick={() => setWidget(true)} aria-label="위젯 보이기" className="absolute right-8 bottom-8 rounded-full bg-[rgb(9_11_12/0.82)] px-4 py-2 shadow-[0_12px_32px_rgb(0_0_0/0.25)]">
            <Logo scale={0.6} />
          </button>
        )}
      </div>

      <button onClick={back} className="absolute top-4 right-4 rounded-full bg-black/40 px-3 py-1.5 text-label-sm text-white/80 opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100">
        발표 종료 (Esc)
      </button>
    </div>
  );
}
