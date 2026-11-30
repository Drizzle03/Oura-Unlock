/** 01 Home: device card, AI hero, popular templates, recommendations. */
import { IconPlay as IconPlayFilled } from '@central-icons-react/round-filled-radius-3-stroke-2';
import { POSTS, TOP_POSTS, postCategory, savedModeId } from '../community';
import { useProfile } from '../local';
import { useApp } from '../nav';
import { A } from '../ui/assets';
import { Btn, DeviceCard, Glyph, SectionHeader, TemplateCardCompact, TopBarMain } from '../ui/kit';
import { Body, modeCategory, ringInfo } from './shared';

export function Home() {
  const app = useApp();
  const { bridge, go, openMenu, openLog, unread, openScreen, openImport } = app;
  const { profile } = useProfile();
  const { modeState, connected } = bridge;
  const ring = ringInfo(bridge, profile.name);
  const activeId = modeState?.activeModeId;
  const builtins = modeState?.modes.filter((m) => m.builtin) ?? [];
  const installed = new Set(modeState?.modes.map((m) => m.id));
  const popular = TOP_POSTS.slice(0, 3);
  const recs = POSTS.filter((p) => !installed.has(savedModeId(p)) && !popular.includes(p)).slice(0, 3);

  return (
    <>
      <TopBarMain onMenu={openMenu} onLogo={() => go({ name: 'home' })} onBell={openLog} unread={unread} />
      <Body tabBar className="gap-7 pt-[9px]">
        <div className="flex flex-col gap-3">
          <DeviceCard name={ring.name} status={ring.status} live={ring.live} onClick={() => go({ name: 'lab' })} label={`${ring.name}, ${ring.status}. 센서 랩 열기`} />
          {ring.active?.uiHash && (
            <button
              onClick={() => openScreen(ring.active!)}
              className="flex items-center gap-3 rounded-xl bg-brand-subtle px-5 py-3.5 text-left transition-transform duration-150 animate-in fade-in slide-in-from-top-1 active:scale-[0.99]"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary">
                <IconPlayFilled className="size-4 text-white" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-label-md">{ring.active.uiTitle ?? '화면 열기'}</span>
                <span className="truncate text-body-sm text-mint">
                  {ring.active.name} 적용 중{modeState?.dryRun ? ' · 테스트 모드' : ''}
                </span>
              </span>
              <Glyph src={A.chevronCard} size={12} style={{ width: 6.5, height: 13.5 }} />
            </button>
          )}
        </div>

        <section className="flex flex-col items-start gap-[18px] overflow-hidden rounded-xl bg-surface p-6">
          <span className="flex items-center gap-1.5 rounded-full bg-surface py-1 pr-3 pl-2.5 text-label-sm text-mint">
            <Glyph src={A.sparkle} size={14} />
            AI 커스텀
          </span>
          <div className="flex flex-col gap-2">
            <h2 className="text-title-lg">
              나만의 오우라링 기능,
              <br />
              AI와 대화로 만들어보세요
            </h2>
            <p className="text-body-md break-keep text-sub">쓰지 않는 링도 제스처 컨트롤러, 수면 알림 등 원하는 기능으로 바꿀 수 있어요.</p>
          </div>
          <Btn className="w-full" onClick={() => go({ name: 'custom' })}>
            커스텀 시작하기
          </Btn>
        </section>

        <section className="flex flex-col gap-7">
          <SectionHeader title="인기 템플릿" onMore={() => go({ name: 'community' })} />
          {!modeState && <p className="-mt-4 text-body-sm text-tertiary">{connected ? '불러오는 중…' : '맥 브리지에 연결되면 기본 템플릿도 볼 수 있어요.'}</p>}
          {/* Remount when templates arrive so scroll-snap starts at the first card. */}
          <div key={builtins.length} className="no-scrollbar -mx-6 -my-1 flex snap-x snap-mandatory scroll-px-6 gap-3 overflow-x-auto px-6 py-1">
            {popular.map((p) => (
              <TemplateCardCompact
                key={p.id}
                className="w-[220px] snap-start"
                title={p.title}
                description={p.summary}
                meta={`@${p.handle}`}
                likes={p.likes}
                category={postCategory(p)}
                badge={activeId === savedModeId(p) ? '적용 중' : undefined}
                onClick={() => go({ name: 'post', id: p.id })}
              />
            ))}
            {builtins.map((m) => (
              <TemplateCardCompact
                key={m.id}
                className="w-[220px] snap-start"
                title={m.name}
                description={m.description}
                meta={m.author}
                category={modeCategory(m)}
                badge={activeId === m.id ? '적용 중' : undefined}
                onClick={() => go({ name: 'mode', id: m.id })}
              />
            ))}
          </div>
        </section>

        {recs.length > 0 && (
          <section className="flex flex-col gap-7">
            <SectionHeader title={`${profile.name}님을 위한 추천`} onMore={() => go({ name: 'community' })} />
            <ul className="flex flex-col gap-2.5">
              {recs.map((p) => (
                <li key={p.id} className="flex items-center gap-3.5 rounded-lg bg-surface p-4">
                  <button onClick={() => go({ name: 'post', id: p.id })} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
                    <span className="truncate text-label-md">{p.title}</span>
                    <span className="text-body-sm text-tertiary">{p.summary}</span>
                  </button>
                  <button onClick={() => openImport(p)} aria-label={`${p.title} 내 링에 가져오기`} className="-m-2 rounded-full p-2 transition-opacity active:opacity-60">
                    <Glyph src={A.download} size={20} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </Body>
    </>
  );
}
