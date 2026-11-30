/** 센서 랩: ring source switch, live sensor chart, mock motions, recording, gestures, action log. */
import { useState } from 'react';
import { GESTURES, type GestureId } from '../../../shared/protocol.ts';
import { ActionLog } from '../ActionLog';
import { useProfile } from '../local';
import { useApp } from '../nav';
import { SensorChart } from '../SensorChart';
import { Btn, Chip, DeviceCard, ListGroup, SectionHeader, TopBarSub } from '../ui/kit';
import { cn } from '@/lib/utils';
import { Body, ringInfo } from './shared';

const MOTION_LABEL: Record<string, string> = {
  tilt_left: '왼쪽 기울이기',
  tilt_right: '오른쪽 기울이기',
  flick: '튕기기',
  shake: '흔들기',
};

export function Lab() {
  const { bridge, back } = useApp();
  const { profile } = useProfile();
  const { status, mockMotions, gestures, recording, lastSaved, samples, send, modeState, actions, connected } = bridge;
  const [label, setLabel] = useState('');
  const active = modeState?.modes.find((m) => m.id === modeState.activeModeId);
  const ring = ringInfo(bridge, profile.name);

  return (
    <>
      <TopBarSub title="센서 랩" onBack={back} action={modeState?.dryRun ? <span className="text-label-sm text-mint">테스트 모드</span> : undefined} />
      <Body className="gap-6 pt-[9px]">
        <DeviceCard name={ring.name} status={ring.status} live={ring.live} />
        {status?.state === 'error' && (
          <p className="rounded-[10px] bg-destructive/18 px-4 py-3 text-body-md" role="alert">
            {status.message}
          </p>
        )}
        <div className="flex items-center justify-between gap-3 rounded-lg bg-surface px-4 py-3 text-body-md">
          <span className="min-w-0 truncate">
            <span className="text-tertiary">적용 중 </span>
            {active?.name ?? '없음'}
          </span>
          {active && (
            <Btn size="sm" variant="secondary" onClick={() => send({ type: 'mode.deactivate' })} disabled={!connected}>
              해제
            </Btn>
          )}
        </div>

        <section className="flex flex-col gap-4 rounded-xl bg-surface p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-title-sm">실시간 센서</h2>
            <div role="radiogroup" aria-label="링 종류" className="flex gap-1 rounded-full bg-surface p-[3px]">
              {(['mock', 'ring'] as const).map((k) => (
                <button
                  key={k}
                  role="radio"
                  aria-checked={status?.kind === k}
                  disabled={!connected}
                  onClick={() => send({ type: 'source', kind: k })}
                  className={cn('h-7 rounded-full px-3 text-label-sm transition-colors', status?.kind === k ? 'bg-primary text-white' : 'text-sub hover:text-foreground')}
                >
                  {k === 'mock' ? '가상 링' : '실제 링'}
                </button>
              ))}
            </div>
          </div>
          <SensorChart samples={samples} />
        </section>

        {status?.kind === 'mock' && (
          <section className="flex flex-col gap-3">
            <SectionHeader title="가상 동작 재생" />
            <div className="flex flex-wrap gap-2">
              {mockMotions.map((m) => (
                <Chip key={m} onClick={() => send({ type: 'mock.play', motion: m })}>
                  {MOTION_LABEL[m] ?? m}
                </Chip>
              ))}
            </div>
          </section>
        )}

        <section className="flex flex-col gap-3">
          <SectionHeader title="데이터 녹화" />
          <p className="-mt-1 text-body-sm text-tertiary">제스처를 정할 때 쓸 동작 데이터를 라벨과 함께 저장합니다.</p>
          <div className="flex h-12 items-center gap-2 rounded-full bg-surface-raised py-1 pr-1 pl-4">
            <input
              aria-label="녹화 라벨"
              placeholder="라벨 (예: 손가락 튕기기)"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              disabled={!!recording}
              className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-[14px] placeholder:text-tertiary"
            />
            {recording ? (
              <Btn size="sm" className="h-10 bg-destructive hover:bg-destructive/85" onClick={() => send({ type: 'record.stop' })}>
                정지
              </Btn>
            ) : (
              <Btn size="sm" className="h-10" disabled={!connected} onClick={() => send({ type: 'record.start', label })}>
                녹화
              </Btn>
            )}
          </div>
          {recording && <p className="text-body-sm break-all text-mint">● 녹화 중: {recording}</p>}
          {!recording && lastSaved && (
            <p className="text-body-sm break-all text-tertiary">
              저장됨: {lastSaved.file} ({lastSaved.samples}개 샘플)
            </p>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <SectionHeader title="인식된 제스처" />
          {gestures.length === 0 ? (
            <p className="text-body-sm text-tertiary">아직 없음</p>
          ) : (
            <ListGroup as="ul">
              {gestures.map((g) => (
                <li key={g.t + g.gesture} className="flex justify-between py-3 text-body-md">
                  <span>{GESTURES[g.gesture as GestureId]?.label ?? g.gesture}</span>
                  <time className="text-tertiary tabular-nums">{new Date(g.t).toLocaleTimeString()}</time>
                </li>
              ))}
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
