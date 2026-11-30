/** 04-1 결과 확인 (시트): name, summary, gesture → action list, share toggle, apply. */
import { useEffect, useState } from 'react';
import { GESTURES, PERMISSIONS, type Mode } from '../../../shared/protocol.ts';
import { CodeView } from '../CodeView';
import { useShared } from '../local';
import { describeAction } from '../modes';
import { A } from '../ui/assets';
import { Btn, Glyph, KeyValueRow, ListGroup, Sheet, Toggle } from '../ui/kit';
import { cn } from '@/lib/utils';

export function ResultSheet({
  draft,
  open,
  onOpenChange,
  connected,
  onApply,
  onEdit,
}: {
  draft: Mode | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  connected: boolean;
  /** Saves + activates the (possibly renamed) draft. */
  onApply: (mode: Mode) => void;
  /** Back to the chat to keep changing it. */
  onEdit: () => void;
}) {
  const shared = useShared();
  const [name, setName] = useState(draft?.name ?? '');
  const [renaming, setRenaming] = useState(false);
  useEffect(() => {
    setName(draft?.name ?? '');
    setRenaming(false);
  }, [draft]);
  if (!draft) return null;
  const id = draft.id;

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={`설계 결과: ${draft.name}`} description="완성된 기능을 확인하고 링에 적용해요" className="gap-5">
      <div className="flex items-center gap-1.5 pt-1">
        {renaming ? (
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => setRenaming(false)}
            onKeyDown={(e) => e.key === 'Enter' && setRenaming(false)}
            aria-label="기능 이름"
            maxLength={40}
            className="h-8 min-w-0 flex-1 rounded-md bg-surface px-2 text-[22px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        ) : (
          <>
            <h2 className="min-w-0 truncate text-title-lg">{name || draft.name}</h2>
            <button onClick={() => setRenaming(true)} aria-label="이름 바꾸기" className="-m-1.5 rounded-full p-1.5 opacity-80 hover:opacity-100">
              <Glyph src={A.edit} size={16} />
            </button>
          </>
        )}
      </div>
      <p className="-mt-0 text-body-md text-sub">{draft.description}</p>

      <ListGroup>
        {draft.bindings.map((b) => (
          <div key={b.gesture} title={describeAction(b.action)}>
            <KeyValueRow k={GESTURES[b.gesture]?.label ?? b.gesture} v={b.label} />
          </div>
        ))}
        {draft.uiHash && <KeyValueRow k="화면" v={draft.uiTitle ?? '전용 화면 포함'} />}
        <KeyValueRow k="연결 기기" v="Mac" />
        {draft.permissions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 py-3">
            <span className="mr-auto text-body-md text-sub">필요한 권한</span>
            {draft.permissions.map((p) => (
              <span
                key={p}
                className={cn('rounded-full px-2.5 py-1 text-label-sm', PERMISSIONS[p]?.risk === 'high' ? 'bg-destructive/20 text-destructive-foreground' : 'bg-brand-tint text-teal')}
              >
                {PERMISSIONS[p]?.label ?? p}
              </span>
            ))}
          </div>
        )}
      </ListGroup>
      {draft.script && <CodeView code={draft.script} />}

      <label className="flex items-center gap-3">
        <span className="min-w-0 flex-1 text-label-md">
          커뮤니티에 공유하기
          <span className="block text-body-sm font-normal text-tertiary">이 기기에만 표시돼요 · 실제 업로드는 아직 없어요</span>
        </span>
        <Toggle checked={shared.has(id)} onCheckedChange={(v) => shared.set(id, v)} aria-label="커뮤니티에 공유하기" />
      </label>

      <div className="flex gap-2.5">
        <Btn variant="secondary" onClick={onEdit}>
          대화로 수정
        </Btn>
        <Btn onClick={() => onApply({ ...draft, name: name.trim() || draft.name })} disabled={!connected} className="min-w-0 flex-1">
          링에 적용하기
        </Btn>
      </div>
      {!connected && <p className="-mt-2 text-center text-body-sm text-tertiary">맥 브리지에 연결되면 적용할 수 있어요.</p>}
    </Sheet>
  );
}
