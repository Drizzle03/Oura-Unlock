/**
 * PC 02 AI 커스텀: the conversation in the middle (same AiChat transcript, work
 * panel, previews and estimate as mobile) and the 기능 설계도 panel on the right.
 */
import { toast } from 'sonner';
import { GESTURES } from '../../../shared/protocol.ts';
import { AiChat, blueprintOf } from '../AiChat';
import { useApp } from '../nav';
import { A } from '../ui/assets';
import { Btn, Glyph } from '../ui/kit';
import { cn } from '@/lib/utils';
import { Menu } from './parts';

export function DesktopAiCustom() {
  const { bridge, chat, go, openScreen, openResult } = useApp();
  const bp = blueprintOf(chat, bridge.connected);
  const draft = chat.lastDraft;

  const saveTemplate = () => {
    if (!draft) return;
    bridge.send({ type: 'mode.save', mode: { ...draft, builtin: false } });
    toast(`‘${draft.name}’을 나의 템플릿에 저장했어요`, { action: { label: '보기', onClick: () => go({ name: 'templates' }) } });
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="mx-auto flex w-full max-w-[688px] shrink-0 items-center gap-3 px-6 pt-9 pb-2">
          <h1 className="min-w-0 flex-1 truncate text-title-sm">{chat.title ?? (chat.base ? `${chat.base.name} 수정` : '새 기능 만들기')}</h1>
          <Menu
            label="대화 메뉴"
            items={[{ id: 'new', label: '새 대화 시작하기' }]}
            onSelect={() => {
              chat.reset();
              go({ name: 'custom' });
            }}
            trigger={
              <button aria-label="대화 메뉴" className="-m-2 rounded-full p-2 transition-colors hover:bg-white/5">
                <Glyph src={A.more} size={20} />
              </button>
            }
          />
        </div>
        <AiChat chat={chat} bridge={bridge} onOpenScreen={openScreen} onOpenResult={openResult} variant="desktop" />
      </div>

      <aside aria-label="기능 설계도" className="flex w-[400px] shrink-0 flex-col gap-5 overflow-y-auto bg-[rgb(9_11_12/0.5)] px-7 pt-9 pb-8">
        <div className="flex items-center gap-2">
          <Glyph src={A.sparkle16} size={18} />
          <h2 className="min-w-0 flex-1 text-title-sm">기능 설계도</h2>
          <span className="shrink-0 text-label-sm text-mint">{bp.done ? '설계 완료' : `${bp.filled} / ${bp.fields.length} 완성`}</span>
        </div>
        <div className="h-1 overflow-hidden rounded-[2px] bg-surface" role="progressbar" aria-valuemin={0} aria-valuemax={bp.fields.length} aria-valuenow={bp.filled} aria-label="설계 진행">
          <div className="h-full rounded-[2px] bg-mint-strong transition-[width] duration-500 ease-out" style={{ width: `${(bp.filled / bp.fields.length) * 100}%` }} />
        </div>
        <div className="grid grid-cols-2 gap-2.5 rounded-[16px] bg-surface p-3">
          {bp.fields.map((f) => (
            <div key={f.label} className="flex min-w-0 flex-col gap-0.5 rounded-[10px] bg-surface px-3 py-2.5">
              <span className="text-label-sm text-tertiary">{f.label}</span>
              <span className={cn('truncate text-label-md', !f.value && 'text-faint')}>{f.value ?? '선택 중…'}</span>
            </div>
          ))}
        </div>

        <h3 className="text-label-md text-sub">제스처 미리보기</h3>
        {draft && draft.bindings.length > 0 ? (
          <ul className="flex flex-col rounded-[16px] bg-surface px-4 py-1 [&>*+*]:border-t [&>*+*]:border-line-subtle">
            {draft.bindings.map((b) => (
              <li key={b.gesture} className="flex items-center gap-3 py-3 text-body-md">
                <span className="min-w-0 flex-1 text-sub">{GESTURES[b.gesture]?.label ?? b.gesture}</span>
                <span className="max-w-[60%] text-right font-medium wrap-anywhere">{b.label}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-[16px] bg-surface px-4 py-3.5 text-body-md text-tertiary">
            {draft?.script ? '제스처 연결 없이 코드로 동작해요.' : 'AI와 대화하며 설계가 끝나면 제스처가 여기에 보여요.'}
          </p>
        )}

        <div className="flex-1" />
        <div className="flex flex-col gap-2.5">
          <Btn className="w-full" disabled={!draft} onClick={() => draft && openResult(draft)}>
            링에 적용하기
          </Btn>
          <Btn variant="secondary" className="w-full" disabled={!draft || !bridge.connected} onClick={saveTemplate}>
            템플릿으로 저장
          </Btn>
        </div>
      </aside>
    </div>
  );
}
