import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { GESTURES, PERMISSIONS, type Mode } from '../../shared/protocol.ts';
import type { AiMessage, Bridge } from './bridge';
import { CodeView } from './CodeView';
import { describeAction } from './modes';

const SUGGESTIONS = ['게임 인터페이스', '미디어 재생/정지', 'PPT 슬라이드 제어'];
const REPLY_TIMEOUT_MS = 120_000;

type ChatMsg =
  | { id: number; role: 'user'; text: string }
  | { id: number; role: 'assistant'; text: string; choices?: string[]; draft?: Mode }
  | { id: number; role: 'error'; text: string }
  | { id: number; role: 'applied'; modeId: string; name: string; done: boolean };

type NewMsg = ChatMsg extends infer T ? (T extends ChatMsg ? Omit<T, 'id'> : never) : never;

/** crypto.randomUUID only exists in secure contexts; a phone on http://<mac-ip> is not one. */
function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Chat state lives above the tab so switching tabs keeps the conversation. */
export function useAiChat(bridge: Bridge) {
  const { onAi, send, connected, modeState } = bridge;
  const [conversationId, setConversationId] = useState(newId);
  const convRef = useRef(conversationId);
  const seq = useRef(0);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [thinking, setThinking] = useState(false);
  const [base, setBase] = useState<{ id: string; name: string } | null>(null);
  const lastUserText = useRef<string | null>(null);
  const timeout = useRef<number | undefined>(undefined);

  const push = useCallback((m: NewMsg) => {
    setMessages((ms) => [...ms, { ...m, id: ++seq.current } as ChatMsg]);
  }, []);

  const stopWaiting = useCallback(() => {
    clearTimeout(timeout.current);
    setThinking(false);
  }, []);

  useEffect(
    () =>
      onAi((m: AiMessage) => {
        if (m.conversationId !== convRef.current) return;
        if (m.type === 'ai.status') {
          if (m.state === 'thinking') setThinking(true);
          else stopWaiting();
        } else if (m.type === 'ai.reply') {
          stopWaiting();
          push({ role: 'assistant', text: m.reply, choices: m.choices, draft: m.draft });
        } else {
          stopWaiting();
          push({ role: 'error', text: m.message || 'AI 응답을 받지 못했어요.' });
        }
      }),
    [onAi, push, stopWaiting],
  );

  // The bridge never answers a turn sent before it dropped.
  useEffect(() => {
    if (!connected && thinking) {
      stopWaiting();
      push({ role: 'error', text: '맥 브리지 연결이 끊겼어요.' });
    }
  }, [connected, thinking, push, stopWaiting]);

  // Applied → confirmed once the bridge reports the mode active.
  const activeId = modeState?.activeModeId;
  useEffect(() => {
    if (!activeId) return;
    setMessages((ms) =>
      ms.some((m) => m.role === 'applied' && !m.done && m.modeId === activeId)
        ? ms.map((m) => (m.role === 'applied' && m.modeId === activeId ? { ...m, done: true } : m))
        : ms,
    );
  }, [activeId]);

  const sendText = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || thinking || !connected) return;
      lastUserText.current = text;
      push({ role: 'user', text });
      setThinking(true);
      clearTimeout(timeout.current);
      timeout.current = window.setTimeout(() => {
        setThinking(false);
        push({ role: 'error', text: '응답이 너무 오래 걸려요.' });
      }, REPLY_TIMEOUT_MS);
      send({ type: 'ai.chat', conversationId: convRef.current, text, ...(base ? { baseModeId: base.id } : {}) });
    },
    [thinking, connected, push, send, base],
  );

  const retry = useCallback(
    (errorId: number) => {
      const text = lastUserText.current;
      if (!text || thinking || !connected) return;
      setMessages((ms) => ms.filter((m) => m.id !== errorId));
      setThinking(true);
      clearTimeout(timeout.current);
      timeout.current = window.setTimeout(() => {
        setThinking(false);
        push({ role: 'error', text: '응답이 너무 오래 걸려요.' });
      }, REPLY_TIMEOUT_MS);
      send({ type: 'ai.chat', conversationId: convRef.current, text, ...(base ? { baseModeId: base.id } : {}) });
    },
    [thinking, connected, send, base, push],
  );

  const reset = useCallback(
    (nextBase: { id: string; name: string } | null = null) => {
      send({ type: 'ai.reset', conversationId: convRef.current });
      const id = newId();
      convRef.current = id;
      setConversationId(id);
      setMessages([]);
      stopWaiting();
      lastUserText.current = null;
      setBase(nextBase);
    },
    [send, stopWaiting],
  );

  /** Opens the chat editing `mode`; starts over unless that mode is already the base. */
  const editMode = useCallback(
    (mode: Mode) => {
      if (base?.id === mode.id) return;
      reset({ id: mode.id, name: mode.name });
    },
    [base, reset],
  );

  const apply = useCallback(
    (draft: Mode) => {
      const mode: Mode = { ...draft, id: draft.id || `ai-${newId().slice(0, 8)}`, builtin: false };
      send({ type: 'mode.save', mode });
      send({ type: 'mode.activate', id: mode.id });
      setMessages((ms) => [
        ...ms.filter((m) => !(m.role === 'applied' && m.modeId === mode.id)),
        { id: ++seq.current, role: 'applied', modeId: mode.id, name: mode.name, done: false },
      ]);
    },
    [send],
  );

  return { conversationId, messages, thinking, base, clearBase: () => setBase(null), sendText, retry, reset, editMode, apply };
}

export type AiChatState = ReturnType<typeof useAiChat>;

export function AiChat({ chat, bridge }: { chat: AiChatState; bridge: Bridge }) {
  const { messages, thinking, base, sendText, retry, reset, apply, clearBase } = chat;
  const { connected } = bridge;
  const [text, setText] = useState('');
  const [showSuggest, setShowSuggest] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || thinking || !connected) return;
    sendText(text);
    setText('');
    setShowSuggest(false);
  };

  const pick = (choice: string) => {
    sendText(choice);
    setShowSuggest(false);
  };

  // Choices only make sense on the newest assistant turn.
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const lastMsg = messages[messages.length - 1];

  return (
    <div className="chat">
      <div className="row chat-head">
        <h2>AI 커스텀</h2>
        <button className="chip small" onClick={() => reset()} disabled={messages.length === 0 && !base}>
          새 대화
        </button>
      </div>

      <div className="chat-log" ref={logRef} aria-live="polite">
        <div className="bubble-row assistant">
          <div className="bubble">
            {base
              ? `‘${base.name}’ 모드를 어떻게 바꿔볼까요? 바꾸고 싶은 제스처나 기능을 말해주세요.`
              : '안녕하세요! 링으로 어떤 걸 조종하고 싶으세요?'}
          </div>
        </div>
        {messages.length === 0 && !base && (
          <Choices choices={SUGGESTIONS} disabled={thinking || !connected} onPick={pick} />
        )}

        {messages.map((m, i) => {
          const next = messages[i + 1];
          switch (m.role) {
            case 'user':
              return (
                <div key={m.id} className="bubble-row user">
                  <div className="bubble">{m.text}</div>
                </div>
              );
            case 'assistant':
              return (
                <div key={m.id} className="assistant-turn">
                  <div className="bubble-row assistant">
                    <div className="bubble">{m.text}</div>
                  </div>
                  {m.choices && m.choices.length > 0 && (
                    <Choices
                      choices={m.choices}
                      picked={next?.role === 'user' ? next.text : undefined}
                      disabled={m.id !== lastAssistant || lastMsg?.id !== m.id || thinking || !connected}
                      onPick={pick}
                    />
                  )}
                  {m.draft && <DraftCard draft={m.draft} connected={connected} onApply={() => apply(m.draft!)} />}
                </div>
              );
            case 'error':
              return (
                <div key={m.id} className="bubble-row assistant">
                  <div className="bubble error-bubble" role="alert">
                    <span>{m.text}</span>
                    <button className="chip small" onClick={() => retry(m.id)} disabled={thinking || !connected}>
                      다시 시도
                    </button>
                  </div>
                </div>
              );
            case 'applied':
              return (
                <p key={m.id} className={`applied-note ${m.done ? 'done' : ''}`}>
                  {m.done
                    ? `✓ ‘${m.name}’ 적용됐어요. 링으로 바로 써보세요.`
                    : `‘${m.name}’ 저장하고 적용을 요청했어요. 권한 승인 창이 뜨면 확인해 주세요.`}
                </p>
              );
          }
        })}

        {thinking && (
          <div className="bubble-row assistant">
            <div className="bubble typing" aria-label="AI가 답변을 만드는 중">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>

      <div className="chat-input">
        {base && (
          <div className="base-chip">
            <span>수정 중: {base.name}</span>
            <button className="icon-btn" onClick={clearBase} aria-label="수정 대상 지우기">
              ✕
            </button>
          </div>
        )}
        {showSuggest && (
          <div className="chips suggest">
            {SUGGESTIONS.map((s) => (
              <button key={s} className="chip small" onClick={() => pick(s)} disabled={thinking || !connected}>
                {s}
              </button>
            ))}
          </div>
        )}
        <form className="input-bar" onSubmit={submit}>
          <button
            type="button"
            className="plus"
            aria-label="추천 문장"
            aria-expanded={showSuggest}
            onClick={() => setShowSuggest((s) => !s)}
          >
            +
          </button>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={connected ? '제스처나 연동하고 싶은 기능을 말해보세요' : '맥 브리지에 연결되면 대화할 수 있어요'}
            enterKeyHint="send"
            disabled={!connected}
            aria-label="메시지"
          />
          <button type="submit" className="send" disabled={!text.trim() || thinking || !connected} aria-label="보내기">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
              <path d="M12 19V5m0 0-6 6m6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </form>
      </div>
    </div>
  );
}

function Choices({
  choices,
  picked,
  disabled,
  onPick,
}: {
  choices: string[];
  picked?: string;
  disabled: boolean;
  onPick: (c: string) => void;
}) {
  return (
    <div className="choices" role="radiogroup" aria-label="선택지">
      {choices.map((c) => (
        <button
          key={c}
          role="radio"
          aria-checked={picked === c}
          className={`choice ${picked === c ? 'on' : ''}`}
          disabled={disabled}
          onClick={() => onPick(c)}
        >
          <span className="radio" aria-hidden />
          {c}
        </button>
      ))}
    </div>
  );
}

function DraftCard({ draft, connected, onApply }: { draft: Mode; connected: boolean; onApply: () => void }) {
  return (
    <section className="draft-card">
      <h4>{draft.name}</h4>
      {draft.description && <p className="draft-desc">{draft.description}</p>}
      <ul className="settings-list">
        <li>
          <span>연결기기</span>
          <span className="settings-val">
            MacBook Pro <span className="chev">›</span>
          </span>
        </li>
        {draft.bindings.map((b) => (
          <li key={b.gesture}>
            <div className="binding-text">
              <strong>
                {GESTURES[b.gesture]?.label ?? b.gesture} → {b.label}
              </strong>
              <small className={b.action.type === 'shell' ? 'mono' : ''}>{describeAction(b.action)}</small>
            </div>
          </li>
        ))}
      </ul>
      {draft.permissions.length > 0 && (
        <div className="perm-badges">
          {draft.permissions.map((p) => (
            <span key={p} className={`risk ${PERMISSIONS[p]?.risk ?? 'medium'}`}>
              {PERMISSIONS[p]?.label ?? p}
            </span>
          ))}
        </div>
      )}
      {draft.script && <CodeView code={draft.script} />}
      <button className="primary apply-btn" onClick={onApply} disabled={!connected}>
        컨트롤러 설정 적용하기
      </button>
    </section>
  );
}
