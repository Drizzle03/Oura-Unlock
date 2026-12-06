/** 07-1 템플릿 상세 (community posts and saved modes) and 07-2 내 링에 가져오기 (시트). */
import { IconPlay as IconPlayFilled } from '@central-icons-react/round-filled-radius-3-stroke-2';
import { useState } from 'react';
import { toast } from 'sonner';
import { GESTURES, type Mode } from '../../../shared/protocol.ts';
import { Badge } from '@/components/ui/badge';
import { CodeView } from '../CodeView';
import { CATEGORY_NAME, POSTS, postCategory, postForMode, savedModeId, type CommunityPost } from '../community';
import { useLikes } from '../likes';
import { useFollows, useProfile, useSaved } from '../local';
import { GRANT_STATUS_LABEL, GRANT_STATUS_VARIANT, describeAction, grantStatus } from '../modes';
import type { Bridge } from '../bridge';
import { useApp, type App, type Play } from '../nav';
import { PermissionList } from '../PermissionList';
import { A, THUMB_ICON, type Category } from '../ui/assets';
import { Btn, Glyph, LetterAvatar, ListGroup, SectionHeader, Sheet, Stats, TopBarAction, TopBarSub, formatCount } from '../ui/kit';
import { cn } from '@/lib/utils';
import { BottomBar, modeCategory, ringInfo } from './shared';

function Hero({ category, label, art, tag, onTag }: { category: Category; label: string; art?: string; tag?: string; onTag?: () => void }) {
  return (
    <div className="relative h-[188px] shrink-0 overflow-hidden rounded-xl bg-[linear-gradient(152deg,#567b73_0%,#0e1111_71.4%)]">
      {art ? (
        <img src={art} alt="" aria-hidden className="absolute inset-0 size-full object-cover" />
      ) : (
        <Glyph src={category === 'entertainment' ? A.game72 : THUMB_ICON[category]} size={72} className="absolute top-[58px] left-1/2 -translate-x-1/2" />
      )}
      <span className={cn('absolute top-4 left-4 rounded-full px-2.5 py-1 text-label-sm text-teal', art ? 'bg-surface' : 'bg-black')}>{label}</span>
      {tag && onTag && (
        <button onClick={onTag} className="absolute right-3 bottom-3 flex items-center gap-1 rounded-xl bg-[rgb(9_11_12/0.6)] px-2.5 py-[5px] text-label-sm text-white backdrop-blur-[6px] transition-transform active:scale-95">
          {tag}
        </button>
      )}
    </div>
  );
}

export const share = async (title: string) => {
  const text = `Oura Unlock 템플릿: ${title}`;
  try {
    if (navigator.share) await navigator.share({ title, text });
    else {
      await navigator.clipboard.writeText(text);
      toast('템플릿 이름을 복사했어요');
    }
  } catch {
    /* cancelled */
  }
};

export type DetailTarget = { kind: 'post' | 'mode'; id: string };

/** Templates that come with their own in-app screen: the one button after import opens it. */
export const TEMPLATE_PLAY: Record<string, { play: Play; label: string }> = {
  dodge: { play: 'dodge', label: '게임 시작하기' },
  ppt: { play: 'slides', label: '발표 시작하기' },
};

/**
 * The hero's "바로 플레이": puts the template on the ring (importing it first if needed)
 * and opens its screen in one tap.
 */
export function playNow(d: NonNullable<ReturnType<typeof useTemplateDetail>>, app: Pick<App, 'bridge' | 'importPost' | 'openPlay'>) {
  if (!d.play) return;
  if (!d.installed && d.post) app.importPost(d.post);
  else if (!d.active) app.bridge.send({ type: 'mode.activate', id: d.mode.id });
  app.openPlay(d.play.play);
}

/** Opens a template's screen, putting the template on the ring first if it isn't. */
export function playTemplate(mode: Mode, active: boolean, play: Play, send: Bridge['send'], openPlay: App['openPlay']) {
  if (!active) send({ type: 'mode.activate', id: mode.id });
  openPlay(play);
}

/** Everything the template detail shows, for a community post or a saved mode (mobile 07-1 and PC 04). */
export function useTemplateDetail(target: DetailTarget) {
  const { bridge } = useApp();
  const { modeState, staleGrants } = bridge;
  const { isLiked, toggle } = useLikes();
  const saved = useSaved();
  const follows = useFollows();

  const post = target.kind === 'post' ? POSTS.find((p) => p.id === target.id) : undefined;
  const savedCopy = post ? modeState?.modes.find((m) => m.id === savedModeId(post)) : modeState?.modes.find((m) => m.id === target.id);
  const mode: Mode | undefined = savedCopy ?? (post ? { ...post.mode, id: savedModeId(post), builtin: false } : undefined);
  if (!mode) return null;

  const installed = !!savedCopy;
  const active = modeState?.activeModeId === mode.id;
  const category = post ? postCategory(post) : modeCategory(mode);
  const likeId = post ? `post:${post.id}` : `mode:${mode.id}`;
  const liked = isLiked(likeId);
  const gs = modeState ? grantStatus(modeState, mode, staleGrants) : mode.permissions.length ? 'needed' : 'none_needed';
  const hasGrant = !!modeState?.grants.some((g) => g.modeId === mode.id);
  const handle = post ? post.handle : mode.author.replace(/^@/, '');
  const byAuthor = post ? POSTS.filter((p) => p.handle === post.handle).length : 0;
  // The dodge template comes with its own in-app game (also when opened from My Templates).
  const source = post ?? postForMode(mode);
  const isDodge = source?.id === 'dodge';
  const play = source ? TEMPLATE_PLAY[source.id] : undefined;
  /** A picture of the template's own screen, when it has one. */
  const art = source ? ({ dodge: A.dodgeArt, ppt: A.pptArt } as Record<string, string>)[source.id] : undefined;
  const tags = post?.tags ?? mode.tags ?? [];
  return { post, mode, installed, active, category, likeId, liked, toggleLike: () => toggle(likeId), gs, hasGrant, handle, byAuthor, isDodge, play, art, tags, saved, follows };
}

export function TemplateDetail({ target }: { target: DetailTarget }) {
  const app = useApp();
  const { bridge, back, openImport, openPlay, openScreen, editWithAi } = app;
  const { send, connected } = bridge;
  const d = useTemplateDetail(target);
  if (!d) {
    return (
      <>
        <TopBarSub title="템플릿 상세" onBack={back} />
        <p className="px-6 pt-10 text-center text-body-md text-tertiary">{connected ? '이 템플릿을 찾을 수 없어요. 삭제됐을 수 있어요.' : '연결되면 볼 수 있어요.'}</p>
      </>
    );
  }
  const { post, mode, installed, active, category, liked, toggleLike, gs, hasGrant, handle, byAuthor, play, art, tags, saved, follows } = d;

  return (
    <div className="flex min-h-full flex-col">
      <TopBarSub title="템플릿 상세" onBack={back} action={<TopBarAction label="공유하기" icon={A.shareAction} onClick={() => share(mode.name)} />} />
      <div className="flex flex-col gap-5 px-6 pt-[9px] pb-6">
        <Hero
          category={category}
          label={post ? CATEGORY_NAME[post.filter] : CATEGORY_NAME[category]}
          art={art}
          tag={play ? '▶ 바로 플레이' : mode.uiHash && installed ? (mode.uiTitle ?? '화면 열기') : undefined}
          onTag={play ? () => playNow(d, app) : () => openScreen(mode)}
        />

        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <h1 className="min-w-0 flex-1 text-title-lg wrap-anywhere">{post?.title ?? mode.name}</h1>
            <button onClick={toggleLike} aria-pressed={liked} aria-label={liked ? '좋아요 취소' : '좋아요'} className="flex shrink-0 flex-col items-center">
              <span key={liked ? 'on' : 'off'} className={cn('block', liked && 'animate-[heart-pop_320ms_ease-out]')}>
                <Glyph src={A.heart26} size={26} className={cn(!liked && !post && 'opacity-30 grayscale')} />
              </span>
              <span className="text-label-sm text-sub">{post ? formatCount(post.likes + (liked ? 1 : 0)) : '좋아요'}</span>
            </button>
          </div>
          <div className="flex items-center gap-2.5">
            <LetterAvatar text={handle} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-label-md">{post ? `@${post.handle}` : mode.author}</span>
              <span className="truncate text-body-sm text-tertiary">{post ? `템플릿 ${byAuthor}개 · 가져오기 ${formatCount(post.downloads)}` : mode.builtin ? '기본 템플릿' : '내 템플릿'}</span>
            </div>
            {post && (
              <Btn size="sm" variant={follows.has(post.handle) ? 'surface' : 'secondary'} onClick={() => follows.toggle(post.handle)} aria-pressed={follows.has(post.handle)}>
                {follows.has(post.handle) ? '팔로잉' : '팔로우'}
              </Btn>
            )}
          </div>
        </div>

        <Stats
          items={
            post
              ? [
                  { value: formatCount(post.downloads), label: '가져오기' },
                  { value: mode.bindings.length || (mode.script ? '코드' : 0), label: '제스처' },
                  { value: installed ? (active ? '적용 중' : '저장됨') : '—', label: '내 링' },
                ]
              : [
                  { value: mode.bindings.length || (mode.script ? '코드' : 0), label: '제스처' },
                  { value: mode.permissions.length, label: '필요한 권한' },
                  { value: active ? '적용 중' : '대기', label: '상태', accent: active },
                ]
          }
        />

        {(tags.length > 0 || mode.script) && (
          <p className="flex flex-wrap gap-x-3 text-body-md text-teal">
            {tags.map((t) => (
              <span key={t}>#{t}</span>
            ))}
            {mode.script && <span>#코드 포함</span>}
          </p>
        )}
        <p className="text-body-md break-keep text-sub">{post?.description ?? mode.description}</p>

        <SectionHeader title="이렇게 써요" />
        <ListGroup>
          {mode.bindings.map((b) => (
            <div key={b.gesture} className="flex items-center gap-3 py-3 text-body-md" title={describeAction(b.action)}>
              <span className="min-w-0 flex-1 text-sub">{GESTURES[b.gesture]?.label ?? b.gesture}</span>
              <span className="text-right font-medium wrap-anywhere">{b.label}</span>
              {active && (
                <Btn size="sm" variant="secondary" className="h-7 px-2.5" disabled={!connected} onClick={() => send({ type: 'action.test', gesture: b.gesture })} aria-label={`${b.label} 테스트`}>
                  테스트
                </Btn>
              )}
            </div>
          ))}
          {mode.bindings.length === 0 && <p className="py-3 text-body-md text-sub">아래 코드가 알아서 동작해요.</p>}
        </ListGroup>
        {mode.script && <CodeView code={mode.script} note="제스처 연결로 표현할 수 없는 동작을 코드로 실행해요." />}

        <SectionHeader title={<span className="flex items-center gap-2">필요한 권한 <Badge variant={GRANT_STATUS_VARIANT[gs]}>{GRANT_STATUS_LABEL[gs]}</Badge></span>} />
        {mode.permissions.length === 0 ? <p className="-mt-2 text-body-sm text-tertiary">특별한 권한이 필요 없어요.</p> : <PermissionList permissions={mode.permissions} />}

        <p className="flex items-center gap-2 text-body-sm text-sub">
          <Glyph src={A.check16} size={16} />
          Oura Ring을 끼고 맥에서 바로 쓸 수 있어요
        </p>
        {(installed || hasGrant) && (
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
            {installed && (
              <Btn size="sm" variant="ghost" onClick={() => editWithAi(mode)}>
                AI와 대화하며 수정
              </Btn>
            )}
            {hasGrant && (
              <Btn size="sm" variant="ghost" className="text-destructive-foreground" onClick={() => send({ type: 'permission.revoke', modeId: mode.id })}>
                권한 철회
              </Btn>
            )}
          </div>
        )}
      </div>

      <BottomBar className="items-center">
        {post && (
          <button onClick={() => saved.toggle(post.id)} aria-pressed={saved.has(post.id)} className="flex h-12 w-[52px] shrink-0 flex-col items-center justify-center gap-0.5">
            <Glyph src={A.bookmark22} size={22} tint={saved.has(post.id)} className={saved.has(post.id) ? 'text-mint-strong' : undefined} />
            <span className={cn('text-label-sm', saved.has(post.id) ? 'text-mint' : 'text-sub')}>{saved.has(post.id) ? '저장됨' : '저장'}</span>
          </button>
        )}
        {!installed && post ? (
          <Btn className="min-w-0 flex-1" onClick={() => openImport(post)}>
            내 링에 가져오기
          </Btn>
        ) : play ? (
          // A template with its own screen: once on the ring, the one button opens it.
          <>
            <Btn className="min-w-0 flex-1" onClick={() => playTemplate(mode, active, play.play, send, openPlay)}>
              {play.label}
            </Btn>
            {active && (
              <Btn variant="secondary" className="shrink-0 px-5" disabled={!connected} onClick={() => send({ type: 'mode.deactivate' })}>
                적용 해제
              </Btn>
            )}
          </>
        ) : active ? (
          <Btn variant="secondary" className="min-w-0 flex-1" disabled={!connected} onClick={() => send({ type: 'mode.deactivate' })}>
            적용 해제하기
          </Btn>
        ) : (
          <Btn className="min-w-0 flex-1" disabled={!connected} onClick={() => send({ type: 'mode.activate', id: mode.id })}>
            링에 적용하기
          </Btn>
        )}
        {installed && mode.uiHash && (
          <Btn variant="secondary" className="px-4" onClick={() => openScreen(mode)} aria-label={mode.uiTitle ?? '화면 열기'}>
            <IconPlayFilled className="size-4" aria-hidden />
          </Btn>
        )}
      </BottomBar>
    </div>
  );
}

/** 07-2: choose "as is" or "customize with AI", then save (+ activate). */
export function ImportSheet({ post, open, onOpenChange }: { post: CommunityPost | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { bridge, importPost, editWithAi, go } = useApp();
  const { profile } = useProfile();
  const [choice, setChoice] = useState<'asis' | 'ai'>('asis');
  if (!post) return null;
  const ring = ringInfo(bridge, profile.name);

  const option = (id: 'asis' | 'ai', icon: string, title: string, sub: string) => {
    const on = choice === id;
    return (
      <button
        role="radio"
        aria-checked={on}
        onClick={() => setChoice(id)}
        className={cn('flex h-[72px] items-center gap-3.5 rounded-lg border bg-surface p-4 text-left transition-colors', on ? 'border-mint-strong' : 'border-transparent')}
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-surface">
          <Glyph src={icon} size={20} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-label-md">{title}</span>
          <span className="truncate text-body-sm text-tertiary">{sub}</span>
        </span>
        {on ? (
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-mint-strong">
            <Glyph src={A.check14Dark} size={14} />
          </span>
        ) : (
          <span className="size-5 shrink-0 rounded-full border-[1.5px] border-line-strong" />
        )}
      </button>
    );
  };

  const run = () => {
    const mode = importPost(post);
    onOpenChange(false);
    if (choice === 'ai') editWithAi(mode);
    else go({ name: 'applied', modeId: mode.id });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={`${post.title} 가져오기`} className="gap-4">
      <h2 className="pt-1 text-title-md">{post.title} 가져오기</h2>
      <div className="flex items-center gap-3 rounded-lg bg-surface px-4 py-3">
        <img src={A.ringPng} alt="" aria-hidden className="size-10 shrink-0 object-cover" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-body-sm text-tertiary">적용할 링</span>
          <span className="truncate text-label-md">{ring.name}</span>
        </span>
        <button
          onClick={() => {
            onOpenChange(false);
            go({ name: 'lab' });
          }}
          className="shrink-0 rounded-full px-2 py-1 text-label-sm text-teal hover:bg-surface"
        >
          변경
        </button>
      </div>
      <div role="radiogroup" aria-label="가져오는 방법" className="flex flex-col gap-4">
        {option('asis', A.apply, '그대로 쓰기', '지금 모습 그대로 내 링에 적용해요')}
        {option('ai', A.sparkle20, '내게 맞게 바꿔서 쓰기', 'AI와 대화하며 제스처나 동작을 바꿔요')}
      </div>
      <Btn className="w-full" disabled={!bridge.connected} onClick={run}>
        {choice === 'ai' ? 'AI와 바꾸러 가기' : '내 링에 적용하기'}
      </Btn>
      {!bridge.connected && <p className="-mt-2 text-center text-body-sm text-tertiary">맥과 연결되면 가져올 수 있어요.</p>}
    </Sheet>
  );
}
