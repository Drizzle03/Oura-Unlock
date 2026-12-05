/** 02 Customize · 시작 (category tiles) and 03 AI 대화 (chat with the AI developer). */
import { AiChat } from '../AiChat';
import { CATEGORY_NAME } from '../community';
import { useApp } from '../nav';
import { CATEGORY_TILE_ICON, ORB, type Category } from '../ui/assets';
import { Glyph, TopBarMain } from '../ui/kit';
import { Body } from './shared';

export const TILES: { id: Category | 'custom'; title: string; sub: string }[] = [
  { id: 'health', title: '건강 관리', sub: '심박·스트레스 알림' },
  { id: 'activity', title: '운동 및 활동', sub: '운동 자동 감지·기록' },
  { id: 'sleep', title: '수면 관리', sub: '수면 루틴·스마트 알람' },
  { id: 'daily', title: '일상 편의 기능', sub: '제스처로 기기 제어' },
  { id: 'entertainment', title: '엔터테인먼트', sub: '게임·미디어 컨트롤러' },
  { id: 'custom', title: '직접 입력하기', sub: '원하는 기능을 자유롭게' },
];

/** The text sent as the first chat message for a tile (Figma 03-1 starts with "엔터테인먼트"). */
export const tileText = (c: Category | 'custom') => (c === 'custom' ? '' : (TILES.find((t) => t.id === c)?.title ?? CATEGORY_NAME[c]));

export function AiOrb() {
  return (
    <span aria-hidden className="relative block size-[100.8px] shrink-0">
      {/* expanding ripples behind the orb */}
      <span className="orb-ripple absolute top-[20.16px] left-[20.16px] size-[60.48px] rounded-full border border-mint/50" />
      <span className="orb-ripple absolute top-[20.16px] left-[20.16px] size-[60.48px] rounded-full border border-mint/40 [animation-delay:1.1s]" />
      <img src={ORB.glow} alt="" className="orb-glow absolute -inset-[17.14%] max-w-none" style={{ width: '134.28%', height: '134.28%' }} />
      <span className="orb-breathe absolute top-[20.16px] left-[20.16px] size-[60.48px]">
        <img src={ORB.core} alt="" className="absolute inset-0 size-full" />
        <img src={ORB.sparkle} alt="" className="orb-spin absolute top-[15.84px] left-[15.84px] size-[28.8px]" />
      </span>
      <img src={ORB.s1} alt="" className="orb-twinkle absolute top-[15.84px] left-[74.88px] size-[11.52px]" />
      <img src={ORB.s2} alt="" className="orb-twinkle absolute top-[74.88px] left-[15.84px] size-[7.92px] [animation-delay:700ms]" />
      <img src={ORB.s3} alt="" className="orb-twinkle absolute top-[70.56px] left-[84.96px] size-[6.48px] [animation-delay:1.3s]" />
    </span>
  );
}

/** "Category Tile": icon box + title + one-line hint. */
export function CategoryTile({ tile, onClick }: { tile: (typeof TILES)[number]; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="group relative flex min-w-0 flex-col items-start gap-3 rounded-lg bg-surface p-4 text-left transition-[background-color,transform,box-shadow] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform hover:z-10 hover:-translate-y-1 hover:scale-[1.03] hover:bg-surface-raised hover:shadow-[0_16px_40px_-16px_rgba(148,187,182,0.4)] active:scale-[0.99] active:duration-150 motion-reduce:transition-none motion-reduce:hover:transform-none"
    >
      <span className="grid size-10 place-items-center rounded-[10px] bg-brand-subtle transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110 motion-reduce:transition-none">
        <Glyph src={CATEGORY_TILE_ICON[tile.id]} size={24} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-label-md">{tile.title}</span>
        <span className="truncate text-body-sm text-tertiary">{tile.sub}</span>
      </span>
    </button>
  );
}

export function Customize() {
  const { go, openMenu, openLog, unread, startChat, chat } = useApp();
  return (
    <>
      <TopBarMain onMenu={openMenu} onLogo={() => go({ name: 'home' })} onBell={openLog} unread={unread} />
      <Body tabBar className="gap-9 pt-[9px]">
        <div className="flex flex-col items-center gap-3.5 text-center">
          <AiOrb />
          <h1 className="text-title-lg">어떤 기능을 만들고 싶으신가요?</h1>
          <p className="text-body-md text-sub">
            카테고리를 고르면 AI가 질문하며
            <br />
            나만의 링 기능을 함께 설계해 드려요
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {TILES.map((t) => (
            <CategoryTile key={t.id} tile={t} onClick={() => startChat(t.id)} />
          ))}
        </div>
        {chat.messages.length > 0 && (
          <button onClick={() => go({ name: 'chat' })} className="-mt-5 flex items-center justify-center gap-1.5 self-center rounded-full px-3 py-2 text-label-sm text-teal hover:bg-surface">
            진행 중인 대화로 돌아가기 · {chat.title}
          </button>
        )}
      </Body>
    </>
  );
}

export function ChatScreen({ keyboardOpen }: { keyboardOpen: boolean }) {
  const { bridge, chat, go, openMenu, openLog, unread, openScreen, openResult } = useApp();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBarMain onMenu={openMenu} onLogo={() => go({ name: 'home' })} onBell={openLog} unread={unread} />
      <AiChat chat={chat} bridge={bridge} keyboardOpen={keyboardOpen} onOpenScreen={openScreen} onOpenResult={openResult} />
    </div>
  );
}
