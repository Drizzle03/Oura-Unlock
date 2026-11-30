/** PC 01 홈: greeting + search, device card and AI banner, popular templates, my templates. */
import { IconPlay as IconPlayFilled } from '@central-icons-react/round-filled-radius-3-stroke-2';
import { cn } from '@/lib/utils';
import { TOP_POSTS, postCategory, savedModeId } from '../community';
import { useProfile } from '../local';
import { useApp } from '../nav';
import { useMyTemplates, templateStatus } from '../screens/MyTemplates';
import { ringInfo } from '../screens/shared';
import { A, PC_THUMB_ICON, type Category } from '../ui/assets';
import { Btn, DeviceCard, Glyph, TemplateCardCompact } from '../ui/kit';
import { Page, PageHeader, SearchBox, SectionTitle } from './parts';

const EXAMPLES: { label: string; category: Category }[] = [
  { label: 'PPT 넘기기', category: 'presentation' },
  { label: '수면 알람', category: 'sleep' },
  { label: '리듬게임', category: 'entertainment' },
];

export function DesktopHome() {
  const { bridge, chat, go, startChat, openScreen, openMore } = useApp();
  const { profile } = useProfile();
  const ring = ringInfo(bridge, profile.name);
  const activeId = bridge.modeState?.activeModeId;
  const { visible, showDraft, shared } = useMyTemplates('all');
  const rows = visible.slice(0, showDraft ? 2 : 3);

  return (
    <Page className="gap-5">
      <PageHeader
        title={`안녕하세요, ${profile.name}님`}
        sub="오늘은 링으로 무엇을 해볼까요?"
        search={<SearchBox onSubmit={(q) => go({ name: 'community', query: q || undefined })} />}
      />

      <div className="flex gap-5">
        <DeviceCard
          name={ring.name}
          status={ring.status}
          live={ring.live}
          onClick={() => go({ name: 'lab' })}
          label={`${ring.name}, ${ring.status}. 센서 랩 열기`}
          className="h-auto w-[360px] shrink-0 self-stretch rounded-[20px]"
        />
        <section className="flex min-w-0 flex-1 flex-col items-start gap-3 rounded-[16px] bg-surface p-7">
          <h2 className="text-title-md">AI와 대화하며 나만의 링 기능을 만들어 보세요</h2>
          <p className="text-body-md text-sub">발표 리모컨, 수면 알람, 게임 컨트롤러까지. 원하는 걸 말하면 AI가 함께 설계해요.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Btn size="sm" onClick={() => go({ name: 'custom' })}>
              새 기능 만들기
            </Btn>
            {EXAMPLES.map((e) => (
              <button key={e.label} onClick={() => startChat(e.category)} className="rounded-[18px] bg-surface px-3.5 py-2 text-label-sm text-sub transition-colors hover:bg-surface-raised hover:text-foreground">
                {e.label}
              </button>
            ))}
          </div>
        </section>
      </div>

      {ring.active?.uiHash && (
        <button
          onClick={() => openScreen(ring.active!)}
          className="flex items-center gap-3 rounded-[16px] bg-brand-subtle px-5 py-3.5 text-left transition-transform duration-150 animate-in fade-in active:scale-[0.995]"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary">
            <IconPlayFilled className="size-4 text-white" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-label-md">{ring.active.uiTitle ?? '화면 열기'}</span>
            <span className="truncate text-body-sm text-mint">
              {ring.active.name} 적용 중{bridge.modeState?.dryRun ? ' · 테스트 모드' : ''}
            </span>
          </span>
          <Glyph src={A.chevronCard} size={12} style={{ width: 6.5, height: 13.5 }} />
        </button>
      )}

      <SectionTitle title="인기 템플릿" action="전체 보기" onAction={() => go({ name: 'community' })} />
      <div className="grid grid-cols-3 gap-5 min-[1200px]:grid-cols-4">
        {TOP_POSTS.slice(0, 4).map((p, i) => (
          <TemplateCardCompact
            key={p.id}
            className={cn('w-full rounded-[20px]', i === 3 && 'hidden min-[1200px]:flex')}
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

      <SectionTitle title="나의 템플릿" action="관리" onAction={() => go({ name: 'templates' })} />
      <div className="flex flex-col rounded-[16px] bg-surface px-5 py-1 [&>*+*]:border-t [&>*+*]:border-line-subtle">
        {!bridge.modeState && <p className="py-3.5 text-body-md text-tertiary">{bridge.connected ? '불러오는 중…' : '맥 브리지에 연결되면 내 템플릿을 볼 수 있어요.'}</p>}
        {showDraft && (
          <Row
            name={chat.lastDraft?.name ?? chat.title ?? '새 기능'}
            description={chat.lastDraft?.description ?? 'AI와 설계하는 중이에요'}
            status="만드는 중"
            tone="draft"
            onOpen={() => go({ name: 'chat' })}
          />
        )}
        {rows.map((m) => {
          const st = templateStatus(bridge, m, shared.has(m.id));
          return (
            <Row
              key={m.id}
              name={m.name}
              description={m.description}
              status={st.text}
              tone={st.kind}
              onOpen={() => go({ name: 'mode', id: m.id })}
              onMore={() => openMore(m)}
            />
          );
        })}
      </div>
    </Page>
  );
}

function Row({
  name,
  description,
  status,
  tone,
  onOpen,
  onMore,
}: {
  name: string;
  description: string;
  status: string;
  tone: 'active' | 'shared' | 'saved' | 'draft';
  onOpen: () => void;
  onMore?: () => void;
}) {
  return (
    <div className="flex items-center gap-4">
      <button onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-4 py-3.5 text-left">
        <span className="w-[180px] shrink-0 truncate text-label-md">{name}</span>
        <span className="min-w-0 flex-1 truncate text-body-md text-sub">{description}</span>
        <span className={cn('shrink-0 text-label-sm', tone === 'active' ? 'text-mint' : tone === 'shared' ? 'text-sub' : 'text-tertiary')}>{status}</span>
      </button>
      {onMore ? (
        <button onClick={onMore} aria-label={`${name} 더보기`} className="-m-2 rounded-full p-2 transition-colors hover:bg-white/5">
          <Glyph src={A.more} size={20} />
        </button>
      ) : (
        <span className="size-5 shrink-0" aria-hidden />
      )}
    </div>
  );
}
