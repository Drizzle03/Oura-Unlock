/** PC 05 나의 템플릿: filter pills and a table (name, status, device, updated, more). */
import { useState } from 'react';
import type { Mode } from '../../../shared/protocol.ts';
import { cn } from '@/lib/utils';
import { useApp } from '../nav';
import { templateStatus, useMyTemplates, type TemplateFilter } from '../screens/MyTemplates';
import { ago } from '../screens/shared';
import { A } from '../ui/assets';
import { Glyph } from '../ui/kit';
import { Page, PageHeader, PillTabs, SearchBox } from './parts';

const COLS = 'grid grid-cols-[minmax(0,1fr)_160px_200px_120px_20px] items-center gap-4';

export function DesktopMyTemplates({ notice }: { notice?: string }) {
  const { bridge, chat, go, openMore } = useApp();
  const [filter, setFilter] = useState<TemplateFilter>('all');
  const [query, setQuery] = useState('');
  const { counts, visible, showDraft, shared } = useMyTemplates(filter);
  const q = query.trim().toLowerCase();
  const match = (...s: (string | undefined | null)[]) => !q || s.some((x) => x?.toLowerCase().includes(q));
  const rows = visible.filter((m) => match(m.name, m.description));
  const draftName = chat.lastDraft?.name ?? chat.title ?? '새 기능';
  const draft = showDraft && match(draftName, chat.lastDraft?.description);

  const updated = (m: Mode) => {
    const g = bridge.modeState?.grants.find((x) => x.modeId === m.id);
    return g ? ago(g.grantedAt) : m.builtin ? '기본 제공' : '—';
  };

  return (
    <Page className="gap-6">
      <PageHeader title="나의 템플릿" search={<SearchBox value={query} onChange={setQuery} />} />
      <PillTabs
        label="필터"
        value={filter}
        onChange={setFilter}
        items={[
          { id: 'all', label: `전체 ${counts.all}` },
          { id: 'active', label: `적용 중 ${counts.active}` },
          { id: 'shared', label: `공유 중 ${counts.shared}` },
          { id: 'draft', label: `만드는 중 ${counts.draft}` },
        ]}
      />
      {notice && (
        <p role="status" className="flex items-center gap-2 rounded-[10px] bg-brand-subtle px-4 py-3 text-body-sm text-mint animate-in fade-in slide-in-from-top-1">
          <Glyph src={A.check16} size={16} />
          <span className="min-w-0 truncate">{notice}</span>
        </p>
      )}
      <div role="table" aria-label="나의 템플릿" className="flex flex-col rounded-[16px] bg-surface px-6 py-2">
        <div role="row" className={cn(COLS, 'border-b border-line-subtle py-3 text-label-sm text-tertiary')}>
          <span role="columnheader">이름</span>
          <span role="columnheader">상태</span>
          <span role="columnheader">연결 기기</span>
          <span role="columnheader">수정일</span>
          <span role="columnheader" className="sr-only">
            더보기
          </span>
        </div>
        {!bridge.modeState && <p className="py-5 text-body-md text-tertiary">{bridge.connected ? '불러오는 중…' : '맥 브리지에 연결되면 내 템플릿을 볼 수 있어요.'}</p>}
        {draft && (
          <div role="row" className={cn(COLS, 'border-b border-line-subtle py-4 last:border-b-0')}>
            <button onClick={() => go({ name: 'chat' })} className="col-span-4 grid grid-cols-subgrid items-center text-left">
              <Name name={draftName} description={chat.lastDraft?.description ?? 'AI와 설계하는 중이에요 · 대화 이어하기'} />
              <span className="text-label-sm text-tertiary">만드는 중</span>
              <span className="text-body-md text-sub">Mac</span>
              <span className="text-body-md text-sub">진행 중</span>
            </button>
            <span />
          </div>
        )}
        {rows.map((m) => {
          const st = templateStatus(bridge, m, shared.has(m.id));
          return (
            <div key={m.id} role="row" className={cn(COLS, 'border-b border-line-subtle py-4 last:border-b-0')}>
              <button onClick={() => go({ name: 'mode', id: m.id })} className="col-span-4 grid grid-cols-subgrid items-center text-left">
                <Name name={m.name} description={m.description} />
                <span className={cn('truncate text-label-sm', st.kind === 'active' ? 'text-mint' : st.kind === 'shared' ? 'text-sub' : 'text-tertiary')}>{st.text}</span>
                <span className="truncate text-body-md text-sub">Mac</span>
                <span className="truncate text-body-md text-sub">{updated(m)}</span>
              </button>
              <button onClick={() => openMore(m)} aria-label={`${m.name} 더보기`} className="-m-2 rounded-full p-2 transition-colors hover:bg-white/5">
                <Glyph src={A.more} size={20} />
              </button>
            </div>
          );
        })}
        {bridge.modeState && rows.length === 0 && !draft && <p className="py-6 text-center text-body-md text-tertiary">해당하는 템플릿이 없어요.</p>}
      </div>
    </Page>
  );
}

function Name({ name, description }: { name: string; description: string }) {
  return (
    <span role="cell" className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-label-md">{name}</span>
      <span className="truncate text-body-sm text-tertiary">{description}</span>
    </span>
  );
}
