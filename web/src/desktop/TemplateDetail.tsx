/** PC 04 템플릿 상세: hero + how it works on the left, info, stats and actions on the right. */
import { IconPlay as IconPlayFilled } from '@central-icons-react/round-filled-radius-3-stroke-2';
import { GESTURES } from '../../../shared/protocol.ts';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { CodeView } from '../CodeView';
import { CATEGORY_NAME } from '../community';
import { GRANT_STATUS_LABEL, GRANT_STATUS_VARIANT, describeAction } from '../modes';
import { useApp } from '../nav';
import { PermissionList } from '../PermissionList';
import { share, useTemplateDetail, type DetailTarget } from '../screens/TemplateDetail';
import { A, PC, THUMB_ICON } from '../ui/assets';
import { Btn, Glyph, LetterAvatar, formatCount } from '../ui/kit';
import { BackLink, Page } from './parts';

export function DesktopTemplateDetail({ target }: { target: DetailTarget }) {
  const { bridge, back, openImport, openPlay, openScreen, editWithAi } = useApp();
  const { send, connected } = bridge;
  const d = useTemplateDetail(target);
  const backLabel = target.kind === 'post' ? '커뮤니티' : '나의 템플릿';

  if (!d) {
    return (
      <Page className="gap-6">
        <BackLink label={backLabel} onClick={back} />
        <p className="pt-16 text-center text-body-md text-tertiary">{connected ? '이 템플릿을 찾을 수 없어요. 삭제됐을 수 있어요.' : '맥 브리지에 연결되면 볼 수 있어요.'}</p>
      </Page>
    );
  }
  const { post, mode, installed, active, category, liked, toggleLike, gs, hasGrant, handle, byAuthor, isRhythm, tags, saved, follows } = d;
  const screenTag = isRhythm ? '플레이 화면 보기' : mode.uiHash && installed ? (mode.uiTitle ?? '화면 열기') : undefined;
  const stats = post
    ? [
        { value: formatCount(post.downloads), label: '가져오기' },
        { value: mode.bindings.length || (mode.script ? '코드' : 0), label: '제스처' },
        { value: installed ? (active ? '적용 중' : '저장됨') : '—', label: '내 링' },
      ]
    : [
        { value: mode.bindings.length || (mode.script ? '코드' : 0), label: '제스처' },
        { value: mode.permissions.length, label: '필요한 권한' },
        { value: active ? '적용 중' : '대기', label: '상태', accent: active },
      ];

  return (
    <Page className="gap-6">
      <BackLink label={backLabel} onClick={back} />
      <div className="flex items-start gap-10">
        {/* left */}
        <div className="flex w-[600px] max-w-[55%] shrink-0 flex-col gap-5">
          <div className="relative aspect-[600/380] overflow-hidden rounded-[20px] bg-[linear-gradient(152deg,#567b73_0%,#0e1111_71.4%)]">
            {isRhythm ? (
              <img src={PC.rhythmHero} alt="" aria-hidden className="absolute inset-0 size-full object-cover" />
            ) : (
              <Glyph src={category === 'entertainment' ? A.game72 : THUMB_ICON[category]} size={72} className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
            )}
            {screenTag && (
              <button
                onClick={isRhythm ? () => openPlay('rhythm') : () => openScreen(mode)}
                className="absolute right-4 bottom-4 flex items-center gap-1 rounded-[14px] bg-[rgb(9_11_12/0.6)] px-3 py-1.5 text-label-sm text-white backdrop-blur-[6px] transition-transform hover:bg-[rgb(9_11_12/0.75)] active:scale-95"
              >
                {screenTag}
              </button>
            )}
          </div>

          <div className="flex flex-col rounded-[16px] bg-surface px-5 py-1 [&>*+*]:border-t [&>*+*]:border-line-subtle">
            {mode.bindings.map((b) => (
              <div key={b.gesture} className="flex items-center gap-3 py-3.5 text-body-md" title={describeAction(b.action)}>
                <span className="min-w-0 flex-1 text-sub">{GESTURES[b.gesture]?.label ?? b.gesture}</span>
                <span className="text-right font-medium wrap-anywhere">{b.label}</span>
                {active && (
                  <Btn size="sm" variant="secondary" className="h-7 px-2.5" disabled={!connected} onClick={() => send({ type: 'action.test', gesture: b.gesture })} aria-label={`${b.label} 테스트`}>
                    테스트
                  </Btn>
                )}
              </div>
            ))}
            {mode.bindings.length === 0 && <p className="py-3.5 text-body-md text-sub">제스처 연결 없이 코드로 동작해요.</p>}
          </div>
          {mode.script && <CodeView code={mode.script} note="제스처 연결로 표현할 수 없는 동작을 코드로 실행해요." />}

          <div className="flex flex-col gap-3">
            <h2 className="flex items-center gap-2 text-title-sm">
              필요한 권한 <Badge variant={GRANT_STATUS_VARIANT[gs]}>{GRANT_STATUS_LABEL[gs]}</Badge>
            </h2>
            {mode.permissions.length === 0 ? <p className="text-body-sm text-tertiary">특별한 권한이 필요 없어요.</p> : <PermissionList permissions={mode.permissions} />}
            <p className="flex items-center gap-2 text-body-sm text-sub">
              <Glyph src={A.check16} size={16} />
              Oura Ring · 가상 링 지원 · Mac 브리지 필요
            </p>
          </div>
        </div>

        {/* right */}
        <div className="flex min-w-0 flex-1 flex-col items-start gap-4">
          <span className="rounded-[10px] bg-surface px-2.5 py-1 text-label-sm text-mint">{post ? CATEGORY_NAME[post.filter] : CATEGORY_NAME[category]}</span>
          <div className="flex w-full items-center gap-3">
            <h1 className="min-w-0 flex-1 text-[28px] leading-9 font-bold tracking-[-0.01em] wrap-anywhere">{post?.title ?? mode.name}</h1>
            <button onClick={toggleLike} aria-pressed={liked} aria-label={liked ? '좋아요 취소' : '좋아요'} className="flex shrink-0 items-center gap-1.5 rounded-full py-1 pr-1 pl-1 text-label-md text-sub transition-colors hover:text-foreground">
              <span key={liked ? 'on' : 'off'} className={cn('block', liked && 'animate-[heart-pop_320ms_ease-out]')}>
                <Glyph src={liked ? A.heart26 : PC.heart} size={22} />
              </span>
              {post ? formatCount(post.likes + (liked ? 1 : 0)) : '좋아요'}
            </button>
          </div>
          <div className="flex w-full items-center gap-2.5">
            <LetterAvatar text={handle.toUpperCase()} className="text-mint" />
            <span className="truncate text-label-md">{post ? `@${post.handle}` : mode.author}</span>
            <span className="min-w-0 truncate text-body-sm text-tertiary">{post ? `템플릿 ${byAuthor}개 · 가져오기 ${formatCount(post.downloads)}` : mode.builtin ? '기본 템플릿' : '내 템플릿'}</span>
            {post && (
              <Btn size="sm" variant={follows.has(post.handle) ? 'surface' : 'secondary'} className="ml-auto" onClick={() => follows.toggle(post.handle)} aria-pressed={follows.has(post.handle)}>
                {follows.has(post.handle) ? '팔로잉' : '팔로우'}
              </Btn>
            )}
          </div>
          <p className="text-body-lg break-keep text-sub">{post?.description ?? mode.description}</p>
          <div className="grid w-full grid-cols-3 gap-3">
            {stats.map((s) => (
              <div key={s.label} className="flex min-w-0 flex-col gap-0.5 rounded-[16px] bg-surface p-4">
                <span className={cn('truncate text-title-md', s.accent && 'text-mint')}>{s.value}</span>
                <span className="truncate text-body-sm text-tertiary">{s.label}</span>
              </div>
            ))}
          </div>
          {(tags.length > 0 || mode.script) && (
            <p className="flex flex-wrap gap-x-2 text-label-md text-tertiary">
              {tags.map((t) => (
                <span key={t}>#{t}</span>
              ))}
              {mode.script && <span>#코드 포함</span>}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {!installed && post ? (
              <Btn onClick={() => openImport(post)}>내 링에 가져오기</Btn>
            ) : active ? (
              <Btn variant="secondary" disabled={!connected} onClick={() => send({ type: 'mode.deactivate' })}>
                적용 해제하기
              </Btn>
            ) : (
              <Btn disabled={!connected} onClick={() => send({ type: 'mode.activate', id: mode.id })}>
                링에 적용하기
              </Btn>
            )}
            {post && (
              <Btn variant="secondary" className={cn('w-[120px]', saved.has(post.id) && 'text-mint')} onClick={() => saved.toggle(post.id)} aria-pressed={saved.has(post.id)}>
                {saved.has(post.id) ? '저장됨' : '저장'}
              </Btn>
            )}
            {installed && mode.uiHash && (
              <Btn variant="secondary" className="px-4" onClick={() => openScreen(mode)} aria-label={mode.uiTitle ?? '화면 열기'}>
                <IconPlayFilled className="size-4" aria-hidden />
              </Btn>
            )}
          </div>
          <div className="-ml-3 flex flex-wrap items-center gap-x-1 gap-y-1">
            {installed && (
              <Btn size="sm" variant="ghost" onClick={() => editWithAi(mode)}>
                AI와 대화하며 수정
              </Btn>
            )}
            <Btn size="sm" variant="ghost" onClick={() => share(mode.name)}>
              공유하기
            </Btn>
            {hasGrant && (
              <Btn size="sm" variant="ghost" className="text-destructive-foreground" onClick={() => send({ type: 'permission.revoke', modeId: mode.id })}>
                권한 철회
              </Btn>
            )}
          </div>
        </div>
      </div>
    </Page>
  );
}
