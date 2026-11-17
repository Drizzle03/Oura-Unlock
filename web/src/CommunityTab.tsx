import { useState } from 'react';
import type { Bridge } from './bridge';
import { FILTERS, POSTS, savedModeId, type CommunityFilter } from './community';
import { TemplateCard } from './TemplateCard';

/** Community tab: filter chips + vertical list of shared modes (fake data for now). */
export function Community({ bridge, openPost, startAi }: { bridge: Bridge; openPost: (id: string) => void; startAi: () => void }) {
  const [filter, setFilter] = useState<CommunityFilter | 'all'>('all');
  const posts = filter === 'all' ? POSTS : POSTS.filter((p) => p.filter === filter);
  const activeId = bridge.modeState?.activeModeId;

  return (
    <>
      <div className="row community-head">
        <h2>Community</h2>
        <button className="round-btn" onClick={startAi} aria-label="AI로 새 모드 만들기">
          +
        </button>
      </div>
      <div className="filter-row" role="tablist" aria-label="카테고리">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            role="tab"
            aria-selected={filter === f.id}
            className={`chip filter ${filter === f.id ? 'on' : ''}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="post-list">
        {posts.length === 0 && <p className="muted">이 카테고리에는 아직 게시물이 없어요.</p>}
        {posts.map((p) => (
          <TemplateCard
            key={p.id}
            author={`@${p.handle}`}
            avatarColor={p.avatarColor}
            title={p.title}
            tags={p.tags}
            description={p.description}
            hasScript={!!p.mode.script}
            likeId={`post:${p.id}`}
            likes={p.likes}
            downloads={p.downloads}
            active={activeId === savedModeId(p)}
            onOpen={() => openPost(p.id)}
          />
        ))}
      </div>
    </>
  );
}
