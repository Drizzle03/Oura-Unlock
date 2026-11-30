/** 08 Profile: profile header, stats, my ring, my templates, menu. */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useProfile, useSaved, useShared } from '../local';
import { useApp } from '../nav';
import { A } from '../ui/assets';
import { Btn, DeviceCard, Glyph, LetterAvatar, ListGroup, MenuRow, SectionHeader, Sheet, Stats, TemplateCardCompact, TopBarMain } from '../ui/kit';
import { Body, modeCategory, ringInfo } from './shared';

export function Profile() {
  const { bridge, go, openMenu, openLog, unread } = useApp();
  const { profile } = useProfile();
  const saved = useSaved();
  const shared = useShared();
  const [editing, setEditing] = useState(false);
  const ring = ringInfo(bridge, profile.name);
  const modes = bridge.modeState?.modes ?? [];
  const mine = modes.filter((m) => !m.builtin);
  const activeId = bridge.modeState?.activeModeId;

  return (
    <>
      <TopBarMain onMenu={openMenu} onLogo={() => go({ name: 'home' })} onBell={openLog} unread={unread} />
      <Body tabBar className="gap-6 pt-[9px]">
        <div className="flex items-center gap-4">
          <LetterAvatar text={profile.name} size={68} className="text-foreground" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h1 className="truncate text-title-lg">{profile.name}</h1>
            <p className="truncate text-body-sm text-tertiary">
              @{profile.handle} · {ring.live ? (bridge.status?.kind === 'ring' ? '실제 링 연결됨' : '가상 링 사용 중') : '링 연결 안 됨'}
            </p>
          </div>
          <Btn size="sm" variant="surface" onClick={() => setEditing(true)}>
            프로필 편집
          </Btn>
        </div>

        <Stats
          big
          items={[
            { value: mine.length, label: '만든 템플릿' },
            { value: saved.ids.size, label: '저장한 템플릿' },
            { value: bridge.actions.length, label: '실행한 동작', accent: true },
          ]}
        />

        <section className="flex flex-col gap-3">
          <SectionHeader title="내 오우라링" />
          <DeviceCard name={ring.name} status={ring.status} live={ring.live} onClick={() => go({ name: 'lab' })} label={`${ring.name}, ${ring.status}. 센서 랩 열기`} />
          <button
            onClick={() => go({ name: 'lab' })}
            className="flex items-center justify-center gap-2 rounded-xl bg-surface py-3.5 text-label-md text-teal transition-colors hover:bg-surface-raised"
          >
            <Glyph src={A.plus18} size={18} />
            새 링 등록하기
          </button>
        </section>

        <section className="flex flex-col gap-3">
          <SectionHeader title="내가 만든 템플릿" onMore={() => go({ name: 'templates' })} />
          {mine.length === 0 ? (
            <button onClick={() => go({ name: 'custom' })} className="rounded-xl bg-surface p-5 text-left text-body-md text-sub hover:bg-surface-raised">
              아직 만든 템플릿이 없어요. <span className="text-teal">AI와 첫 기능 만들기</span>
            </button>
          ) : (
            <div className="no-scrollbar -mx-6 flex snap-x gap-3 overflow-x-auto px-6">
              {mine.map((m) => (
                <TemplateCardCompact
                  key={m.id}
                  className="w-[171px] snap-start"
                  title={m.name}
                  description={m.description}
                  meta={activeId === m.id ? '적용 중' : shared.has(m.id) ? '공유 중' : '저장됨'}
                  category={modeCategory(m)}
                  onClick={() => go({ name: 'mode', id: m.id })}
                />
              ))}
            </div>
          )}
        </section>

        <ListGroup>
          <MenuRow
            icon={A.bookmark20}
            label="저장한 템플릿"
            onClick={() => go({ name: 'community', filter: 'saved' })}
            trailing={
              <>
                <span className="text-body-sm text-tertiary">{saved.ids.size}</span>
                <Glyph src={A.chevronRight16} size={16} />
              </>
            }
          />
          <MenuRow icon={A.userEdit} label="사용자 정보 수정" onClick={() => setEditing(true)} trailing={<Glyph src={A.chevronRight16} size={16} />} />
          <MenuRow icon={A.bell20} label="알림 설정" onClick={() => go({ name: 'settings' })} trailing={<Glyph src={A.chevronRight16} size={16} />} />
          <MenuRow icon={A.settings20} label="앱 설정" onClick={() => go({ name: 'settings' })} trailing={<Glyph src={A.chevronRight16} size={16} />} />
          <MenuRow icon={A.logout} label="로그아웃" danger onClick={() => toast('로그인 기능은 아직 없어요 · 모든 데이터는 이 기기와 맥 브리지에만 있어요')} />
        </ListGroup>
      </Body>
      <ProfileEditSheet open={editing} onOpenChange={setEditing} />
    </>
  );
}

function ProfileEditSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { profile, update } = useProfile();
  const [name, setName] = useState(profile.name);
  const [handle, setHandle] = useState(profile.handle);
  useEffect(() => {
    if (open) {
      setName(profile.name);
      setHandle(profile.handle);
    }
  }, [open, profile]);
  const field = 'h-12 w-full rounded-lg bg-surface-raised px-4 text-base outline-none placeholder:text-tertiary focus-visible:ring-2 focus-visible:ring-ring/60';
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="프로필 편집" className="gap-4">
      <h2 className="pt-1 text-title-md">프로필 편집</h2>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          update({ name: name.trim() || profile.name, handle: handle.trim().replace(/^@/, '') || profile.handle });
          onOpenChange(false);
        }}
      >
        <label className="flex flex-col gap-1.5 text-label-sm text-sub">
          이름
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={20} autoComplete="nickname" />
        </label>
        <label className="flex flex-col gap-1.5 text-label-sm text-sub">
          아이디
          <input className={field} value={handle} onChange={(e) => setHandle(e.target.value)} maxLength={24} autoCapitalize="none" autoCorrect="off" />
        </label>
        <p className="text-body-sm text-tertiary">이 기기에만 저장돼요.</p>
        <Btn type="submit" className="w-full">
          저장
        </Btn>
      </form>
    </Sheet>
  );
}
