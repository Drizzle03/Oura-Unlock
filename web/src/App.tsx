import { useCallback, useEffect, useState } from 'react';
import { GESTURES, type GestureId, type Mode } from '../../shared/protocol.ts';
import { ActionLog } from './ActionLog';
import { AiChat, useAiChat } from './AiChat';
import { Community } from './CommunityTab';
import { POSTS, TOP_POSTS, savedModeId } from './community';
import { useBridge, type Bridge } from './bridge';
import { ModeSheet } from './ModeSheet';
import { CATEGORY_LABEL } from './modes';
import { PermissionDialog } from './PermissionDialog';
import { SensorChart } from './SensorChart';
import { Settings } from './Settings';
import { TemplateCard } from './TemplateCard';
import { Toast } from './Toast';

type Tab = 'home' | 'ai' | 'community' | 'me' | 'lab';
type Sheet = { kind: 'mode'; id: string } | { kind: 'post'; id: string };

const STATE_LABEL: Record<string, string> = {
  idle: '대기 중',
  connecting: '연결 중…',
  connected: '연결됨',
  streaming: '연결됨',
  error: '오류',
};

const MOTION_LABEL: Record<string, string> = {
  tilt_left: '왼쪽 기울이기',
  tilt_right: '오른쪽 기울이기',
  flick: '튕기기',
  shake: '흔들기',
};

export function App() {
  const bridge = useBridge();
  const chat = useAiChat(bridge);
  const [tab, setTab] = useState<Tab>('home');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  const openMode = useCallback((id: string) => setSheet({ kind: 'mode', id }), []);
  const openPost = useCallback((id: string) => setSheet({ kind: 'post', id }), []);
  const keyboardOpen = useChatViewport(tab === 'ai');
  const modes = bridge.modeState?.modes;

  const editWithAi = useCallback(
    (mode: Mode) => {
      chat.editMode(mode);
      setSheet(null);
      setTab('ai');
    },
    [chat],
  );

  let sheetEl = null;
  if (sheet?.kind === 'mode') {
    const mode = modes?.find((m) => m.id === sheet.id);
    if (mode) sheetEl = <ModeSheet bridge={bridge} mode={mode} onClose={closeSheet} onEditWithAi={editWithAi} />;
  } else if (sheet?.kind === 'post') {
    const post = POSTS.find((p) => p.id === sheet.id);
    if (post) {
      const id = savedModeId(post);
      const saved = modes?.find((m) => m.id === id);
      const mode: Mode = saved ?? { ...post.mode, id, builtin: false };
      sheetEl = (
        <ModeSheet
          bridge={bridge}
          mode={mode}
          onClose={closeSheet}
          onEditWithAi={saved ? editWithAi : undefined}
          community={{
            installed: !!saved,
            onAdd: () => bridge.send({ type: 'mode.save', mode: { ...post.mode, id, builtin: false } }),
          }}
        />
      );
    }
  }

  return (
    <div className={`app ${tab === 'ai' ? 'chat-open' : ''} ${keyboardOpen ? 'kb-open' : ''}`}>
      <header className="top">
        <span className="logo">ŌURA UNLOCK</span>
      </header>
      <main className={tab === 'ai' ? 'chat-main' : ''}>
        {tab === 'home' && (
          <Home
            bridge={bridge}
            openLab={() => setTab('lab')}
            openMode={openMode}
            openPost={openPost}
            startAi={() => setTab('ai')}
            openCommunity={() => setTab('community')}
          />
        )}
        {tab === 'lab' && <Lab bridge={bridge} />}
        {tab === 'ai' && <AiChat chat={chat} bridge={bridge} />}
        {tab === 'community' && <Community bridge={bridge} openPost={openPost} startAi={() => setTab('ai')} />}
        {tab === 'me' && <Settings bridge={bridge} />}
      </main>
      {sheetEl}
      <PermissionDialog bridge={bridge} />
      <Toast error={bridge.error} onDismiss={bridge.dismissError} />
      <nav className="tabs">
        {(
          [
            ['home', '홈'],
            ['ai', '✦ AI'],
            ['community', '커뮤니티'],
            ['me', '내 정보'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

/**
 * Keeps the chat layout inside the visible area when the on-screen keyboard
 * opens (iOS doesn't shrink dvh for it). Returns whether the keyboard looks open.
 */
function useChatViewport(active: boolean) {
  const [kb, setKb] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!active || !vv) return;
    const update = () => {
      root.style.setProperty('--app-h', `${vv.height}px`);
      setKb(window.innerHeight - vv.height > 120);
    };
    update();
    vv.addEventListener('resize', update);
    return () => {
      vv.removeEventListener('resize', update);
      root.style.removeProperty('--app-h');
      setKb(false);
    };
  }, [active]);
  return kb;
}

function RingCard({ bridge, onClick }: { bridge: Bridge; onClick?: () => void }) {
  const { connected, status } = bridge;
  const name = status?.kind === 'ring' ? 'Oura Ring 5' : '가상 링 (개발용)';
  const state = !connected ? '맥 브리지 꺼짐' : STATE_LABEL[status?.state ?? 'idle'];
  return (
    <button className="card ring-card" onClick={onClick}>
      <span className={`dot ${connected && status?.state === 'streaming' ? 'live' : ''}`} />
      <span className="ring-text">
        <strong>{name}</strong>
        <small>{state}</small>
      </span>
      <span className="chev">›</span>
    </button>
  );
}

function ActiveModeCard({ bridge, openMode }: { bridge: Bridge; openMode: (id: string) => void }) {
  const { modeState, send, connected } = bridge;
  const active = modeState?.modes.find((m) => m.id === modeState.activeModeId);
  return (
    <section className="card active-mode">
      <div className="active-text">
        <small>
          활성 모드
          {modeState?.dryRun && <span className="tag subtle">테스트 모드</span>}
        </small>
        {active ? (
          <button className="link" onClick={() => openMode(active.id)}>
            {active.name}
          </button>
        ) : (
          <strong className="none">활성 모드 없음</strong>
        )}
      </div>
      {active && (
        <button className="secondary" onClick={() => send({ type: 'mode.deactivate' })} disabled={!connected}>
          해제
        </button>
      )}
    </section>
  );
}

function Home({
  bridge,
  openLab,
  openMode,
  openPost,
  startAi,
  openCommunity,
}: {
  bridge: Bridge;
  openLab: () => void;
  openMode: (id: string) => void;
  openPost: (id: string) => void;
  startAi: () => void;
  openCommunity: () => void;
}) {
  const { modeState, connected } = bridge;
  const builtins = modeState?.modes.filter((m) => m.builtin) ?? [];
  const mine = modeState?.modes.filter((m) => !m.builtin) ?? [];
  const activeId = modeState?.activeModeId;
  return (
    <>
      <RingCard bridge={bridge} onClick={openLab} />
      <ActiveModeCard bridge={bridge} openMode={openMode} />
      <section className="card hero">
        <h2>
          나만의 오우라링
          <br />
          커스텀하기
        </h2>
        <p>새로운 링을 구매하셨나요? AI와 대화하며 링을 나만의 컨트롤러로 커스텀해보세요.</p>
        <button className="primary" onClick={startAi}>
          커스텀 시작하기
        </button>
      </section>

      {mine.length > 0 && (
        <section>
          <h3 className="section-title">내 모드</h3>
          <div className="mode-row">
            {mine.map((m) => (
              <TemplateCard
                key={m.id}
                className="in-row"
                author={m.author}
                title={m.name}
                tags={m.tags ?? [CATEGORY_LABEL[m.category]]}
                description={m.description}
                hasScript={!!m.script}
                likeId={`mode:${m.id}`}
                active={activeId === m.id}
                onOpen={() => openMode(m.id)}
              />
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="row section-head">
          <h3 className="section-title">인기 템플릿</h3>
          <button className="more" onClick={openCommunity}>
            더보기 ›
          </button>
        </div>
        {!modeState && (
          <p className="muted">{connected ? '불러오는 중…' : '맥 브리지에 연결되면 기본 템플릿도 볼 수 있어요.'}</p>
        )}
        {/* Remount when templates arrive: scroll-snap would otherwise stay on the
            first community card after the built-ins are inserted before it. */}
        <div className="mode-row" key={builtins.length}>
          {builtins.map((m) => (
            <TemplateCard
              key={m.id}
              className="in-row"
              author={m.author}
              title={m.name}
              tags={m.tags ?? [CATEGORY_LABEL[m.category]]}
              description={m.description}
              hasScript={!!m.script}
              likeId={`mode:${m.id}`}
              active={activeId === m.id}
              onOpen={() => openMode(m.id)}
            />
          ))}
          {TOP_POSTS.slice(0, 3).map((p) => (
            <TemplateCard
              key={p.id}
              className="in-row"
              author={`@${p.handle}`}
              avatarColor={p.avatarColor}
              title={p.title}
              tags={p.tags}
              description={p.description}
              hasScript={!!p.mode.script}
              likeId={`post:${p.id}`}
              likes={p.likes}
              downloads={p.downloads}
              active={activeId === savedModeId(p)}
              onOpen={() => openPost(p.id)}
            />
          ))}
        </div>
      </section>
    </>
  );
}

function Lab({ bridge }: { bridge: Bridge }) {
  const { status, mockMotions, gestures, recording, lastSaved, samples, send, modeState, actions } = bridge;
  const [label, setLabel] = useState('');
  const active = modeState?.modes.find((m) => m.id === modeState.activeModeId);

  return (
    <>
      <p className="lab-mode">
        활성 모드 · <strong>{active?.name ?? '없음'}</strong>
        {modeState?.dryRun && <span className="tag subtle">테스트 모드</span>}
      </p>
      <RingCard bridge={bridge} />
      {status?.state === 'error' && <p className="error">{status.message}</p>}

      <section className="card">
        <div className="row">
          <h3>센서 랩</h3>
          <div className="seg">
            {(['mock', 'ring'] as const).map((k) => (
              <button key={k} className={status?.kind === k ? 'on' : ''} onClick={() => send({ type: 'source', kind: k })}>
                {k === 'mock' ? '가상 링' : '실제 링'}
              </button>
            ))}
          </div>
        </div>
        <SensorChart samples={samples} />
      </section>

      {status?.kind === 'mock' && (
        <section className="card">
          <h3>가상 동작 재생</h3>
          <div className="chips">
            {mockMotions.map((m) => (
              <button key={m} className="chip" onClick={() => send({ type: 'mock.play', motion: m })}>
                {MOTION_LABEL[m] ?? m}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="card">
        <h3>데이터 녹화</h3>
        <p className="muted">제스처를 정할 때 쓸 동작 데이터를 라벨과 함께 저장합니다.</p>
        <div className="row">
          <input
            placeholder="라벨 (예: 손가락 튕기기)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            disabled={!!recording}
          />
          {recording ? (
            <button className="danger" onClick={() => send({ type: 'record.stop' })}>
              정지
            </button>
          ) : (
            <button className="primary" onClick={() => send({ type: 'record.start', label })}>
              녹화
            </button>
          )}
        </div>
        {recording && <p className="muted">● 녹화 중: {recording}</p>}
        {!recording && lastSaved && (
          <p className="muted">
            저장됨: {lastSaved.file} ({lastSaved.samples}개 샘플)
          </p>
        )}
      </section>

      <section className="card">
        <h3>인식된 제스처</h3>
        {gestures.length === 0 ? (
          <p className="muted">아직 없음</p>
        ) : (
          <ul className="log">
            {gestures.map((g) => (
              <li key={g.t + g.gesture}>
                <strong>{GESTURES[g.gesture as GestureId]?.label ?? g.gesture}</strong>
                <time>{new Date(g.t).toLocaleTimeString()}</time>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ActionLog entries={actions} />
    </>
  );
}
