/** 센서 랩: ring source switch + reconnect, live sensor chart, health ingredients, mock motions, recording, gestures, action log. */
import { useEffect, useState } from 'react';
import { IconLoadingCircle } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { GESTURES, type GestureId, type HealthEvent, type HealthKind, type HealthSnapshot } from '../../../shared/protocol.ts';
import type { Bridge } from '../bridge';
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

const HEALTH_ROWS: { kind: HealthKind; label: string; value: (e: any) => string }[] = [
  { kind: 'heart', label: '심박', value: (e) => `${e.bpm} bpm` },
  { kind: 'hrv', label: '심박변이 (HRV)', value: (e) => `${e.rmssdMs} ms · ${e.bpm} bpm` },
  { kind: 'skinTemp', label: '피부 온도', value: (e) => `${e.celsius.toFixed(1)} °C` },
  { kind: 'motion', label: '움직임', value: (e) => `${({ still: '정지', low: '약함', high: '강함' } as Record<string, string>)[e.intensity] ?? e.intensity} · ${e.seconds}초` },
  { kind: 'activity', label: '활동량', value: (e) => `${e.met} MET` },
  { kind: 'steps', label: '걸음', value: () => '걷기 감지' },
  { kind: 'wear', label: '착용', value: (e) => (e.worn ? '착용 중' : '벗음') },
  { kind: 'spo2Raw', label: '산소 원신호', value: (e) => `R ${e.r} · PI ${(e.perfusion * 100).toFixed(1)}%` },
  { kind: 'battery', label: '배터리', value: (e) => `${e.percent}%` },
];

/** "23초 전" / "4분 전" / "2시간 전". */
function agoShort(t: number, now: number): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  return `${Math.floor(s / 3600)}시간 전`;
}

const SOURCE_LABEL = { ring: '실제 링', mock: '가상 링' } as const;

/** Developer view of the health ingredients mini-apps can use (ring.onHealth / oura.health). */
function HealthCard({ health, fallbackSource }: { health: HealthSnapshot; fallbackSource?: 'ring' | 'mock' }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const src = health.source ?? fallbackSource;
  const d = health.device;
  return (
    <section className="flex flex-col gap-3 rounded-xl bg-surface p-5" aria-label="건강 재료">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-title-sm">건강 재료</h2>
        <span className={cn('text-label-sm', health.source ? 'text-mint' : 'text-tertiary')}>
          {health.source ? SOURCE_LABEL[health.source] : '받는 중 아님'}
        </span>
      </div>
      <p className="-mt-1 text-body-sm text-tertiary break-keep">
        미니 앱(스크립트·화면)이 쓸 수 있는 값이에요. 링 기록을 15–45초 늦게 읽어 오고, HRV는 5분, 배터리는 3분마다 갱신돼요.
      </p>
      {d && (
        <p className="text-body-sm text-sub break-all">
          {d.model} · 펌웨어 {d.firmware}
          {d.serial && ` · ${d.serial}`}
        </p>
      )}
      <ul className="flex flex-col divide-y divide-white/[0.06]">
        {HEALTH_ROWS.map(({ kind, label, value }) => {
          const e: HealthEvent | undefined = health.latest[kind];
          return (
            <li key={kind} className="flex items-baseline justify-between gap-3 py-2.5 text-body-md">
              <span className="min-w-0 shrink-0 text-sub">
                {label} <code className="text-[11px] text-tertiary">{kind}</code>
              </span>
              <span className="flex min-w-0 items-baseline gap-2 text-right">
                <span className={cn('truncate tabular-nums', !e && 'text-tertiary')}>{e ? value(e) : '—'}</span>
                <span className="shrink-0 text-body-sm text-tertiary tabular-nums">
                  {e ? `${agoShort(e.t, now)} · ${src === 'mock' ? '가상' : '링'}` : '아직 없음'}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Ring selected but not streaming: what went wrong, what to do, and a reconnect button. */
function RingConnectPanel({ bridge }: { bridge: Bridge }) {
  const { status, send, connected } = bridge;
  if (status?.kind !== 'ring' || status.state === 'streaming') return null;
  const busy = status.state === 'connecting' || status.state === 'connected';
  const title = busy
    ? status.attempt
      ? `링을 찾는 중… (재시도 ${status.attempt}/${status.maxAttempts ?? 10})`
      : status.state === 'connected'
        ? '링에 연결됨, 센서를 켜는 중…'
        : '링을 찾는 중…'
    : status.message || '링이 연결되어 있지 않아요.';
  return (
    <div className={cn('flex flex-col gap-3 rounded-[10px] px-4 py-3 text-body-md', busy ? 'bg-surface' : 'bg-destructive/18')} role={busy ? 'status' : 'alert'}>
      <p className="flex items-center gap-2">
        {busy && <IconLoadingCircle className="size-4 shrink-0 animate-spin text-teal" aria-hidden />}
        <span className="break-keep">{title}</span>
      </p>
      {status.hint && <p className="-mt-1 text-body-sm text-sub break-keep">{status.hint}</p>}
      <ul className="flex flex-col gap-1 text-body-sm text-tertiary">
        <li>· 아이폰 설정 앱에서 블루투스 끄기</li>
        <li>· 아이폰의 Oura 앱 종료</li>
        <li>· 링을 맥 가까이 두거나 충전기 위에 올리기</li>
      </ul>
      <Btn size="sm" className="self-start" disabled={!connected} onClick={() => send({ type: 'ring.reconnect' })}>
        다시 연결
      </Btn>
    </div>
  );
}

/** Two-step tilt calibration + flick/shake sensitivity for the real ring. */
function GestureCalibrationCard({ bridge }: { bridge: Bridge }) {
  const { gestureConfig: cfg, calibration: cal, send, connected, status } = bridge;
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const measuring = cal?.state === 'measuring';
  useEffect(() => {
    if (cal?.state === 'done') setStep(cal.step === 'neutral' ? 1 : 2);
  }, [cal]);
  if (!cfg) return null;
  const live = status?.state === 'streaming';
  const slider = (label: string, hint: string, value: number, min: number, max: number, stepV: number, key: 'flickG' | 'shakeG', invertFeel: boolean) => (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center justify-between text-label-md">
        {label}
        <span className="text-body-sm text-tertiary tabular-nums">{value.toFixed(2)} g</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={stepV}
        value={value}
        disabled={!connected}
        onChange={(e) => send({ type: 'gestures.config', config: { [key]: Number(e.target.value) } })}
        className="accent-[var(--color-mint,#94bbb6)]"
        aria-label={label}
      />
      <span className="flex justify-between text-body-sm text-faint">
        <span>{invertFeel ? '예민하게' : '쉽게 인식'}</span>
        <span>{hint}</span>
      </span>
    </label>
  );
  return (
    <section className="flex flex-col gap-4 rounded-xl bg-surface p-5" aria-label="제스처 보정">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-title-sm">제스처 보정</h2>
        <span className="text-body-sm text-tertiary">
          기울기 축 {cfg.tilt.sideAxis.toUpperCase()}/{cfg.tilt.upAxis.toUpperCase()}
          {cfg.tilt.invert ? ' · 방향 반전' : ''}
        </span>
      </div>
      <ol className="flex flex-col gap-2 text-body-md">
        <li className={cn('flex items-center justify-between gap-3 rounded-lg px-4 py-3', step >= 1 ? 'bg-brand-subtle' : 'bg-surface-raised')}>
          <span>1. 링 낀 손을 평소처럼 편하게 두고 누르세요 (2초)</span>
          <Btn size="sm" variant={step >= 1 ? 'secondary' : 'primary'} disabled={!connected || !live || measuring} onClick={() => send({ type: 'gestures.calibrate', step: 'neutral' })}>
            {measuring && cal?.step === 'neutral' ? '측정 중…' : step >= 1 ? '다시' : '측정'}
          </Btn>
        </li>
        <li className={cn('flex items-center justify-between gap-3 rounded-lg px-4 py-3', step >= 2 ? 'bg-brand-subtle' : 'bg-surface-raised', step < 1 && 'opacity-50')}>
          <span>2. 손을 오른쪽으로 크게 기울인 채로 누르세요 (2초)</span>
          <Btn size="sm" variant={step >= 2 ? 'secondary' : 'primary'} disabled={!connected || !live || measuring || step < 1} onClick={() => send({ type: 'gestures.calibrate', step: 'right' })}>
            {measuring && cal?.step === 'right' ? '측정 중…' : step >= 2 ? '다시' : '측정'}
          </Btn>
        </li>
      </ol>
      {!live && <p className="text-body-sm text-tertiary">실제 링이 연결되면 보정할 수 있어요.</p>}
      {cal?.state === 'error' && <p className="text-body-sm text-destructive-foreground" role="alert">{cal.message}</p>}
      {step === 2 && cal?.state === 'done' && <p className="text-body-sm text-mint">보정 완료! 이제 오른쪽·왼쪽으로 기울여서 확인해 보세요.</p>}
      <div className="flex items-center justify-between gap-3 text-body-md">
        <span>좌우가 반대로 인식돼요</span>
        <Btn size="sm" variant="secondary" disabled={!connected} onClick={() => send({ type: 'gestures.config', config: { tilt: { invert: !cfg.tilt.invert } } })}>
          좌우 바꾸기
        </Btn>
      </div>
      {slider('튕기기 민감도', '둔하게', cfg.flickG, 0.06, 0.6, 0.01, 'flickG', true)}
      {slider('흔들기 민감도', '세게 흔들어야 인식', cfg.shakeG, 0.2, 1.5, 0.05, 'shakeG', false)}
    </section>
  );
}

export function Lab() {
  const { bridge, back } = useApp();
  const { profile } = useProfile();
  const { status, mockMotions, gestures, recording, lastSaved, samples, send, modeState, actions, connected, health } = bridge;
  const [label, setLabel] = useState('');
  const active = modeState?.modes.find((m) => m.id === modeState.activeModeId);
  const ring = ringInfo(bridge, profile.name);

  return (
    <>
      <TopBarSub title="센서 랩" onBack={back} action={modeState?.dryRun ? <span className="text-label-sm text-mint">테스트 모드</span> : undefined} />
      <Body className="gap-6 pt-[9px]">
        <DeviceCard name={ring.name} status={ring.status} live={ring.live} />
        <RingConnectPanel bridge={bridge} />
        {status?.state === 'error' && status.kind !== 'ring' && (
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

        <GestureCalibrationCard bridge={bridge} />

        <HealthCard health={health} fallbackSource={status?.kind} />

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
