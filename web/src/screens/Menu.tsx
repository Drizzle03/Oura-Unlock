/**
 * 01-1 메뉴 열림: the drawer that sits under the page; the page slides right
 * (see App) and stays visible, dimmed, as a 72px strip.
 */
import { IconPresentationAnalytics, IconStudioDisplay } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { useEffect, useRef } from 'react';
import { useProfile, useShared } from '../local';
import { useApp, type Route } from '../nav';
import { GestureIcon } from '../play/icons';
import { GAME_NAME } from '../play/RingGame';
import { RHYTHM_NAME } from '../play/RhythmGame';
import { A } from '../ui/assets';
import { Glyph, Logo, TOP_INSET } from '../ui/kit';
import { cn } from '@/lib/utils';

const NAV_ROWS: { label: string; icon: string; route: Route }[] = [
  { label: '홈', icon: A.menuHome, route: { name: 'home' } },
  { label: 'AI 커스텀', icon: A.menuAi, route: { name: 'custom' } },
  { label: '커뮤니티', icon: A.menuCommunity, route: { name: 'community' } },
  { label: '저장한 템플릿', icon: A.bookmark, route: { name: 'community', filter: 'saved' } },
  { label: '설정', icon: A.settings, route: { name: 'settings' } },
];

const row = 'flex w-full items-center rounded-[10px] text-left text-body-lg transition-colors hover:bg-white/[0.04] focus-visible:bg-white/[0.04]';
const sectionTitle = 'pt-6 pb-1.5 text-label-md';

export function MenuPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { bridge, chat, go, openPlay, openScreen, startChat } = useApp();
  const { profile } = useProfile();
  const shared = useShared();
  const firstRef = useRef<HTMLButtonElement>(null);
  const modes = bridge.modeState?.modes ?? [];
  const mine = modes.filter((m) => !m.builtin);
  const screens = modes.filter((m) => m.uiHash);
  const activeId = bridge.modeState?.activeModeId;
  const savedIds = new Set(modes.map((m) => m.id));
  const drafting = chat.messages.length > 0 && !(chat.lastDraft && savedIds.has(chat.lastDraft.id));

  useEffect(() => {
    if (open) firstRef.current?.focus({ preventScroll: true });
  }, [open]);

  const nav = (r: Route) => {
    onClose();
    go(r);
  };

  return (
    <div
      id="app-menu"
      role="dialog"
      aria-modal="true"
      aria-label="전체 메뉴"
      inert={!open}
      className={cn('absolute inset-y-0 left-0 flex w-[calc(100%-72px)] flex-col transition-opacity duration-300', open ? 'opacity-100' : 'opacity-0')}
    >
      <div className={cn('no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-40', TOP_INSET)}>
        <div className="flex items-center justify-between pt-[5px] pb-5">
          <Logo />
          <button
            onClick={() => {
              nav({ name: 'community' });
              window.setTimeout(() => document.getElementById('community-search')?.focus(), 350);
            }}
            aria-label="템플릿 검색"
            className="grid size-12 place-items-center rounded-full bg-surface transition-colors hover:bg-surface-raised"
          >
            <Glyph src={A.search} size={22} />
          </button>
        </div>
        <nav aria-label="화면 이동" className="flex flex-col">
          {NAV_ROWS.map((r, i) => (
            <button key={r.label} ref={i === 0 ? firstRef : undefined} onClick={() => nav(r.route)} className={cn(row, 'gap-4 py-3.5')}>
              <Glyph src={r.icon} size={24} />
              {r.label}
            </button>
          ))}
        </nav>

        <h2 className={sectionTitle}>My Templates</h2>
        {mine.length === 0 && !drafting && <p className="py-3 text-body-md text-tertiary">아직 만든 템플릿이 없어요</p>}
        {mine.slice(0, 6).map((m) => (
          <button key={m.id} onClick={() => nav({ name: 'mode', id: m.id })} className={cn(row, 'gap-2.5 py-3')}>
            <span className="min-w-0 flex-1 truncate">{m.name}</span>
            {activeId === m.id ? <span className="text-label-sm text-mint">적용 중</span> : shared.has(m.id) ? <span className="text-label-sm text-tertiary">공유 중</span> : null}
          </button>
        ))}
        {drafting && (
          <button onClick={() => nav({ name: 'chat' })} className={cn(row, 'gap-2.5 py-3')}>
            <span className="min-w-0 flex-1 truncate">{chat.lastDraft?.name ?? chat.title ?? '새 기능'}</span>
            <span className="text-label-sm text-tertiary">만드는 중</span>
          </button>
        )}
        {mine.length > 6 && (
          <button onClick={() => nav({ name: 'templates' })} className={cn(row, 'py-3 text-body-md text-teal')}>
            모두 보기 ({mine.length})
          </button>
        )}

        <h2 className={sectionTitle}>바로 체험</h2>
        <button onClick={() => (onClose(), openPlay('rhythm'))} className={cn(row, 'gap-4 py-3')}>
          <GestureIcon kind="flick" className="size-6 text-mint-strong" />
          리듬 게임 · {RHYTHM_NAME}
        </button>
        <button onClick={() => (onClose(), openPlay('game'))} className={cn(row, 'gap-4 py-3')}>
          <GestureIcon kind="tilt" className="size-6 text-mint-strong" />
          링 게임 · {GAME_NAME}
        </button>
        <button onClick={() => (onClose(), openPlay('slides'))} className={cn(row, 'gap-4 py-3')}>
          <IconPresentationAnalytics className="size-6 text-mint-strong" aria-hidden />
          데모 발표
        </button>
        <button onClick={() => nav({ name: 'lab' })} className={cn(row, 'gap-4 py-3')}>
          <Glyph src={A.ringIcon} size={24} />
          센서 랩
        </button>
        {screens.map((m) => (
          <button key={m.id} onClick={() => (onClose(), openScreen(m))} className={cn(row, 'gap-4 py-3')}>
            <IconStudioDisplay className="size-6 shrink-0 text-mint-strong" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{m.uiTitle ?? m.name}</span>
          </button>
        ))}

        <h2 className={sectionTitle}>최근 대화</h2>
        {chat.title ? (
          <button onClick={() => nav({ name: 'chat' })} className={cn(row, 'py-3 text-sub')}>
            <span className="truncate">{chat.title}</span>
          </button>
        ) : (
          <p className="py-3 text-body-md text-tertiary">아직 대화가 없어요</p>
        )}
        {bridge.modeState?.dryRun && <p className="pt-6 text-body-sm text-tertiary">테스트 모드 · 실제 입력은 보내지 않아요</p>}
      </div>

      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[140px] bg-[linear-gradient(to_bottom,rgb(0_0_0/0),#000_50%,#000)]" />
      <div className="absolute inset-x-6 bottom-[max(52px,calc(env(safe-area-inset-bottom)+18px))] flex items-center justify-between">
        <button
          onClick={() => {
            onClose();
            startChat();
          }}
          className="flex items-center gap-2 rounded-[28px] bg-primary py-3.5 pr-6 pl-5 text-label-md shadow-[0_6px_16px_rgb(0_0_0/0.4)] transition-transform active:scale-[0.97]"
        >
          <Glyph src={A.edit} size={20} />새 기능 만들기
        </button>
        <button onClick={() => nav({ name: 'profile' })} aria-label="프로필" className="grid size-[52px] place-items-center rounded-full bg-surface">
          <span className="grid size-9 place-items-center rounded-full bg-primary text-label-md">{profile.name.slice(0, 1)}</span>
        </button>
      </div>
    </div>
  );
}
