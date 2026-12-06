/** 센서 랩: ring source switch + reconnect, live sensor chart, health ingredients, mock motions, recording, gestures, action log. */
import { useEffect, useState } from 'react';
import { IconLoadingCircle } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { GESTURES, type GestureId, type HealthEvent, type HealthKind, type HealthSnapshot } from '../../../shared/protocol.ts';
import type { Bridge, CalibrationStep } from '../bridge';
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
  swipe_left: '왼쪽 넘기기',
  swipe_right: '오른쪽 넘기기',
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

const GAUGE_DEG = 60;

/** Live tilt angle from the bridge's detector, with the fire thresholds marked. */
function TiltGauge({ bridge, fireDeg }: { bridge: Bridge; fireDeg: number }) {
  const { onSamples, rollRef, onGesture } = bridge;
  const [roll, setRoll] = useState<number | null>(null);
  const [fired, setFired] = useState<'left' | 'right' | null>(null);
  useEffect(() => onSamples(() => setRoll(rollRef.current)), [onSamples, rollRef]);
  useEffect(
    () =>
      onGesture((g) => {
        if (g.gesture === 'tilt_left' || g.gesture === 'tilt_right') setFired(g.gesture === 'tilt_left' ? 'left' : 'right');
      }),
    [onGesture],
  );
  useEffect(() => {
    if (!fired) return;
    const t = window.setTimeout(() => setFired(null), 900);
    return () => clearTimeout(t);
  }, [fired]);
  const pos = (deg: number) => `${50 + (Math.max(-GAUGE_DEG, Math.min(GAUGE_DEG, deg)) / GAUGE_DEG) * 50}%`;
  const over = roll !== null && Math.abs(roll) >= fireDeg;
  return (
    <div className="flex flex-col gap-1.5" aria-label="현재 기울기">
      <div className="relative h-8 overflow-hidden rounded-full bg-surface-raised">
        {/* Fire zones beyond ±fireDeg. */}
        <span className={cn('absolute inset-y-0 left-0 transition-colors', fired === 'left' ? 'bg-mint/40' : 'bg-white/[0.04]')} style={{ width: pos(-fireDeg) }} />
        <span className={cn('absolute inset-y-0 right-0 transition-colors', fired === 'right' ? 'bg-mint/40' : 'bg-white/[0.04]')} style={{ left: pos(fireDeg) }} />
        <span className="absolute inset-y-1 w-px bg-white/20" style={{ left: '50%' }} />
        {roll !== null && (
          <span
            className={cn('absolute top-1 bottom-1 w-1.5 -translate-x-1/2 rounded-full transition-[left] duration-75', over ? 'bg-mint' : 'bg-white/70')}
            style={{ left: pos(roll) }}
          />
        )}
      </div>
      <span className="flex justify-between text-body-sm text-faint tabular-nums">
        <span>← 왼쪽 {fireDeg}°</span>
        <span className="text-sub">{roll === null ? '–' : `${roll > 0 ? '+' : ''}${Math.round(roll)}°`}</span>
        <span>오른쪽 {fireDeg}° →</span>
      </span>
    </div>
  );
}

/** Records the user's own swipe (손 넘기기) and shows each swipe as it is recognized. */
function SwipeCard({ bridge }: { bridge: Bridge }) {
  const { gestureConfig: cfg, swipeRecording: rec, send, connected, status, onGesture } = bridge;
  const [left, setLeft] = useState(0);
  const [seen, setSeen] = useState<{ dir: 'left' | 'right'; n: number } | null>(null);
  const measuring = rec?.state === 'measuring';
  useEffect(() => {
    if (!measuring) return setLeft(0);
    const end = Date.now() + (rec?.ms ?? 6000);
    const tick = () => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 200);
    return () => clearInterval(id);
  }, [measuring, rec?.ms]);
  useEffect(
    () =>
      onGesture((g) => {
        if (g.gesture === 'swipe_left' || g.gesture === 'swipe_right') setSeen((s) => ({ dir: g.gesture === 'swipe_left' ? 'left' : 'right', n: (s?.n ?? 0) + 1 }));
      }),
    [onGesture],
  );
  if (!cfg) return null;
  const live = status?.state === 'streaming';
  const sw = cfg.swipe;
  const row = (dir: 'left' | 'right', text: string, done: boolean, enabled: boolean) => (
    <li className={cn('flex items-center justify-between gap-3 rounded-lg px-4 py-3', done ? 'bg-brand-subtle' : 'bg-surface-raised', !enabled && 'opacity-50')}>
      <span className="break-keep">{text}</span>
      <Btn size="sm" variant={done ? 'secondary' : 'primary'} disabled={!connected || !live || measuring || !enabled} onClick={() => send({ type: 'gestures.recordSwipe', dir })}>
        {measuring && rec?.dir === dir ? `${left}초…` : done ? '다시' : '기록'}
      </Btn>
    </li>
  );
  return (
    <section className="flex flex-col gap-4 rounded-xl bg-surface p-5" aria-label="손 넘기기">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-title-sm">손 넘기기</h2>
        <span className="text-body-sm text-tertiary">{sw.left ? `기록됨${sw.right ? ' · 좌우 모두' : ''}` : '기록 전 (기본값)'}</span>
      </div>
      <p className="-mt-2 text-body-sm text-sub break-keep">
        책장을 넘기듯 손목을 휙 돌려서 넘기세요. 넘긴 뒤에는 손을 원래 자세로 돌리면 돼요. 실제 링은 한 번 기록해야 정확해요.
      </p>
      <ol className="flex flex-col gap-2 text-body-md">
        {row('left', '1. 6초 동안 왼쪽으로 3번 넘기기', !!sw.left, true)}
        {row('right', '2. (선택) 오른쪽으로 3번 넘기기', !!sw.right, !!sw.left)}
      </ol>
      {measuring && <p className="text-body-sm text-mint" role="status">지금 {rec?.dir === 'left' ? '왼쪽' : '오른쪽'}으로 넘기세요! ({left}초)</p>}
      {rec?.state === 'error' && <p className="text-body-sm text-destructive-foreground" role="alert">{rec.message}</p>}
      {rec?.state === 'done' && !measuring && <p className="text-body-sm text-mint">기록했어요. 아래에서 바로 확인해 보세요.</p>}
      <div className={cn('flex items-center justify-between rounded-lg px-4 py-3 text-body-md transition-colors', seen ? 'bg-brand-tint' : 'bg-surface-raised')} aria-live="polite">
        <span className="text-tertiary">인식 확인</span>
        <span key={seen?.n} className="animate-in fade-in zoom-in-95 duration-200">
          {seen ? (seen.dir === 'left' ? '← 왼쪽 넘기기 · 다음 장' : '오른쪽 넘기기 → · 이전 장') : '넘겨 보세요'}
        </span>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="flex items-center justify-between text-label-md">
          넘기기 민감도
          <span className="text-body-sm text-tertiary tabular-nums">{sw.turnDeg}° 돌리면 인식</span>
        </span>
        <input
          type="range"
          min={15}
          max={70}
          step={1}
          value={sw.turnDeg}
          disabled={!connected}
          onChange={(e) => send({ type: 'gestures.config', config: { swipe: { turnDeg: Number(e.target.value) } } })}
          className="accent-[var(--color-mint,#94bbb6)]"
          aria-label="넘기기 민감도"
        />
        <span className="flex justify-between text-body-sm text-faint">
          <span>살짝만 돌려도</span>
          <span>크게 돌려야 인식</span>
        </span>
      </label>
      {sw.left && (
        <Btn size="sm" variant="ghost" className="self-start" disabled={!connected} onClick={() => send({ type: 'gestures.config', config: { swipe: { left: null } } })}>
          기록 초기화
        </Btn>
      )}
    </section>
  );
}

/** Records how hard the user flicks the ring and shows each flick as it is recognized. */
function FlickCard({ bridge }: { bridge: Bridge }) {
  const { gestureConfig: cfg, flickRecording: rec, send, connected, status, onGesture } = bridge;
  const [left, setLeft] = useState(0);
  const [seen, setSeen] = useState(0);
  const measuring = rec?.state === 'measuring';
  useEffect(() => {
    if (!measuring) return setLeft(0);
    const end = Date.now() + (rec?.ms ?? 6000);
    const tick = () => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 200);
    return () => clearInterval(id);
  }, [measuring, rec?.ms]);
  useEffect(() => onGesture((g) => g.gesture === 'flick' && setSeen((n) => n + 1)), [onGesture]);
  if (!cfg) return null;
  const live = status?.state === 'streaming';
  return (
    <section className="flex flex-col gap-4 rounded-xl bg-surface p-5" aria-label="튕기기">
      <h2 className="text-title-sm">튕기기</h2>
      <p className="-mt-2 text-body-sm text-sub break-keep">다른 손가락으로 링을 톡 세게 튕기세요. 한 번 기록하면 튕기는 세기에 맞춰 인식해요.</p>
      <div className={cn('flex items-center justify-between gap-3 rounded-lg px-4 py-3 text-body-md', rec?.state === 'done' ? 'bg-brand-subtle' : 'bg-surface-raised')}>
        <span className="break-keep">6초 동안 링을 3번 튕기기</span>
        <Btn size="sm" variant={rec?.state === 'done' ? 'secondary' : 'primary'} disabled={!connected || !live || measuring} onClick={() => send({ type: 'gestures.recordFlick' })}>
          {measuring ? `${left}초…` : rec?.state === 'done' ? '다시' : '기록'}
        </Btn>
      </div>
      {measuring && <p className="text-body-sm text-mint" role="status">지금 링을 튕기세요! ({left}초)</p>}
      {rec?.state === 'error' && <p className="text-body-sm text-destructive-foreground" role="alert">{rec.message}</p>}
      {rec?.state === 'done' && !measuring && <p className="text-body-sm text-mint">{rec.flicks}번 잡혔어요. 기준을 맞췄어요.</p>}
      <div className={cn('flex items-center justify-between rounded-lg px-4 py-3 text-body-md transition-colors', seen ? 'bg-brand-tint' : 'bg-surface-raised')} aria-live="polite">
        <span className="text-tertiary">인식 확인</span>
        <span key={seen} className="animate-in fade-in zoom-in-95 duration-200">{seen ? `튕기기 인식됨 · ${seen}번` : '튕겨 보세요'}</span>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="flex items-center justify-between text-label-md">
          튕기기 민감도
          <span className="text-body-sm text-tertiary tabular-nums">{cfg.flickG.toFixed(1)} g</span>
        </span>
        <input
          type="range"
          min={1}
          max={5}
          step={0.1}
          value={cfg.flickG}
          disabled={!connected}
          onChange={(e) => send({ type: 'gestures.config', config: { flickG: Number(e.target.value) } })}
          className="accent-[var(--color-mint,#94bbb6)]"
          aria-label="튕기기 민감도"
        />
        <span className="flex justify-between text-body-sm text-faint">
          <span>살짝만 튕겨도</span>
          <span>세게 튕겨야 인식</span>
        </span>
      </label>
    </section>
  );
}

const CAL_STEPS: { step: CalibrationStep; text: string }[] = [
  { step: 'neutral', text: '1. 링 낀 손을 평소처럼 편하게 두고 누르세요' },
  { step: 'right', text: '2. 손목을 오른쪽으로 편하게 끝까지 돌린 채로 누르세요' },
  { step: 'left', text: '3. 이번엔 왼쪽으로 끝까지 돌린 채로 누르세요' },
];

/** Three-step tilt calibration, tilt/flick/shake sensitivity and a live tilt gauge for the real ring. */
function GestureCalibrationCard({ bridge }: { bridge: Bridge }) {
  const { gestureConfig: cfg, calibration: cal, send, connected, status } = bridge;
  const [done, setDone] = useState(0);
  const measuring = cal?.state === 'measuring';
  useEffect(() => {
    if (cal?.state === 'done') setDone(CAL_STEPS.findIndex((s) => s.step === cal.step) + 1);
  }, [cal]);
  if (!cfg) return null;
  const live = status?.state === 'streaming';
  const ref = cfg.tilt.ref;
  const slider = (label: string, value: string, num: number, min: number, max: number, stepV: number, patch: (v: number) => object, ends: [string, string]) => (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center justify-between text-label-md">
        {label}
        <span className="text-body-sm text-tertiary tabular-nums">{value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={stepV}
        value={num}
        disabled={!connected}
        onChange={(e) => send({ type: 'gestures.config', config: patch(Number(e.target.value)) })}
        className="accent-[var(--color-mint,#94bbb6)]"
        aria-label={label}
      />
      <span className="flex justify-between text-body-sm text-faint">
        <span>{ends[0]}</span>
        <span>{ends[1]}</span>
      </span>
    </label>
  );
  return (
    <section className="flex flex-col gap-4 rounded-xl bg-surface p-5" aria-label="제스처 보정">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-title-sm">제스처 보정</h2>
        <span className="text-body-sm text-tertiary">
          {ref ? `보정됨 · 오른쪽 ${Math.round(ref.rightDeg)}°${ref.leftDeg ? ` / 왼쪽 ${ref.leftDeg}°` : ''}` : '보정 전 (기본값)'}
          {cfg.tilt.invert ? ' · 좌우 반전' : ''}
        </span>
      </div>
      <TiltGauge bridge={bridge} fireDeg={cfg.tilt.fireDeg} />
      <ol className="flex flex-col gap-2 text-body-md">
        {CAL_STEPS.map(({ step, text }, i) => (
          <li key={step} className={cn('flex items-center justify-between gap-3 rounded-lg px-4 py-3', done > i ? 'bg-brand-subtle' : 'bg-surface-raised', done < i && 'opacity-50')}>
            <span className="break-keep">
              {text} <span className="text-tertiary">(2초)</span>
            </span>
            <Btn size="sm" variant={done > i ? 'secondary' : 'primary'} disabled={!connected || !live || measuring || done < i} onClick={() => send({ type: 'gestures.calibrate', step })}>
              {measuring && cal?.step === step ? '측정 중…' : done > i ? '다시' : '측정'}
            </Btn>
          </li>
        ))}
      </ol>
      {!live && <p className="text-body-sm text-tertiary">실제 링이 연결되면 보정할 수 있어요.</p>}
      {cal?.state === 'error' && <p className="text-body-sm text-destructive-foreground" role="alert">{cal.message}</p>}
      {done === 2 && cal?.state === 'done' && <p className="text-body-sm text-mint">오른쪽 보정 완료! 왼쪽도 측정하면 좌우 차이까지 맞춰져요.</p>}
      {done === 3 && cal?.state === 'done' && <p className="text-body-sm text-mint">보정 완료! 위 막대를 보면서 좌우로 기울여 확인해 보세요.</p>}
      {slider(
        '기울기 민감도',
        `${cfg.tilt.fireDeg}° 기울이면 인식`,
        cfg.tilt.fireDeg,
        8,
        45,
        1,
        (v) => ({ tilt: { fireDeg: v } }),
        ['예민하게', '크게 기울여야 인식'],
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 text-body-md">
        <span className="text-body-sm text-tertiary break-keep">링이 손가락에서 돌아가면 다시 보정해 주세요.</span>
        <span className="flex gap-2">
          <Btn size="sm" variant="secondary" disabled={!connected} onClick={() => send({ type: 'gestures.config', config: { tilt: { invert: !cfg.tilt.invert } } })}>
            좌우 바꾸기
          </Btn>
          {ref && (
            <Btn size="sm" variant="ghost" disabled={!connected} onClick={() => send({ type: 'gestures.config', config: { tilt: { ref: null } } })}>
              보정 초기화
            </Btn>
          )}
        </span>
      </div>
      {slider('흔들기 민감도', `${cfg.shakeG.toFixed(2)} g`, cfg.shakeG, 0.2, 1.5, 0.05, (v) => ({ shakeG: v }), ['쉽게 인식', '세게 흔들어야 인식'])}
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

        <SwipeCard bridge={bridge} />

        <FlickCard bridge={bridge} />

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
