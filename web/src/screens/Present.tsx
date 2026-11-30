/**
 * 04-3 노트북 연결 and 04-4 발표 모드.
 * The phone already talks to the Mac through the bridge (same Wi-Fi), so
 * "connecting" shows that link for real; the presentation remote drives the
 * active mode's bindings with action.test and follows the action log.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { GESTURES, type ActionLogEntry, type Binding } from '../../../shared/protocol.ts';
import { BRIDGE_ORIGIN } from '../bridge';
import { useApp } from '../nav';
import { A } from '../ui/assets';
import { Btn, Glyph, ListGroup, Logo, StatusDot, TopBarSub } from '../ui/kit';
import { cn } from '@/lib/utils';
import { ago } from './shared';

const bridgeHost = () => {
  try {
    return new URL(BRIDGE_ORIGIN).host;
  } catch {
    return location.host;
  }
};

/** Laptop drawing from the Figma frame (screen + base + notch). */
function Laptop({ children, light, className }: { children: React.ReactNode; light?: boolean; className?: string }) {
  return (
    <div className={cn('relative mx-auto w-full max-w-[354px]', className)}>
      <div className="mx-[5.6%] rounded-[12px] bg-[#1c2120] p-2">
        <div className={cn('relative aspect-[298/180] overflow-hidden rounded-[4px]', light ? 'bg-[#f7faf9]' : 'bg-[#0e1111]')}>{children}</div>
      </div>
      <div className="relative h-3 rounded-[2px_2px_10px_10px] bg-[#3f4645]">
        <div className="absolute top-0 left-1/2 h-[5px] w-[60px] -translate-x-1/2 rounded-b-[4px] bg-[#2a302f]" />
      </div>
    </div>
  );
}

export function LaptopConnect() {
  const { bridge, back, go } = useApp();
  const { connected, status } = bridge;
  const host = bridgeHost();
  const port = host.split(':')[1] ?? '8787';

  return (
    <>
      <TopBarSub title="노트북 연결" onBack={back} />
      <div className="flex flex-col gap-6 px-6 pt-[9px] pb-[max(40px,env(safe-area-inset-bottom))]">
        <Laptop className="max-w-[340px]">
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5">
            <Logo scale={0.6} />
            <p className="text-body-sm text-sub">{connected ? '브리지에 연결됨' : '브리지를 찾는 중…'}</p>
            <p className={cn('text-title-lg tabular-nums', connected ? 'text-mint' : 'text-tertiary')}>{host}</p>
          </div>
        </Laptop>
        <div className="flex flex-col items-center gap-1.5 text-center">
          <h1 className="text-title-md">Mac과 연결할게요</h1>
          <p className="text-body-md break-keep text-sub">
            Mac에서 Oura Unlock 브리지를 켜고
            <br />
            같은 Wi-Fi에서 이 앱을 열면 자동으로 연결돼요
          </p>
        </div>
        <div className="flex flex-col items-center gap-2">
          <div className="flex justify-center gap-2" aria-label={`브리지 포트 ${port}`}>
            {port.split('').map((d, i) => (
              <span key={i} className="grid h-14 w-12 place-items-center rounded-[10px] bg-surface text-title-lg tabular-nums">
                {d}
              </span>
            ))}
          </div>
          <span className="text-body-sm text-tertiary">브리지 포트</span>
        </div>
        <ListGroup>
          <div className="flex items-center gap-2 pt-3 pb-1 text-label-sm">
            <span className="min-w-0 flex-1 text-tertiary">근처 기기</span>
            <span className={connected ? 'text-mint' : 'text-tertiary'}>{connected ? '연결됨' : '검색 중…'}</span>
          </div>
          <div className="flex items-center gap-3 py-3">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-label-md">{connected ? '이 Mac (Oura Unlock 브리지)' : 'Oura Unlock 브리지'}</span>
              <span className="truncate text-body-sm text-tertiary">
                macOS · {host}
                {connected && status ? ` · ${status.kind === 'ring' ? '실제 링' : '가상 링'}` : ''}
              </span>
            </div>
            {connected ? (
              <Btn size="sm" onClick={() => go({ name: 'present' })}>
                연결
              </Btn>
            ) : (
              <Btn size="sm" variant="secondary" onClick={() => toast('Mac 터미널에서 npm run bridge 를 실행해 주세요. 켜지면 자동으로 연결돼요.')}>
                도움말
              </Btn>
            )}
          </div>
        </ListGroup>
        {!connected && <p className="text-center text-body-sm text-tertiary">브리지가 꺼져 있으면 1초마다 다시 연결을 시도해요.</p>}
      </div>
    </>
  );
}

const NEXT_KEYS = new Set(['right', 'down', 'page_down', 'space', 'return']);
const PREV_KEYS = new Set(['left', 'up', 'page_up']);

function direction(b: Binding): 'next' | 'prev' | 'end' | null {
  const a = b.action;
  if (a.type === 'key') {
    if (a.key === 'escape') return 'end';
    if (NEXT_KEYS.has(a.key)) return 'next';
    if (PREV_KEYS.has(a.key)) return 'prev';
  }
  if (a.type === 'media') return a.command === 'next' ? 'next' : a.command === 'previous' ? 'prev' : null;
  if (/다음/.test(b.label)) return 'next';
  if (/이전/.test(b.label)) return 'prev';
  if (/종료|끝/.test(b.label)) return 'end';
  return null;
}

const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Live presentation state: the active mode, slide count (from what the mode
 * actually did), recent actions and a toast for the newest one. Shared by the
 * phone remote (04-4) and the PC presentation screen.
 */
export function usePresentation() {
  const { bridge } = useApp();
  const { modeState, connected, send, onAction } = bridge;
  const mode = modeState?.modes.find((m) => m.id === modeState.activeModeId);
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [slide, setSlide] = useState(1);
  const [log, setLog] = useState<ActionLogEntry[]>([]);
  const [toastEntry, setToastEntry] = useState<ActionLogEntry | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const dirs = useMemo(() => new Map(mode?.bindings.map((b) => [b.gesture, direction(b)]) ?? []), [mode]);

  // Count slides from what the mode actually did (executed or dry run).
  useEffect(
    () =>
      onAction((e) => {
        if (!mode || e.modeId !== mode.id || e.result === 'blocked' || e.result === 'error') return;
        setLog((l) => [e, ...l].slice(0, 20));
        const d = e.gesture === 'script' ? null : dirs.get(e.gesture);
        if (d === 'next') setSlide((s) => s + 1);
        else if (d === 'prev') setSlide((s) => Math.max(1, s - 1));
        setToastEntry(e);
        clearTimeout(toastTimer.current);
        toastTimer.current = window.setTimeout(() => setToastEntry(null), 1800);
      }),
    [onAction, mode, dirs],
  );
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const binding = (d: 'next' | 'prev' | 'end') => mode?.bindings.find((b) => dirs.get(b.gesture) === d);
  const test = (d: 'next' | 'prev' | 'end') => {
    const b = binding(d);
    if (b) send({ type: 'action.test', gesture: b.gesture });
  };
  const lastBy = (gesture: string) => log.find((e) => e.gesture === gesture)?.t;
  return { mode, modeState, connected, startedAt, now, slide, log, toastEntry, dirs, binding, test, lastBy };
}

export const actionLabel = (e: ActionLogEntry) => `${e.gesture === 'script' ? '스크립트' : (GESTURES[e.gesture]?.label ?? e.gesture)} → ${e.label}`;

export function PresentMode() {
  const { back, go, openPlay } = useApp();
  const { mode, modeState, connected, startedAt, now, slide, toastEntry, binding, test, lastBy } = usePresentation();
  const end = () => {
    if (binding('end')) test('end');
    back();
  };

  return (
    <>
      <TopBarSub title="발표 모드" onBack={back} />
      <div className="flex flex-col gap-[18px] px-6 pt-[9px] pb-[max(40px,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-surface py-1.5 pr-3 pl-2.5 text-label-sm">
            <StatusDot live={connected} size={8} />
            <span className={cn('truncate', connected ? 'text-mint' : 'text-tertiary')}>{connected ? 'Mac 연결됨' : '연결 끊김'}</span>
          </span>
          <span className="flex-1" />
          <span className="text-title-sm tabular-nums" aria-label="발표 경과 시간">
            {fmtClock((now - startedAt) / 1000)}
          </span>
        </div>

        <Laptop light>
          <div className="absolute inset-0 p-[6.7%] text-[#0e1111]">
            <p className="text-[clamp(6px,2vw,8px)] font-medium text-primary">{mode ? mode.name.toUpperCase() : 'OURA UNLOCK'} · {String(slide).padStart(2, '0')}</p>
            <p className="mt-0.5 text-[clamp(12px,3.6vw,15px)] font-bold">슬라이드 {slide}</p>
            <p className="text-[clamp(6px,2vw,8px)] text-[#5e6664]">링 제스처로 넘긴 횟수로 세요</p>
            <div className="absolute right-[7%] bottom-[16%] left-[7%] flex h-[40%] items-end gap-[3.5%]">
              {[0.4, 0.55, 0.47, 0.66, 0.8, 1].map((h, i) => (
                <span key={i} className={cn('flex-1 rounded-[2px]', i === Math.min(5, (slide - 1) % 6) ? 'bg-primary' : 'bg-[#b3d6cc]')} style={{ height: `${h * 100}%` }} />
              ))}
            </div>
          </div>
          {toastEntry && (
            <div className="absolute bottom-[8%] left-1/2 flex max-w-[90%] -translate-x-1/2 items-center gap-1.5 rounded-[14px] bg-[rgb(9_11_12/0.85)] py-1.5 pr-3 pl-2.5 text-label-sm text-white animate-in fade-in slide-in-from-bottom-1">
              <Glyph src={A.checkWhite12} size={12} />
              <span className="truncate">{actionLabel(toastEntry)}</span>
            </div>
          )}
        </Laptop>

        <div className="flex flex-col gap-2">
          <div className="flex items-start gap-2">
            <span className="min-w-0 flex-1 text-label-md">슬라이드 {slide}</span>
            <span className="text-body-sm text-tertiary">{modeState?.dryRun ? '테스트 모드 · 맥에 입력 안 됨' : mode ? mode.name : '적용 중인 기능 없음'}</span>
          </div>
          {/* The deck's length isn't known to the phone, so there is no progress bar (Figma shows one). */}
        </div>

        {mode ? (
          <ListGroup>
            {mode.bindings.map((b) => {
              const t = lastBy(b.gesture);
              const recent = t && now - t < 5000;
              return (
                <div key={b.gesture} className="flex items-center gap-2.5 py-3">
                  <span className="min-w-0 flex-1 text-body-md text-sub">{GESTURES[b.gesture]?.label ?? b.gesture}</span>
                  <span className="text-label-md">{b.label}</span>
                  <span className={cn('w-12 text-right text-body-sm', recent ? 'text-mint' : 'text-faint')}>{t ? (recent ? '방금' : ago(t, now)) : '—'}</span>
                </div>
              );
            })}
          </ListGroup>
        ) : (
          <div className="flex flex-col items-start gap-3 rounded-lg bg-surface p-4">
            <p className="text-body-md text-sub">적용 중인 기능이 없어요. 발표 리모컨 템플릿을 적용하면 링으로 슬라이드를 넘길 수 있어요.</p>
            <Btn size="sm" onClick={() => go({ name: 'templates' })}>
              My Templates
            </Btn>
          </div>
        )}

        <div className="flex gap-2.5">
          <Btn variant="secondary" className="min-w-0 flex-1" disabled={!connected || !binding('prev')} onClick={() => test('prev')}>
            이전
          </Btn>
          <Btn variant="secondary" className="min-w-0 flex-1" disabled={!connected || !binding('next')} onClick={() => test('next')}>
            다음
          </Btn>
          <Btn className="min-w-0 flex-1" onClick={end}>
            발표 종료
          </Btn>
        </div>
        <button onClick={() => openPlay('slides')} className="self-center rounded-full px-3 py-2 text-label-sm text-teal hover:bg-surface">
          이 화면에서 데모 발표 열기
        </button>
      </div>
    </>
  );
}
