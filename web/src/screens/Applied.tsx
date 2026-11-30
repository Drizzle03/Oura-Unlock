/** 04-2 링 적용 완료: success orb + live gesture test (lights up as the ring's gestures arrive). */
import { useEffect, useState } from 'react';
import { GESTURES, type GestureId } from '../../../shared/protocol.ts';
import { toast } from 'sonner';
import { useProfile, useShared } from '../local';
import { useApp } from '../nav';
import { useGestures } from '../play/common';
import { A, SUCCESS } from '../ui/assets';
import { Btn, Glyph } from '../ui/kit';
import { cn } from '@/lib/utils';
import { BottomBar, GESTURE_DO, iGa, ringInfo } from './shared';

export function Applied({ modeId }: { modeId: string }) {
  const { bridge, go } = useApp();
  const { profile } = useProfile();
  const shared = useShared();
  const { modeState, permissionRequest } = bridge;
  const mode = modeState?.modes.find((m) => m.id === modeId);
  const active = modeState?.activeModeId === modeId;
  const ring = ringInfo(bridge, profile.name);
  const [seen, setSeen] = useState<Record<string, number>>({});
  const [last, setLast] = useState<GestureId | null>(null);

  useGestures(bridge, (g) => {
    if (!active) return;
    setSeen((s) => ({ ...s, [g]: Date.now() }));
    setLast(g);
  });
  // The "last gesture" highlight fades after a moment.
  useEffect(() => {
    if (!last) return;
    const t = window.setTimeout(() => setLast(null), 1600);
    return () => clearTimeout(t);
  }, [last, seen]);

  const bindings = mode?.bindings ?? [];
  const first = bindings.find((b) => !seen[b.gesture]) ?? bindings[0];
  const waiting = !active;

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-col items-center gap-7 px-6 pt-[max(120px,calc(env(safe-area-inset-top)+77px))] text-center">
        <span className="relative block size-[150px]" aria-hidden>
          <img src={SUCCESS.glow} alt="" className="absolute max-w-none" style={{ inset: '-16%', width: '132%', height: '132%' }} />
          <img src={SUCCESS.core} alt="" className={cn('absolute top-[29px] left-[29px] size-[92px] transition-opacity', waiting && 'opacity-50')} />
          {waiting ? (
            <span className="absolute top-[53px] left-[53px] size-11 animate-spin rounded-full border-[3px] border-white/25 border-t-white" />
          ) : (
            <img src={SUCCESS.check} alt="" className="absolute top-[53px] left-[53px] size-11 animate-in zoom-in-50 fade-in duration-300" />
          )}
        </span>
        <div className="flex flex-col gap-7" role="status">
          <h1 className="text-title-lg">{waiting ? (permissionRequest?.modeId === modeId ? '권한을 확인해 주세요' : '링에 적용하는 중…') : '링에 적용됐어요!'}</h1>
          <p className="text-body-md break-keep text-sub">
            {waiting
              ? '권한 승인 창이 뜨면 확인해 주세요. 승인하면 바로 적용돼요.'
              : `${mode?.name ?? '기능'}${iGa(mode?.name ?? '기능')} ${ring.name}에서 작동해요.${modeState?.dryRun ? ' (테스트 모드: 맥에는 입력이 가지 않아요)' : ''}`}
          </p>
        </div>

        {mode && bindings.length > 0 && (
          <section className="flex w-full flex-col gap-3.5 rounded-xl bg-surface p-5 text-left">
            <div className="flex items-center gap-2">
              <h2 className="min-w-0 flex-1 text-label-md">지금 바로 테스트해 보세요</h2>
              <span className={cn('flex items-center gap-1.5 text-label-sm', active && bridge.connected ? 'text-mint' : 'text-tertiary')}>
                {active && bridge.connected ? <Glyph src={A.liveDot} size={8} className="motion-safe:animate-pulse" /> : <span className="size-2 rounded-full bg-faint" />}
                {active && bridge.connected ? '감지 중' : '대기 중'}
              </span>
            </div>
            {first && (
              <div className={cn('flex items-center gap-3.5 rounded-lg bg-surface p-4 transition-colors duration-300', last && 'bg-brand-tint')}>
                <span className="grid size-12 shrink-0 place-items-center rounded-[10px] bg-surface">
                  <Glyph src={A.ringIcon} size={26} className={cn(last && 'motion-safe:animate-pulse')} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-label-md">{last ? `${GESTURES[last].label} 인식됨` : `링을 ${GESTURE_DO[first.gesture] ?? GESTURES[first.gesture]?.label} 보세요`}</span>
                  <span className="truncate text-body-sm text-tertiary">{last ? (bindings.find((b) => b.gesture === last)?.label ?? '연결된 동작 없음') : `${first.label}`}</span>
                </span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {bindings.map((b) => {
                const ok = !!seen[b.gesture];
                return (
                  <span key={b.gesture} className={cn('flex items-center gap-1 rounded-full bg-surface px-2.5 py-1.5 text-label-sm', ok ? 'text-mint' : 'text-tertiary')}>
                    {ok && <Glyph src={A.checkAccent12} size={12} />}
                    {GESTURES[b.gesture]?.label ?? b.gesture}
                  </span>
                );
              })}
            </div>
          </section>
        )}
      </div>
      <BottomBar className="mt-auto flex-col items-center gap-2 pt-10">
        <Btn className="w-full" onClick={() => go({ name: 'laptop' })}>
          노트북 연결하고 발표 시작
        </Btn>
        <Btn variant="secondary" className="w-full" onClick={() => go({ name: 'templates', notice: mode && active ? `‘${mode.name}’${iGa(mode.name)} 저장되고 링에 적용됐어요` : undefined })}>
          My Templates에서 보기
        </Btn>
        <Btn
          size="sm"
          variant="ghost"
          onClick={() => {
            shared.set(modeId, !shared.has(modeId));
            toast(shared.has(modeId) ? '공유 표시를 껐어요' : '공유 중으로 표시했어요 · 실제 업로드는 아직 없어요');
          }}
        >
          {shared.has(modeId) ? '커뮤니티 공유 중 · 해제' : '커뮤니티에 공유하기'}
        </Btn>
      </BottomBar>
    </div>
  );
}
