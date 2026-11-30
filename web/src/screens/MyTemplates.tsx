/** 05-1 My Templates (+ 05-2 더보기 sheet): the user's modes with status and actions. */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { Mode } from '../../../shared/protocol.ts';
import type { Bridge } from '../bridge';
import { useShared } from '../local';
import { useApp } from '../nav';
import { A, ROW_ICON } from '../ui/assets';
import { Chip, ChipRow, Glyph, ListGroup, MenuRow, Sheet, Thumb, TopBarAction, TopBarSub } from '../ui/kit';
import { cn } from '@/lib/utils';
import { Body, ago, modeCategory } from './shared';

export type TemplateFilter = 'all' | 'active' | 'shared' | 'draft';
type Filter = TemplateFilter;

/** Status line under a template (Figma: 링에 적용 중 / 커뮤니티 공유 중 / 만드는 중). */
export function templateStatus(bridge: Bridge, mode: Mode, shared: boolean) {
  const st = bridge.modeState;
  const grant = st?.grants.find((g) => g.modeId === mode.id);
  const when = grant ? ` · ${ago(grant.grantedAt)}` : '';
  if (st?.activeModeId === mode.id) return { kind: 'active' as const, text: '링에 적용 중', when };
  if (shared) return { kind: 'shared' as const, text: '커뮤니티 공유 중', when };
  if (mode.builtin) return { kind: 'saved' as const, text: '기본 템플릿', when: '' };
  if (mode.id.startsWith('c-')) return { kind: 'saved' as const, text: '커뮤니티에서 가져옴', when };
  return { kind: 'saved' as const, text: '저장됨', when };
}

export function StatusLine({ status }: { status: ReturnType<typeof templateStatus> | { kind: 'draft'; text: string; when: string } }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-body-sm">
      {status.kind === 'active' && <Glyph src={A.statusDot} size={6} />}
      {status.kind === 'shared' && <Glyph src={A.share12} size={12} />}
      {status.kind === 'draft' && <Glyph src={A.chat12} size={12} />}
      <span className={cn('truncate font-medium', status.kind === 'active' ? 'text-mint' : status.kind === 'shared' ? 'text-teal' : 'text-tertiary')}>{status.text}</span>
      {status.when && <span className="shrink-0 text-faint">{status.when}</span>}
    </span>
  );
}

/**
 * The user's templates (own first, then built-ins) with the filter counts and
 * the in-progress AI draft; shared by the mobile list and the PC table.
 */
export function useMyTemplates(filter: Filter) {
  const { bridge, chat } = useApp();
  const shared = useShared();
  const modes = bridge.modeState?.modes ?? [];
  const mine = modes.filter((m) => !m.builtin);
  const builtins = modes.filter((m) => m.builtin);
  const activeId = bridge.modeState?.activeModeId;
  const savedIds = new Set(modes.map((m) => m.id));
  // The open AI conversation counts as "만드는 중" until its draft is saved.
  const drafting = chat.messages.length > 0 && !(chat.lastDraft && savedIds.has(chat.lastDraft.id));

  const all = [...mine, ...builtins];
  const counts: Record<Filter, number> = {
    all: all.length + (drafting ? 1 : 0),
    active: all.filter((m) => m.id === activeId).length,
    shared: all.filter((m) => shared.has(m.id)).length,
    draft: drafting ? 1 : 0,
  };
  const visible = all.filter((m) => (filter === 'all' ? true : filter === 'active' ? m.id === activeId : filter === 'shared' ? shared.has(m.id) : false));
  const showDraft = drafting && (filter === 'all' || filter === 'draft');
  return { all, mine, counts, visible, showDraft, drafting, shared };
}

export function MyTemplates({ notice }: { notice?: string }) {
  const { bridge, back, go, startChat, openMore, chat } = useApp();
  const [filter, setFilter] = useState<Filter>('all');
  const { counts, visible, showDraft, shared } = useMyTemplates(filter);

  return (
    <>
      <TopBarSub title="My Templates" onBack={back} action={<TopBarAction label="새 기능 만들기" icon={A.plus24} onClick={() => startChat()} />} />
      <Body tabBar className="gap-5 pt-[9px]">
        <ChipRow label="필터">
          {(
            [
              ['all', '전체'],
              ['active', '적용 중'],
              ['shared', '공유'],
              ['draft', '만드는 중'],
            ] as const
          ).map(([id, label]) => (
            <Chip key={id} selected={filter === id} onClick={() => setFilter(id)}>
              {label} {counts[id]}
            </Chip>
          ))}
        </ChipRow>
        {notice && (
          <p role="status" className="flex items-center gap-2 rounded-[10px] bg-brand-subtle px-4 py-3 text-body-sm text-mint animate-in fade-in slide-in-from-top-1">
            <Glyph src={A.check16} size={16} />
            <span className="min-w-0 truncate">{notice}</span>
          </p>
        )}
        {!bridge.modeState && <p className="text-body-sm text-tertiary">{bridge.connected ? '불러오는 중…' : '맥 브리지에 연결되면 내 템플릿을 볼 수 있어요.'}</p>}
        <ul className="flex flex-col [&>*+*]:border-t [&>*+*]:border-line-subtle">
          {showDraft && (
            <li className="flex items-center gap-3.5 py-4">
              <button onClick={() => go({ name: 'chat' })} className="flex min-w-0 flex-1 items-center gap-3.5 text-left">
                <Thumb category={chat.lastDraft ? modeCategory(chat.lastDraft) : 'daily'} className="size-14 shrink-0 rounded-[10px] bg-[linear-gradient(135deg,#233632_0%,#0e1111_71%)]" iconSize={24} />
                <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                  <span className="truncate text-label-md">{chat.lastDraft?.name ?? chat.title ?? '새 기능'}</span>
                  <span className="truncate text-body-sm text-tertiary">{chat.lastDraft?.description ?? 'AI와 설계하는 중이에요'}</span>
                  <StatusLine status={{ kind: 'draft', text: '만드는 중 · 대화 이어하기', when: '' }} />
                </span>
              </button>
            </li>
          )}
          {visible.map((m) => (
            <li key={m.id} className="flex items-center gap-3.5 py-4">
              <button onClick={() => go({ name: 'mode', id: m.id })} className="flex min-w-0 flex-1 items-center gap-3.5 text-left">
                <span className="grid size-14 shrink-0 place-items-center rounded-[10px] bg-[linear-gradient(135deg,#233632_0%,#0e1111_71%)]">
                  <Glyph src={ROW_ICON[modeCategory(m)]} size={24} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                  <span className="truncate text-label-md">{m.name}</span>
                  <span className="line-clamp-1 text-body-sm text-tertiary">{m.description}</span>
                  <StatusLine status={templateStatus(bridge, m, shared.has(m.id))} />
                </span>
              </button>
              <button onClick={() => openMore(m)} aria-label={`${m.name} 더보기`} className="-m-2 rounded-full p-2 transition-opacity active:opacity-60">
                <Glyph src={A.more} size={22} />
              </button>
            </li>
          ))}
        </ul>
        {bridge.modeState && visible.length === 0 && !showDraft && <p className="py-6 text-center text-body-sm text-tertiary">해당하는 템플릿이 없어요.</p>}
      </Body>
    </>
  );
}

/** 05-2 더보기 sheet. */
export function MoreSheet({ mode, open, onOpenChange }: { mode: Mode | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { bridge, editWithAi } = useApp();
  const shared = useShared();
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setConfirmDelete(false), [mode, open]);
  if (!mode) return null;
  const { send, connected } = bridge;
  const status = templateStatus(bridge, mode, shared.has(mode.id));
  const active = bridge.modeState?.activeModeId === mode.id;
  const close = () => onOpenChange(false);

  const duplicate = () => {
    const id = `${mode.id.replace(/-copy-\w+$/, '')}-copy-${Math.random().toString(36).slice(2, 6)}`;
    send({ type: 'mode.save', mode: { ...mode, id, name: `${mode.name} (복사본)`, builtin: false, author: mode.builtin ? '나' : mode.author } });
    toast(`‘${mode.name}’을 복제했어요`);
    close();
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={`${mode.name} 더보기`} className="gap-4">
      <div className="flex items-center gap-3 py-1">
        <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-[linear-gradient(135deg,#233632_0%,#0e1111_71%)]">
          <Glyph src={ROW_ICON[modeCategory(mode)]} size={17} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-label-md">{mode.name}</span>
          <span className="truncate text-body-sm text-tertiary">
            {status.text}
            {status.when}
          </span>
        </span>
      </div>
      <ListGroup>
        <MenuRow
          icon={A.apply}
          label={active ? '적용 해제하기' : '링에 적용하기'}
          disabled={!connected}
          onClick={() => {
            send(active ? { type: 'mode.deactivate' } : { type: 'mode.activate', id: mode.id });
            close();
          }}
        />
        <MenuRow
          icon={A.chat20}
          label="AI와 대화하며 수정"
          onClick={() => {
            close();
            editWithAi(mode);
          }}
        />
        <MenuRow icon={A.copy} label="복제해서 새로 만들기" disabled={!connected} onClick={duplicate} />
        <MenuRow
          icon={A.share20}
          label={shared.has(mode.id) ? '공유 중지' : '커뮤니티에 공유하기'}
          onClick={() => {
            shared.set(mode.id, !shared.has(mode.id));
            close();
          }}
        />
      </ListGroup>
      {!mode.builtin && (
        <div className="rounded-lg bg-surface px-4">
          <MenuRow
            icon={A.trash}
            label={confirmDelete ? '한 번 더 누르면 삭제돼요' : '삭제'}
            danger
            disabled={!connected}
            onClick={() => {
              if (!confirmDelete) return setConfirmDelete(true);
              send({ type: 'mode.delete', id: mode.id });
              shared.set(mode.id, false);
              close();
            }}
          />
        </div>
      )}
    </Sheet>
  );
}
