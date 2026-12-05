import type { ReactNode } from 'react';
import type { Mode, ModeCategory } from '../../../shared/protocol.ts';
import type { Bridge } from '../bridge';
import { cn } from '@/lib/utils';
import type { Category } from '../ui/assets';
import { TAB_BAR_SPACE } from '../ui/kit';

const MODE_TO_CATEGORY: Record<ModeCategory, Category> = {
  presentation: 'presentation',
  media: 'entertainment',
  game: 'entertainment',
  custom: 'daily',
};

/** Thumbnail category for a saved mode. */
export const modeCategory = (m: Pick<Mode, 'category'>): Category => MODE_TO_CATEGORY[m.category] ?? 'daily';

const STATE_LABEL: Record<string, string> = {
  idle: '대기 중',
  connecting: '연결 중…',
  connected: '연결됨',
  streaming: '연결됨',
  error: '연결 오류',
};

/** Device Card text from the live bridge / sensor status. */
export function ringInfo(bridge: Bridge, ownerName: string) {
  const { connected, status, modeState } = bridge;
  const real = status?.kind === 'ring';
  const name = real || !connected ? `${ownerName}의 오우라링` : '가상 링 (개발용)';
  const active = modeState?.modes.find((m) => m.id === modeState.activeModeId);
  if (!connected) return { name, status: '맥 브리지 꺼짐', live: false, active };
  const state = status?.state ?? 'idle';
  const live = state === 'connected' || state === 'streaming';
  // Bridge is up; only the ring itself may be missing.
  const label = !real
    ? STATE_LABEL[state]
    : state === 'connecting'
      ? status?.attempt
        ? `링 찾는 중… (${status.attempt}/${status.maxAttempts ?? '?'})`
        : '링 찾는 중…'
      : state === 'error' || state === 'idle'
        ? '링 연결 안 됨'
        : STATE_LABEL[state];
  return { name, status: label + (active ? ` · ${active.name} 적용 중` : ''), live, active };
}

/** Relative time in Korean ("방금 전", "3일 전"). */
export function ago(t: number, now = Date.now()): string {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return '방금 전';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}일 전`;
  return `${Math.floor(s / (86400 * 7))}주 전`;
}

/** Scrolling screen body: 24px gutters, room for the tab bar when it shows. */
export function Body({ children, className, tabBar }: { children: ReactNode; className?: string; tabBar?: boolean }) {
  return <div className={cn('flex flex-col px-6', tabBar ? TAB_BAR_SPACE : 'pb-[max(40px,env(safe-area-inset-bottom))]', className)}>{children}</div>;
}

/** Frosted bottom action bar (07-1 "action bar", 04-2 "bottom actions"). */
export function BottomBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('sticky bottom-0 z-10 mt-auto flex gap-2.5 bg-glass px-6 pt-3 pb-[max(44px,calc(env(safe-area-inset-bottom)+12px))] backdrop-blur-[20px]', className)}>{children}</div>
  );
}

/** "링을 ___ 보세요" phrasing for each gesture. */
export const GESTURE_DO: Record<string, string> = {
  tilt_left: '왼쪽으로 기울여',
  tilt_right: '오른쪽으로 기울여',
  flick: '손가락으로 튕겨',
  shake: '흔들어',
  swipe_left: '왼쪽으로 넘겨',
  swipe_right: '오른쪽으로 넘겨',
};

/** Korean subject particle (이/가) for the word's last syllable. */
export function iGa(word: string): string {
  const c = word.trim().charCodeAt(word.trim().length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 ? '이' : '가';
  return '이(가)';
}
