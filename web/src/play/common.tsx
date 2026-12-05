/**
 * Shared plumbing for the full-screen "play" views (ring game, demo slides):
 * pausing mode actions while open, gesture subscription, fullscreen, storage.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { IconCrossMedium, IconExpand45, IconMinimize45 } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import type { GestureId } from '../../../shared/protocol.ts';
import type { Bridge, GestureEvent } from '../bridge';
import { cn } from '@/lib/utils';

export const GESTURE_IDS: GestureId[] = ['tilt_left', 'tilt_right', 'flick', 'shake', 'swipe_left', 'swipe_right'];

/** localStorage that never throws (private mode, blocked storage). */
export const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : { ...fallback, ...JSON.parse(raw) };
    } catch {
      return fallback;
    }
  },
  num(key: string): number {
    try {
      return Number(localStorage.getItem(key)) || 0;
    } catch {
      return 0;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch {
      /* storage unavailable: setting lives for this session only */
    }
  },
};

/**
 * Tells the bridge to stop running mode actions while this screen is open, so
 * e.g. the PPT mode doesn't also press arrow keys. Re-sent after a reconnect
 * (the bridge clears suspension when this client disconnects, e.g. on restart).
 */
export function useSuspendActions(bridge: Bridge) {
  const { connected, send } = bridge;
  useEffect(() => {
    if (!connected) return;
    send({ type: 'actions.suspend', value: true });
    return () => {
      send({ type: 'actions.suspend', value: false });
    };
  }, [connected, send]);
}

/** Calls `handler` for every known gesture from the bridge. */
export function useGestures(bridge: Bridge, handler: (g: GestureId, e: GestureEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  const { onGesture } = bridge;
  useEffect(
    () =>
      onGesture((e) => {
        if ((GESTURE_IDS as string[]).includes(e.gesture)) ref.current(e.gesture as GestureId, e);
      }),
    [onGesture],
  );
}

/** Fullscreen API on `ref`, with webkit fallback for Safari. */
export function useFullscreen(ref: RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const toggle = useCallback(() => {
    const el = ref.current as (HTMLElement & { webkitRequestFullscreen?: () => void }) | null;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else if (el.requestFullscreen) void el.requestFullscreen().catch(() => {});
    else el.webkitRequestFullscreen?.();
  }, [ref]);
  // Leave fullscreen when the view closes.
  useEffect(
    () => () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    },
    [],
  );
  return { on, toggle, supported: typeof document !== 'undefined' && !!document.fullscreenEnabled };
}

/** Stops the app page behind a full-screen view from scrolling. */
export function useBodyLock() {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
}

const ICON_BTN =
  'grid size-10 place-items-center rounded-full bg-white/[0.06] text-white/80 backdrop-blur-md transition-[background-color,transform] duration-150 hover:bg-white/[0.12] hover:text-white active:scale-95';

export function IconButton({ label, onClick, children, className, pressed }: { label: string; onClick: () => void; children: React.ReactNode; className?: string; pressed?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick} className={cn(ICON_BTN, className)}>
      {children}
    </button>
  );
}

export function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <IconButton label="닫기" onClick={onClose}>
      <IconCrossMedium className="size-5" />
    </IconButton>
  );
}

export function FullscreenButton({ fs }: { fs: ReturnType<typeof useFullscreen> }) {
  if (!fs.supported) return null;
  return (
    <IconButton label={fs.on ? '전체 화면 끝내기' : '전체 화면'} onClick={fs.toggle} pressed={fs.on}>
      {fs.on ? <IconMinimize45 className="size-[18px]" /> : <IconExpand45 className="size-[18px]" />}
    </IconButton>
  );
}

/** "게임 중 · 모드 동작 일시정지" style status chip. */
export function SuspendChip({ bridge, label }: { bridge: Bridge; label: string }) {
  const { connected, modeState, status } = bridge;
  const suspended = connected && modeState?.actionsSuspended !== false;
  const text = !connected ? '맥 브리지 꺼짐 · 키보드로 조작' : label;
  return (
    <span className="inline-flex h-8 items-center gap-2 rounded-full bg-white/[0.06] px-3 text-xs font-medium text-white/80 backdrop-blur-md">
      <span className={cn('size-1.5 rounded-full', suspended ? 'bg-teal shadow-[0_0_8px_var(--teal)]' : 'bg-white/30')} aria-hidden />
      <span className="truncate">{text}</span>
      {connected && status && (
        <span className="hidden text-white/45 sm:inline">· {status.kind === 'ring' ? '실제 링' : '가상 링'}</span>
      )}
    </span>
  );
}
