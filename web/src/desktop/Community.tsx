/** PC 03 커뮤니티 (+ 03-1 정렬 메뉴): search, category chips, sort menu, 4-column template grid. */
import { useMemo, useState } from 'react';
import { FILTERS, POSTS, POST_SORTS, filterPosts, postCategory, savedModeId, sortPosts, type PostSort } from '../community';
import { useFollows, useSaved } from '../local';
import { useApp } from '../nav';
import { A, PC_THUMB_ICON } from '../ui/assets';
import { Chip, Glyph, TemplateCardCompact } from '../ui/kit';
import { Menu, Page, PageHeader, SearchBox } from './parts';

export function DesktopCommunity({ initialFilter, initialQuery }: { initialFilter?: string; initialQuery?: string }) {
  const { go, bridge } = useApp();
  const saved = useSaved();
  const follows = useFollows();
  const [filter, setFilter] = useState(initialFilter ?? 'all');
  const [query, setQuery] = useState(initialQuery ?? '');
  const [sort, setSort] = useState<PostSort>('popular');
  const activeId = bridge.modeState?.activeModeId;
  const posts = useMemo(() => sortPosts(filterPosts(POSTS, { filter, query, saved, follows }), sort), [filter, query, sort, saved, follows]);

  return (
    <Page className="gap-6">
      <PageHeader title="커뮤니티" search={<SearchBox id="community-search" value={query} onChange={setQuery} />} />
      <div className="flex items-center gap-2">
        <div role="group" aria-label="카테고리" className="flex min-w-0 flex-1 flex-wrap gap-2">
          {FILTERS.map((f) => (
            <Chip key={f.id} selected={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
            </Chip>
          ))}
        </div>
        <Menu
          label="정렬"
          items={POST_SORTS}
          value={sort}
          onSelect={setSort}
          trigger={
            <button className="flex shrink-0 items-center gap-1 rounded-2xl py-1.5 pr-2 pl-3 text-label-md text-sub transition-colors hover:bg-surface data-[state=open]:bg-surface" aria-label={`정렬: ${POST_SORTS.find((s) => s.id === sort)?.label}`}>
              {POST_SORTS.find((s) => s.id === sort)?.label}
              <Glyph src={A.chevronRight16} size={16} className="rotate-90" />
            </button>
          }
        />
      </div>
      <div className="grid grid-cols-3 gap-x-5 gap-y-6 min-[1200px]:grid-cols-4">
        {posts.map((p) => (
          <TemplateCardCompact
            key={p.id}
            className="w-full rounded-[20px]"
            title={p.title}
            description={p.summary}
            meta={`@${p.handle}`}
            likes={p.likes}
            category={postCategory(p)}
            icon={PC_THUMB_ICON[postCategory(p)]}
            badge={activeId === savedModeId(p) ? '적용 중' : undefined}
            onClick={() => go({ name: 'post', id: p.id })}
          />
        ))}
      </div>
      {posts.length === 0 && (
        <p className="py-12 text-center text-body-md text-tertiary">
          {filter === 'saved' ? '저장한 템플릿이 없어요. 템플릿 상세에서 ‘저장’을 눌러보세요.' : filter === 'following' ? '팔로우한 제작자가 없어요.' : '검색 결과가 없어요.'}
        </p>
      )}
    </Page>
  );
}
