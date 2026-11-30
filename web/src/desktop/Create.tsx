/** PC 02-0 새 기능 만들기: AI orb, category tiles (3 columns), and a composer to describe it directly. */
import { useState, type FormEvent } from 'react';
import { useApp } from '../nav';
import { AiOrb, CategoryTile, TILES } from '../screens/Customize';
import { A } from '../ui/assets';
import { Glyph } from '../ui/kit';
import { cn } from '@/lib/utils';

export function DesktopCreate() {
  const { bridge, chat, go, startChat, startChatText } = useApp();
  const [text, setText] = useState('');
  const { connected } = bridge;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    startChatText(text.trim());
  };

  return (
    <div className="flex min-h-full flex-1 flex-col items-center px-12">
      <div className="flex w-full max-w-[720px] flex-col items-center gap-6 pt-[72px] pb-10">
        <AiOrb />
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-title-lg">어떤 기능을 만들고 싶으신가요?</h1>
          <p className="text-body-md text-sub">카테고리를 고르면 AI가 질문하며 함께 설계해 드려요</p>
        </div>
        <div className="grid w-full grid-cols-3 gap-3">
          {TILES.filter((t) => t.id !== 'custom').map((t) => (
            <CategoryTile key={t.id} tile={t} onClick={() => startChat(t.id)} />
          ))}
        </div>
        {chat.messages.length > 0 && (
          <button onClick={() => go({ name: 'chat' })} className="flex items-center justify-center gap-1.5 rounded-full px-3 py-2 text-label-sm text-teal hover:bg-surface">
            진행 중인 대화로 돌아가기 · {chat.title}
          </button>
        )}
      </div>
      <div className="flex-1" />
      <form onSubmit={submit} className="sticky bottom-0 mb-12 flex h-14 w-full max-w-[640px] items-center gap-3 rounded-[28px] bg-surface-raised py-2 pr-2 pl-5 backdrop-blur-[20px]">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={connected ? '원하는 기능을 직접 말해 주세요' : '맥 브리지에 연결되면 대화할 수 있어요'}
          disabled={!connected}
          aria-label="원하는 기능"
          className="h-6 min-w-0 flex-1 bg-transparent text-body-md outline-none placeholder:text-tertiary disabled:opacity-60"
        />
        <button type="submit" disabled={!text.trim() || !connected} aria-label="보내기" className={cn('shrink-0 rounded-full transition-opacity', !connected && 'opacity-40')}>
          <Glyph src={A.send} size={40} />
        </button>
      </form>
    </div>
  );
}
