/** PC sidebar (Figma "sidebar", 248px): navigation, recent conversation, quick plays, profile. */
import { IconPresentationAnalytics, IconStudioDisplay } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useProfile } from '../local';
import { useApp, type Route } from '../nav';
import { GestureIcon } from '../play/icons';
import { GAME_NAME } from '../play/RingGame';
import { RHYTHM_NAME } from '../play/RhythmGame';
import { ringInfo } from '../screens/shared';
import { A, PC } from '../ui/assets';
import { Glyph, Logo } from '../ui/kit';

const row = 'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-label-md transition-colors';

function NavRow({ icon, label, active, onClick, accent, trailing }: { icon: ReactNode; label: string; active?: boolean; onClick: () => void; accent?: boolean; trailing?: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(row, accent ? cn('text-mint', active ? 'bg-surface' : 'hover:bg-white/[0.03]') : active ? 'bg-surface text-foreground' : 'text-sub hover:bg-white/[0.03] hover:text-foreground')}
    >
      <span className={cn('grid size-5 shrink-0 place-items-center', active ? 'text-mint-strong' : 'text-tertiary')}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  );
}

const subRow = 'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-body-md transition-colors';

export function Sidebar() {
  const { route, bridge, chat, go, openLog, openPlay, openScreen, unreadCount } = useApp();
  const { profile } = useProfile();
  const ring = ringInfo(bridge, profile.name);
  const screens = bridge.modeState?.modes.filter((m) => m.uiHash) ?? [];
  const is = (...names: Route['name'][]) => names.includes(route.name);

  return (
    <aside aria-label="메뉴" className="relative z-10 flex h-full w-[248px] shrink-0 flex-col gap-1 bg-[rgb(9_11_12/0.5)] px-4 pt-7 pb-5">
      <div className="pb-5 pl-2">
        <button onClick={() => go({ name: 'home' })} aria-label="홈으로" className="block rounded-md">
          <Logo className="block" />
        </button>
      </div>
      <nav aria-label="화면 이동" className="flex flex-col gap-1">
        <NavRow icon={<Glyph src={PC.plus} size={20} />} label="새 기능 만들기" accent active={is('custom')} onClick={() => go({ name: 'custom' })} />
        <NavRow icon={<Glyph src={PC.home} size={18} tint style={{ width: 17.55, height: 16.57 }} />} label="홈" active={is('home')} onClick={() => go({ name: 'home' })} />
        <NavRow icon={<Glyph src={PC.community} size={20} tint />} label="커뮤니티" active={is('community')} onClick={() => go({ name: 'community' })} />
        <NavRow icon={<Glyph src={A.bookmark20} size={20} tint />} label="나의 템플릿" active={is('templates')} onClick={() => go({ name: 'templates' })} />
        <NavRow
          icon={<Glyph src={A.bell20} size={20} tint style={{ width: 13.18, height: 15.42 }} />}
          label="알림"
          onClick={openLog}
          trailing={
            unreadCount > 0 && (
              <span className="rounded-[10px] bg-primary px-[7px] py-px text-label-sm text-foreground tabular-nums" aria-label={`새 기록 ${unreadCount}개`}>
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )
          }
        />
        <NavRow icon={<Glyph src={A.settings20} size={20} tint />} label="설정" active={is('settings')} onClick={() => go({ name: 'settings' })} />
      </nav>

      <div className="no-scrollbar -mx-4 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-4">
        <h2 className="pt-6 pb-1.5 pl-3 text-label-sm text-tertiary">최근 대화</h2>
        {chat.title ? (
          <button onClick={() => go({ name: 'chat' })} aria-current={is('chat') ? 'page' : undefined} className={cn(subRow, is('chat') ? 'bg-surface text-foreground' : 'text-sub hover:bg-white/[0.03]')}>
            <span className="truncate">{chat.title}</span>
          </button>
        ) : (
          <p className="px-3 py-2 text-body-md text-faint">아직 대화가 없어요</p>
        )}

        <h2 className="pt-6 pb-1.5 pl-3 text-label-sm text-tertiary">바로 체험</h2>
        <button onClick={() => openPlay('rhythm')} className={cn(subRow, 'text-sub hover:bg-white/[0.03]')}>
          <GestureIcon kind="flick" className="size-5 shrink-0 text-mint-strong" />
          <span className="truncate">리듬 게임 · {RHYTHM_NAME}</span>
        </button>
        <button onClick={() => openPlay('game')} className={cn(subRow, 'text-sub hover:bg-white/[0.03]')}>
          <GestureIcon kind="tilt" className="size-5 shrink-0 text-mint-strong" />
          <span className="truncate">링 게임 · {GAME_NAME}</span>
        </button>
        <button onClick={() => openPlay('slides')} className={cn(subRow, 'text-sub hover:bg-white/[0.03]')}>
          <IconPresentationAnalytics className="size-5 shrink-0 text-mint-strong" aria-hidden />
          <span className="truncate">데모 발표</span>
        </button>
        <button onClick={() => go({ name: 'lab' })} aria-current={is('lab') ? 'page' : undefined} className={cn(subRow, is('lab') ? 'bg-surface text-foreground' : 'text-sub hover:bg-white/[0.03]')}>
          <Glyph src={A.ringIcon} size={20} />
          <span className="truncate">센서 랩</span>
        </button>
        {screens.map((m) => (
          <button key={m.id} onClick={() => openScreen(m)} className={cn(subRow, 'text-sub hover:bg-white/[0.03]')}>
            <IconStudioDisplay className="size-5 shrink-0 text-mint-strong" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{m.uiTitle ?? m.name}</span>
          </button>
        ))}
        {bridge.modeState?.dryRun && <p className="px-3 pt-4 text-body-sm text-faint">테스트 모드 · 실제 입력은 보내지 않아요</p>}
      </div>

      <button
        onClick={() => go({ name: 'profile' })}
        aria-current={is('profile') ? 'page' : undefined}
        className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors', is('profile') ? 'bg-surface' : 'hover:bg-white/[0.03]')}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-label-md">{profile.name.slice(0, 1)}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-label-md">{profile.name}</span>
          <span className="truncate text-body-sm text-tertiary">{!bridge.connected ? '맥 브리지 연결 안 됨' : ring.live ? `${bridge.status?.kind === 'ring' ? '오우라링' : '가상 링'} 연결됨` : '링 연결 안 됨'}</span>
        </span>
      </button>
    </aside>
  );
}
