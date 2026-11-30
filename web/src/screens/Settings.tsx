/** 앱 설정 (from 08 Profile): test mode, Mac HUD, accessibility status, approved permissions, sensor lab, action log. */
import { PERMISSIONS } from '../../../shared/protocol.ts';
import { Badge } from '@/components/ui/badge';
import { ActionLog } from '../ActionLog';
import { useApp } from '../nav';
import { A } from '../ui/assets';
import { Btn, Glyph, ListGroup, MenuRow, SectionHeader, Toggle, TopBarSub } from '../ui/kit';
import { Body } from './shared';

function SwitchRow({ id, title, sub, checked, disabled, onChange }: { id: string; title: string; sub: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-4 py-3.5">
      <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5">
        <span className="text-label-md">{title}</span>
        <span className="text-body-sm text-tertiary">{sub}</span>
      </label>
      <Toggle id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

export function Settings() {
  const { bridge, back, go } = useApp();
  const { modeState, send, connected, actions } = bridge;

  if (!modeState) {
    return (
      <>
        <TopBarSub title="앱 설정" onBack={back} />
        <Body>
          <p className="pt-4 text-body-sm text-tertiary">{connected ? '설정을 불러오는 중…' : '맥 브리지에 연결되면 설정을 볼 수 있어요.'}</p>
        </Body>
      </>
    );
  }

  // Older or restarting bridges may not send the field yet.
  const overlayKnown = typeof modeState.overlay === 'boolean';
  const ax = modeState.system.accessibility;
  const axLabel = ax === null ? '확인 전' : ax ? '허용됨' : '필요함';
  const axVariant = ax === null ? 'secondary' : ax ? 'success' : 'warning';

  return (
    <>
      <TopBarSub title="앱 설정" onBack={back} />
      <Body className="gap-6 pt-[9px]">
        <section className="flex flex-col gap-3">
          <SectionHeader title="동작" />
          <ListGroup>
            <SwitchRow
              id="dry-run"
              title="테스트 모드"
              sub="켜두면 동작이 기록에만 남고 맥에는 아무 입력도 가지 않아요."
              checked={modeState.dryRun}
              onChange={(value) => send({ type: 'settings.dryRun', value })}
            />
            <SwitchRow
              id="overlay"
              title="맥 화면 알림 (HUD)"
              sub={overlayKnown ? '제스처를 인식하면 맥 화면 위에 잠깐 표시해요. 발표·시연 녹화에 좋아요.' : '브리지가 다시 시작되는 중이에요. 잠시 후 바꿀 수 있어요.'}
              checked={modeState.overlay === true}
              disabled={!connected || !overlayKnown}
              onChange={(value) => send({ type: 'settings.overlay', value })}
            />
          </ListGroup>
        </section>

        <section className="flex flex-col gap-3">
          <SectionHeader title="시스템 상태" />
          <div className="flex flex-col gap-3 rounded-lg bg-surface p-4">
            <div className="flex items-center justify-between gap-2 text-body-md">
              <span>손쉬운 사용 권한</span>
              <Badge variant={axVariant}>{axLabel}</Badge>
            </div>
            <p className="text-body-sm text-tertiary">시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용 → 터미널(또는 실행 중인 앱) 허용</p>
            <Btn size="sm" variant="secondary" className="self-start" onClick={() => send({ type: 'system.check' })} disabled={!connected}>
              다시 확인
            </Btn>
          </div>
          <ListGroup>
            <MenuRow icon={A.ringIcon} label="센서 랩 · 링 연결과 데이터 녹화" onClick={() => go({ name: 'lab' })} trailing={<Glyph src={A.chevronRight16} size={16} />} />
          </ListGroup>
        </section>

        <section className="flex flex-col gap-3">
          <SectionHeader title="승인한 권한" />
          {modeState.grants.length === 0 ? (
            <p className="text-body-sm text-tertiary">아직 승인한 기능이 없어요.</p>
          ) : (
            <ListGroup as="ul">
              {modeState.grants.map((g) => {
                const mode = modeState.modes.find((m) => m.id === g.modeId);
                const name = mode?.name ?? g.modeId;
                return (
                  <li key={g.modeId} className="flex items-center gap-3 py-3">
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <strong className="text-label-md wrap-anywhere">{name}</strong>
                      <small className="text-body-sm text-tertiary wrap-anywhere">
                        {g.permissions.map((p) => PERMISSIONS[p]?.label ?? p).join(', ')} · {new Date(g.grantedAt).toLocaleDateString('ko-KR')}
                      </small>
                    </div>
                    <Btn size="sm" variant="secondary" className="text-destructive-foreground" aria-label={`${name} 권한 철회`} onClick={() => send({ type: 'permission.revoke', modeId: g.modeId })}>
                      철회
                    </Btn>
                  </li>
                );
              })}
            </ListGroup>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <SectionHeader title="실행 기록" />
          <ActionLog entries={actions} />
        </section>
      </Body>
    </>
  );
}
