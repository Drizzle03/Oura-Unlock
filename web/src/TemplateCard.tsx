import { useLikes } from './likes';

export interface TemplateCardProps {
  /** Shown as given (community posts pass "@handle"). */
  author: string;
  avatarColor?: string;
  title: string;
  tags: string[];
  description: string;
  /** Key for the local heart. */
  likeId: string;
  likes?: number;
  downloads?: number;
  active?: boolean;
  hasScript?: boolean;
  onOpen: () => void;
  className?: string;
}

const formatCount = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n));

export function Avatar({ name, color }: { name: string; color?: string }) {
  const initial = name.replace(/^@/, '').trim().charAt(0).toUpperCase() || '?';
  return (
    <span className="avatar" style={{ background: color ?? 'var(--accent)' }} aria-hidden>
      {initial}
    </span>
  );
}

export function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
      <path
        d="M12 20.5s-7.5-4.4-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.7-7.5 10.1-7.5 10.1Z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
      <path
        d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Template / community card from the mockup: author, title, #tags, description, actions. */
export function TemplateCard(p: TemplateCardProps) {
  const { isLiked, toggle } = useLikes();
  const liked = isLiked(p.likeId);
  const likeCount = p.likes === undefined ? undefined : p.likes + (liked ? 1 : 0);

  return (
    <article className={`card tpl-card ${p.active ? 'is-active' : ''} ${p.className ?? ''}`}>
      <div className="tpl-author">
        <Avatar name={p.author} color={p.avatarColor} />
        <span className="tpl-handle">{p.author}</span>
        {p.active && <span className="tag on">사용 중</span>}
      </div>
      <h4>{p.title}</h4>
      {(p.tags.length > 0 || p.hasScript) && (
        <p className="tpl-tags">
          {p.hasScript && <span className="tag code-tag">코드 포함</span>}
          {p.tags.map((t) => (
            <span key={t}>#{t}</span>
          ))}
        </p>
      )}
      <p className="tpl-desc">{p.description}</p>
      <div className="tpl-actions">
        <button className="chip" onClick={p.onOpen}>
          자세히 보기
        </button>
        <span className="tpl-icons">
          <button
            className={`icon-count ${liked ? 'liked' : ''}`}
            aria-pressed={liked}
            aria-label={liked ? '좋아요 취소' : '좋아요'}
            onClick={() => toggle(p.likeId)}
          >
            <HeartIcon filled={liked} />
            {likeCount !== undefined && <span>{formatCount(likeCount)}</span>}
          </button>
          <button className="icon-count" aria-label="내려받기" onClick={p.onOpen}>
            <DownloadIcon />
            {p.downloads !== undefined && <span>{formatCount(p.downloads)}</span>}
          </button>
        </span>
      </div>
    </article>
  );
}
