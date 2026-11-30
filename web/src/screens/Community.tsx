/** 06 Community: search, category chips, sortable template grid (fake feed until a backend exists). */
import { useMemo, useRef, useState } from 'react';
import { FILTERS, POSTS, filterPosts, postCategory, savedModeId, sortPosts } from '../community';
import { useFollows, useSaved } from '../local';
import { useApp } from '../nav';
import { A } from '../ui/assets';
import { Chip, ChipRow, Glyph, TemplateCardCompact } from '../ui/kit';
import { Body } from './shared';

type Sort = 'likes' | 'downloads';
const SORT_LABEL: Record<Sort, string> = { likes: '인기순', downloads: '가져오기순' };

export function Community({ initialFilter }: { initialFilter?: string }) {
  const { go, bridge } = useApp();
  const saved = useSaved();
  const follows = useFollows();
  const [filter, setFilter] = useState(initialFilter ?? 'all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('likes');
  const searchRef = useRef<HTMLInputElement>(null);
  const activeId = bridge.modeState?.activeModeId;

  const posts = useMemo(() => sortPosts(filterPosts(POSTS, { filter, query, saved, follows }), sort), [filter, query, sort, saved, follows]);

  return (
    <Body tabBar className="gap-4 pt-[max(62px,calc(env(safe-area-inset-top)+19px))]">
      <h1 className="text-title-lg">커뮤니티</h1>
      <label className="flex h-11 items-center gap-2 rounded-full bg-surface-raised px-4 focus-within:ring-2 focus-within:ring-ring/60">
        <Glyph src={A.search20} size={20} />
        <input
          ref={searchRef}
          id="community-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="템플릿, 기능, 제작자 검색"
          aria-label="템플릿 검색"
          className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-[14px] placeholder:text-tertiary [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      <ChipRow label="카테고리">
        {FILTERS.map((f) => (
          <Chip key={f.id} selected={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label}
          </Chip>
        ))}
      </ChipRow>
      <div className="flex items-center">
        <p className="min-w-0 flex-1 text-body-sm text-tertiary">템플릿 {posts.length}개</p>
        <button
          onClick={() => setSort((s) => (s === 'likes' ? 'downloads' : 'likes'))}
          className="-mr-2 flex items-center gap-1 rounded-2xl py-1.5 pr-2 pl-3 text-label-sm text-sub hover:bg-surface"
          aria-label={`정렬: ${SORT_LABEL[sort]} (눌러서 바꾸기)`}
        >
          {SORT_LABEL[sort]}
          <Glyph src={A.chevronRight} size={16} className="rotate-90" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {posts.map((p) => (
          <TemplateCardCompact
            key={p.id}
            className="w-full"
            title={p.title}
            description={p.summary}
            meta={`@${p.handle}`}
            likes={p.likes}
            category={postCategory(p)}
            badge={activeId === savedModeId(p) ? '적용 중' : undefined}
            onClick={() => go({ name: 'post', id: p.id })}
          />
        ))}
      </div>
      {posts.length === 0 && (
        <p className="py-8 text-center text-body-sm text-tertiary">
          {filter === 'saved' ? '저장한 템플릿이 없어요. 템플릿 상세에서 ‘저장’을 눌러보세요.' : filter === 'following' ? '팔로우한 제작자가 없어요.' : '검색 결과가 없어요.'}
        </p>
      )}
    </Body>
  );
}
