/**
 * AI 대화 (Figma 03-1 · 03-2 · 03-3): function blueprint on top, chat bubbles,
 * quick replies / radio options, the live build transcript (AiWork) while the
 * AI developer works, and a result card that opens the result sheet (04-1).
 */
import { IconArrowDown, IconCrossMedium } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { IconPlay as IconPlayFilled } from '@central-icons-react/round-filled-radius-3-stroke-2';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { GESTURES, type Mode } from '../../shared/protocol.ts';
import { cn } from '@/lib/utils';
import type { AiMessage, Bridge } from './bridge';
import { Lightbox, Screenshot, WorkPanel, previewsOf, reducedMotion, type PreviewImage, type Work, type WorkStep } from './AiWork';
import { A } from './ui/assets';
import { Btn, Chip, Glyph } from './ui/kit';

const SUGGESTIONS = ['발표할 때 슬라이드 넘기기', '게임 컨트롤러', '음악·영상 재생/정지'];
/** Gives up when the bridge has said nothing (no progress either) for this long. */
const REPLY_TIMEOUT_MS = 150_000;

type ChatMsg =
  | { id: number; role: 'user'; text: string }
  | ({ id: number; role: 'work' } & Work)
  | { id: number; role: 'assistant'; text: string; choices?: string[]; draft?: Mode; preview?: PreviewImage }
  | { id: number; role: 'error'; text: string }
  | { id: number; role: 'applied'; mode: Mode; done: boolean };

type WorkMsg = Extract<ChatMsg, { role: 'work' }>;

/** Ends the in-flight work panel: stamps the end time and settles steps still running. */
function closeWork(ms: ChatMsg[], workId: number | null, outcome: 'done' | 'error'): ChatMsg[] {
  if (workId == null) return ms;
  const end = Date.now();
  return ms.map((m) =>
    m.id === workId && m.role === 'work' && !m.endedAt
      ? {
          ...m,
          endedAt: end,
          outcome,
          steps: m.steps.map((s) => (s.status === 'running' ? { ...s, status: outcome === 'done' || s.kind === 'text' ? 'done' : 'error' } : s)),
        }
      : m,
  );
}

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
  /** What the conversation is for (the Customize category picked), shown as 용도. */
  const [topic, setTopic] = useState<string | null>(null);
  const lastUserText = useRef<string | null>(null);
  const timeout = useRef<number | undefined>(undefined);
  /** The live work panel of the in-flight turn, and when that turn was sent. */
  const workId = useRef<number | null>(null);
  const sentAt = useRef(Date.now());
  /** Progress that arrives after the turn ended (or for an abandoned one) is dropped. */
  const inFlight = useRef(false);

  const push = useCallback((m: NewMsg) => {
    setMessages((ms) => [...ms, { ...m, id: ++seq.current } as ChatMsg]);
  }, []);

  const armTimeout = useCallback(() => {
    clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => {
      inFlight.current = false;
      setThinking(false);
      const id = workId.current;
      workId.current = null;
      setMessages((ms) => [...closeWork(ms, id, 'error'), { id: ++seq.current, role: 'error', text: '응답이 너무 오래 걸려요.' }]);
    }, REPLY_TIMEOUT_MS);
  }, []);

  const stopWaiting = useCallback(() => {
    clearTimeout(timeout.current);
    setThinking(false);
  }, []);

  /** Applies `f` to the live work panel, creating it on the turn's first progress event. */
  const updateWork = useCallback((f: (w: WorkMsg) => WorkMsg) => {
    // Pick the id outside the updater: updaters must stay pure (StrictMode runs them twice).
    if (workId.current == null) workId.current = ++seq.current;
    const id = workId.current;
    const startedAt = sentAt.current;
    setMessages((ms) => {
      if (!ms.some((m) => m.id === id)) ms = [...ms, { id, role: 'work', steps: [], startedAt }];
      return ms.map((m) => (m.id === id && m.role === 'work' ? f(m) : m));
    });
  }, []);

  useEffect(
    () =>
      onAi((m: AiMessage) => {
        if (m.conversationId !== convRef.current) return;
        switch (m.type) {
          case 'ai.status':
            if (m.state === 'thinking') setThinking(true);
            else {
              inFlight.current = false;
              stopWaiting();
              const id = workId.current;
              workId.current = null;
              setMessages((ms) => closeWork(ms, id, 'done'));
            }
            return;
          case 'ai.progress': {
            if (!inFlight.current) return;
            armTimeout();
            const { type: _t, conversationId: _c, ...step } = m;
            updateWork((w) => {
              const i = w.steps.findIndex((s) => s.stepId === step.stepId);
              const steps = i < 0 ? [...w.steps, step as WorkStep] : w.steps.map((s, j) => (j === i ? { ...s, ...step } : s));
              return { ...w, steps };
            });
            return;
          }
          case 'ai.estimate': {
            if (!inFlight.current) return;
            armTimeout();
            const { type: _t, conversationId: _c, ...est } = m;
            updateWork((w) => ({ ...w, estimate: { ...est, at: Date.now() } }));
            return;
          }
          case 'ai.reply': {
            inFlight.current = false;
            stopWaiting();
            const id = workId.current;
            workId.current = null;
            // Give an id-less draft one now so preview and apply use the same mode id.
            const draft = m.draft && { ...m.draft, id: m.draft.id || `ai-${newId().slice(0, 8)}` };
            setMessages((ms) => {
              const work = ms.find((x): x is WorkMsg => x.id === id && x.role === 'work');
              const preview = work ? previewsOf(work).at(-1) : undefined;
              return [
                ...closeWork(ms, id, 'done'),
                { id: ++seq.current, role: 'assistant', text: m.reply, choices: m.choices, draft, preview: draft ? preview : undefined },
              ];
            });
            return;
          }
          case 'ai.error': {
            inFlight.current = false;
            stopWaiting();
            const id = workId.current;
            workId.current = null;
            setMessages((ms) => [...closeWork(ms, id, 'error'), { id: ++seq.current, role: 'error', text: m.message || 'AI 응답을 받지 못했어요.' }]);
            return;
          }
        }
      }),
    [onAi, stopWaiting, armTimeout, updateWork],
  );

  // The bridge never answers a turn sent before it dropped.
  useEffect(() => {
    if (!connected && thinking) {
      inFlight.current = false;
      stopWaiting();
      const id = workId.current;
      workId.current = null;
      setMessages((ms) => [...closeWork(ms, id, 'error'), { id: ++seq.current, role: 'error', text: '맥 브리지 연결이 끊겼어요.' }]);
    }
  }, [connected, thinking, stopWaiting]);

  // Applied → confirmed once the bridge reports the mode active.
  // Keyed on every mode-state push so re-applying an already active mode confirms too.
  const activeId = modeState?.activeModeId;
  useEffect(() => {
    if (!activeId) return;
    setMessages((ms) =>
      ms.some((m) => m.role === 'applied' && !m.done && m.mode.id === activeId)
        ? ms.map((m) => (m.role === 'applied' && m.mode.id === activeId ? { ...m, done: true } : m))
        : ms,
    );
  }, [activeId, modeState]);

  const sendText = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || thinking || !connected) return;
      lastUserText.current = text;
      push({ role: 'user', text });
      setThinking(true);
      workId.current = null;
      inFlight.current = true;
      sentAt.current = Date.now();
      armTimeout();
      send({ type: 'ai.chat', conversationId: convRef.current, text, ...(base ? { baseModeId: base.id } : {}) });
    },
    [thinking, connected, push, send, base, armTimeout],
  );

  const retry = useCallback(
    (errorId: number) => {
      const text = lastUserText.current;
      if (!text || thinking || !connected) return;
      setMessages((ms) => ms.filter((m) => m.id !== errorId));
      setThinking(true);
      workId.current = null;
      inFlight.current = true;
      sentAt.current = Date.now();
      armTimeout();
      send({ type: 'ai.chat', conversationId: convRef.current, text, ...(base ? { baseModeId: base.id } : {}) });
    },
    [thinking, connected, send, base, armTimeout],
  );

  const reset = useCallback(
    (nextBase: { id: string; name: string } | null = null) => {
      send({ type: 'ai.reset', conversationId: convRef.current });
      const id = newId();
      convRef.current = id;
      setConversationId(id);
      setMessages([]);
      workId.current = null;
      inFlight.current = false;
      stopWaiting();
      lastUserText.current = null;
      setBase(nextBase);
      setTopic(null);
    },
    [send, stopWaiting],
  );

  /** New conversation whose first message is `text` (a Customize category); sent once the bridge is up. */
  const start = useCallback(
    (text: string, nextTopic: string | null) => {
      reset(null);
      setTopic(nextTopic);
      if (!connected) return false;
      const t = text.trim();
      lastUserText.current = t;
      setMessages([{ id: ++seq.current, role: 'user', text: t }]);
      setThinking(true);
      workId.current = null;
      inFlight.current = true;
      sentAt.current = Date.now();
      armTimeout();
      send({ type: 'ai.chat', conversationId: convRef.current, text: t });
      return true;
    },
    [reset, connected, send, armTimeout],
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
        ...ms.filter((m) => !(m.role === 'applied' && m.mode.id === mode.id)),
        { id: ++seq.current, role: 'applied', mode, done: false },
      ]);
    },
    [send],
  );

  const lastDraft = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'assistant' && m.draft) return m.draft;
    }
    return undefined;
  }, [messages]);
  const title = messages.find((m): m is Extract<ChatMsg, { role: 'user' }> => m.role === 'user')?.text ?? base?.name ?? null;

  return {
    conversationId,
    messages,
    thinking,
    base,
    topic,
    title,
    lastDraft,
    clearBase: () => setBase(null),
    sendText,
    start,
    retry,
    reset,
    editMode,
    apply,
  };
}

export type AiChatState = ReturnType<typeof useAiChat>;

/** Messages and panels rise in as they arrive. */
const MSG_ENTER = 'animate-in fade-in slide-in-from-bottom-2 duration-300 ease-out';
const BUBBLE = 'px-4 py-3 text-body-lg whitespace-pre-wrap wrap-anywhere';

function AiBubble({ children, className, ...rest }: React.ComponentProps<'div'>) {
  return (
    <div className="flex">
      <div className={cn(BUBBLE, 'max-w-[min(294px,86%)] rounded-[20px_20px_20px_6px] bg-surface-raised', MSG_ENTER, className)} {...rest}>
        {children}
      </div>
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className={cn(BUBBLE, 'max-w-[min(282px,80%)] rounded-[20px_20px_6px_20px] bg-brand-tint', MSG_ENTER)}>{text}</div>
    </div>
  );
}

/** "외 N개" summary of a list. */
const more = (items: string[]) => (items.length === 0 ? '' : items.length === 1 ? items[0] : `${items[0]} 외 ${items.length - 1}개`);

export interface Blueprint {
  fields: { label: string; value: string | null }[];
  filled: number;
  done: boolean;
}

/** 기능 설계도: what is known so far, from the conversation and the latest draft. */
export function blueprintOf(chat: AiChatState, connected: boolean): Blueprint {
  const d = chat.lastDraft;
  const purpose = chat.topic ?? chat.base?.name ?? (chat.title ? chat.title : null);
  const triggers = d ? d.bindings.map((b) => GESTURES[b.gesture]?.label ?? b.gesture) : [];
  const actions = d ? d.bindings.map((b) => b.label) : [];
  const fields = [
    { label: '용도', value: purpose },
    { label: '트리거', value: d ? (triggers.length ? more(triggers) : d.script ? '코드로 감지' : null) : null },
    { label: '동작', value: d ? (actions.length ? more(actions) : d.uiTitle ?? (d.script ? '스크립트 동작' : null)) : null },
    { label: '연결 기기', value: d && connected ? 'Mac' : null },
  ];
  const filled = fields.filter((f) => f.value).length;
  return { fields, filled, done: !!d && filled === fields.length };
}

/** Function blueprint card (pinned at the top of the chat; tap to fold). */
export function BlueprintCard({ bp, className, tone = 'surface' }: { bp: Blueprint; className?: string; tone?: 'surface' | 'brand' }) {
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <section aria-label="기능 설계도" className={cn('flex flex-col gap-3.5 rounded-lg p-4', tone === 'brand' ? 'bg-brand-subtle' : 'bg-surface', className)}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={id} className="flex items-center gap-2 text-left">
        <Glyph src={A.sparkle16} size={16} />
        <span className="min-w-0 flex-1 text-label-md">기능 설계도</span>
        <span className="shrink-0 text-label-sm text-mint">{bp.done ? '설계 완료' : `${bp.filled} / ${bp.fields.length} 완성`}</span>
      </button>
      <div className="h-1 overflow-hidden rounded-[2px] bg-black" role="progressbar" aria-valuemin={0} aria-valuemax={bp.fields.length} aria-valuenow={bp.filled} aria-label="설계 진행">
        <div className="h-full rounded-[2px] bg-mint-strong transition-[width] duration-500 ease-out" style={{ width: `${(bp.filled / bp.fields.length) * 100}%` }} />
      </div>
      <div id={id} className={cn('grid grid-cols-2 gap-2', !open && 'hidden')}>
        {bp.fields.map((f) => (
          <div key={f.label} className="flex min-w-0 flex-col gap-0.5 rounded-[10px] bg-surface px-3 py-2">
            <span className="flex items-center gap-1 text-body-sm text-tertiary">
              {f.label}
              {f.value && <Glyph src={A.check12} size={12} />}
            </span>
            <span className={cn('truncate text-label-md', !f.value && 'text-faint')}>{f.value ?? '대화하며 채워져요'}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function AiChat({
  chat,
  bridge,
  keyboardOpen,
  onOpenScreen,
  onOpenResult,
  variant = 'mobile',
}: {
  chat: AiChatState;
  bridge: Bridge;
  keyboardOpen?: boolean;
  /** Desktop: no pinned blueprint (it lives in the side panel), 640px column, wide composer. */
  variant?: 'mobile' | 'desktop';
  /** Opens a mode's own screen (also for an unsaved draft). */
  onOpenScreen: (mode: Mode) => void;
  /** Opens the result sheet (04-1) for a draft. */
  onOpenResult: (draft: Mode) => void;
}) {
  const { messages, thinking, base, sendText, retry, clearBase } = chat;
  const { connected } = bridge;
  const [text, setText] = useState('');
  const [showSuggest, setShowSuggest] = useState(false);
  const [lightbox, setLightbox] = useState<{ images: PreviewImage[]; index: number } | null>(null);
  const openImage = useCallback((images: PreviewImage[], index: number) => setLightbox({ images, index }), []);
  const closeLightbox = useCallback(() => setLightbox(null), []);
  const logRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { away, toBottom } = useStickToBottom(logRef, contentRef);
  const bp = blueprintOf(chat, connected);

  // Sending always brings the conversation back to the bottom.
  const lastId = messages[messages.length - 1]?.id;
  const lastRole = messages[messages.length - 1]?.role;
  useLayoutEffect(() => {
    if (lastRole === 'user') toBottom(true);
  }, [lastId, lastRole, toBottom]);

  const liveWork = messages.some((m) => m.role === 'work' && !m.endedAt);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || thinking || !connected) return;
    sendText(text);
    setText('');
    setShowSuggest(false);
  };

  const pick = (choice: string) => {
    // "직접 입력" style options hand over to the keyboard instead of sending.
    if (/직접/.test(choice)) {
      inputRef.current?.focus();
      return;
    }
    sendText(choice);
    setShowSuggest(false);
  };

  // Choices only make sense on the newest assistant turn.
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const lastMsg = messages[messages.length - 1];
  const placeholder = !connected
    ? '맥 브리지에 연결되면 대화할 수 있어요'
    : chat.lastDraft
      ? '더 바꾸고 싶은 점이 있으면 말해보세요'
      : messages.length <= 2
        ? '원하는 상황을 자유롭게 말해보세요'
        : '제스처나 연동하고 싶은 기능을 말해보세요';

  const desktop = variant === 'desktop';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!desktop && (
        <div className="shrink-0 px-6 pt-[5px] pb-1">
          <BlueprintCard bp={bp} />
        </div>
      )}
      <div
        ref={logRef}
        aria-live="polite"
        aria-label="AI 커스텀 대화"
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [mask-image:linear-gradient(to_bottom,transparent,#000_16px)]"
      >
        <div ref={contentRef} className={desktop ? 'mx-auto flex w-full max-w-[688px] flex-col gap-4 px-6 pt-4 pb-6' : 'flex flex-col gap-3 px-6 pt-4 pb-6'}>
          {messages.length === 0 && (
            <>
              <AiBubble>
                {base
                  ? `‘${base.name}’ 기능을 어떻게 바꿔볼까요?\n바꾸고 싶은 제스처나 동작을 말해주세요.`
                  : '안녕하세요! 링으로 어떤 걸 하고 싶으세요?\n상황을 말해주시면 함께 설계해 드려요.'}
              </AiBubble>
              {!base && <Choices choices={SUGGESTIONS} disabled={thinking || !connected} onPick={pick} />}
            </>
          )}

          {messages.map((m, i) => {
            const next = messages[i + 1];
            switch (m.role) {
              case 'user':
                return <UserBubble key={m.id} text={m.text} />;
              case 'work':
                return (
                  <div key={m.id} className="flex flex-col">
                    <WorkPanel work={m} onOpenImage={openImage} />
                  </div>
                );
              case 'assistant':
                return (
                  <div key={m.id} className="flex flex-col gap-2">
                    <AiBubble>{m.text}</AiBubble>
                    {m.draft && m.preview && (
                      <Screenshot image={m.preview} onOpen={() => openImage([m.preview!], 0)} className={cn(MSG_ENTER, 'delay-75 fill-mode-backwards')} />
                    )}
                    {m.draft && (
                      <ResultPreview
                        draft={m.draft}
                        onOpen={() => onOpenResult(m.draft!)}
                        onPreview={m.draft.uiHash && connected ? () => onOpenScreen(m.draft!) : undefined}
                      />
                    )}
                    {m.choices && m.choices.length > 0 && (
                      <Choices
                        choices={m.choices}
                        picked={next?.role === 'user' ? next.text : undefined}
                        disabled={m.id !== lastAssistant || lastMsg?.id !== m.id || thinking || !connected}
                        onPick={pick}
                      />
                    )}
                  </div>
                );
              case 'error':
                return (
                  <AiBubble key={m.id} role="alert" className="flex flex-col items-start gap-2.5 bg-destructive/20">
                    <span>{m.text}</span>
                    <Btn size="sm" onClick={() => retry(m.id)} disabled={thinking || !connected}>
                      다시 시도
                    </Btn>
                  </AiBubble>
                );
              case 'applied':
                return (
                  <div key={m.id} className={cn('flex flex-col items-center gap-2.5 self-center py-1', MSG_ENTER)}>
                    <p className={cn('px-3 text-center text-body-sm', m.done ? 'text-mint' : 'text-tertiary')}>
                      {m.done ? `✓ ‘${m.mode.name}’ 링에 적용됐어요` : `‘${m.mode.name}’ 저장하고 적용을 요청했어요. 권한 창이 뜨면 확인해 주세요.`}
                    </p>
                    {m.done && m.mode.uiHash && (
                      <Btn size="sm" onClick={() => onOpenScreen(bridge.modeState?.modes.find((x) => x.id === m.mode.id) ?? m.mode)}>
                        <IconPlayFilled className="size-3.5" aria-hidden />
                        {m.mode.uiTitle ?? '화면 열기'}
                      </Btn>
                    )}
                  </div>
                );
            }
          })}

          {thinking && !liveWork && (
            <div role="status" aria-label="AI가 답변을 만드는 중" className="flex items-center gap-2 pt-1 text-body-sm text-tertiary">
              <Glyph src={A.sparkle12} size={12} className="animate-pulse" />
              <span className="shimmer-text">생각하는 중</span>
            </div>
          )}
        </div>
        {away && liveWork && (
          <button
            onClick={() => toBottom(true)}
            className="sticky bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-sheet/95 px-3 py-1.5 text-body-sm text-teal shadow-[0_4px_16px_rgb(0_0_0/0.5)] backdrop-blur animate-in fade-in slide-in-from-bottom-1 duration-200"
          >
            <IconArrowDown className="size-3.5" aria-hidden />
            진행 상황 보기
          </button>
        )}
      </div>
      {lightbox && <Lightbox images={lightbox.images} index={lightbox.index} onClose={closeLightbox} />}

      <div
        className={
          desktop
            ? 'mx-auto flex w-full max-w-[688px] shrink-0 flex-col gap-2 px-6 pt-3 pb-8'
            : cn('flex shrink-0 flex-col gap-2 bg-glass px-4 pt-3 backdrop-blur-[20px]', keyboardOpen ? 'pb-2' : 'pb-[max(42px,calc(env(safe-area-inset-bottom)+8px))]')
        }
      >
        {(base || showSuggest) && (
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
            {base && (
              <span className="flex h-8 max-w-full shrink-0 items-center gap-1 rounded-full bg-brand-tint pr-1 pl-3 text-label-sm text-teal">
                <span className="min-w-0 truncate">수정 중: {base.name}</span>
                <button onClick={clearBase} aria-label="수정 대상 지우기" className="grid size-6 place-items-center rounded-full hover:bg-white/10">
                  <IconCrossMedium className="size-3.5" aria-hidden />
                </button>
              </span>
            )}
            {showSuggest &&
              SUGGESTIONS.map((s) => (
                <Chip key={s} onClick={() => pick(s)} disabled={thinking || !connected} className="h-8 py-0 text-label-sm">
                  {s}
                </Chip>
              ))}
          </div>
        )}
        <form
          className={desktop ? 'flex h-14 items-center gap-3 rounded-[28px] bg-surface-raised py-2 pr-2 pl-5 backdrop-blur-[20px]' : 'flex h-12 items-center gap-3 rounded-full bg-surface-raised py-1 pr-1 pl-4'}
          onSubmit={submit}
        >
          {!desktop && (
            <button type="button" className="-m-1.5 grid place-items-center rounded-full p-1.5" aria-label="추천 문장" aria-expanded={showSuggest} onClick={() => setShowSuggest((s) => !s)}>
              <Glyph src={A.plus} size={18} className={cn('transition-transform duration-200', showSuggest && 'rotate-45')} />
            </button>
          )}
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={placeholder}
            enterKeyHint="send"
            disabled={!connected}
            aria-label="메시지"
            // 16px keeps iOS from zooming on focus.
            className="h-6 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-[14px] placeholder:text-tertiary focus-visible:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            className={cn('shrink-0 rounded-full transition-opacity disabled:cursor-default', (thinking || !connected) && 'opacity-40')}
            disabled={!text.trim() || thinking || !connected}
            aria-label="보내기"
          >
            <Glyph src={A.send} size={40} />
          </button>
        </form>
      </div>
    </div>
  );
}

/** Quick replies as chips; long option lists read better as a radio list (Figma Radio Option). */
function Choices({ choices, picked, disabled, onPick }: { choices: string[]; picked?: string; disabled: boolean; onPick: (c: string) => void }) {
  const asList = choices.some((c) => c.length > 14);
  if (!asList)
    return (
      <div role="group" aria-label="선택지" className={cn('flex flex-wrap gap-2', MSG_ENTER, 'delay-100 fill-mode-backwards')}>
        {choices.map((c) => (
          <Chip key={c} selected={picked === c} disabled={disabled && picked !== c} onClick={() => !disabled && onPick(c)} aria-disabled={disabled}>
            {c}
          </Chip>
        ))}
      </div>
    );
  return (
    <div role="radiogroup" aria-label="선택지" className={cn('flex flex-col gap-3.5 rounded-lg bg-surface p-4', MSG_ENTER, 'delay-100 fill-mode-backwards')}>
      {choices.map((c) => {
        const on = picked === c;
        return (
          <button
            key={c}
            role="radio"
            aria-checked={on}
            disabled={disabled && !on}
            onClick={() => !disabled && onPick(c)}
            className="flex items-center gap-3 text-left disabled:cursor-default"
          >
            {on ? <Glyph src={A.radioOn} size={18} /> : <span className="size-[18px] shrink-0 rounded-full border-[1.5px] border-line-strong" aria-hidden />}
            <span className={cn('text-body-md', on ? 'text-foreground' : 'text-sub')}>{c}</span>
          </button>
        );
      })}
    </div>
  );
}

/** "result preview" card under the final AI message (03-3). */
function ResultPreview({ draft, onOpen, onPreview }: { draft: Mode; onOpen: () => void; onPreview?: () => void }) {
  const n = draft.bindings.length;
  return (
    <section aria-label={`설계 결과: ${draft.name}`} className={cn('flex flex-col gap-3.5 rounded-lg bg-surface p-4', MSG_ENTER, 'delay-100 fill-mode-backwards')}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="truncate text-title-sm">{draft.name}</h3>
        <p className="truncate text-body-sm text-tertiary">
          {[n ? `제스처 ${n}개` : null, draft.script ? '코드 포함' : null, draft.uiHash ? '화면 포함' : null, 'Mac'].filter(Boolean).join(' · ')}
        </p>
      </div>
      {n > 0 && (
        <ul className="flex flex-col gap-1.5 text-body-sm">
          {draft.bindings.map((b) => (
            <li key={b.gesture} className="flex gap-2">
              <span className="min-w-0 flex-1 text-sub">{GESTURES[b.gesture]?.label ?? b.gesture}</span>
              <span className="max-w-[60%] text-right font-medium wrap-anywhere">{b.label}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        {onPreview && (
          <Btn variant="secondary" onClick={onPreview} className="px-4">
            <IconPlayFilled className="size-3.5" aria-hidden />
            미리 보기
          </Btn>
        )}
        <Btn onClick={onOpen} className="min-w-0 flex-1">
          결과 확인하기
        </Btn>
      </div>
    </section>
  );
}

/**
 * Follows new content while the reader is at the bottom; leaves them alone once
 * they scroll up (until they come back down or send a message).
 */
function useStickToBottom(scrollRef: React.RefObject<HTMLDivElement | null>, contentRef: React.RefObject<HTMLDivElement | null>) {
  const stick = useRef(true);
  /** Our own smooth scrolls fire scroll events too; ignore them unless the user takes over. */
  const autoUntil = useRef(0);
  const [away, setAway] = useState(false);

  const toBottom = useCallback(
    (smooth: boolean) => {
      const el = scrollRef.current;
      if (!el) return;
      stick.current = true;
      setAway(false);
      autoUntil.current = performance.now() + 600;
      el.scrollTo({ top: el.scrollHeight, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
    },
    [scrollRef],
  );

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    el.scrollTop = el.scrollHeight;
    const onScroll = () => {
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (dist < 48) {
        stick.current = true;
        setAway(false);
      } else if (performance.now() > autoUntil.current) {
        stick.current = false;
        setAway(true);
      }
    };
    const userTookOver = () => (autoUntil.current = 0);
    const ro = new ResizeObserver(() => {
      if (!stick.current) return;
      autoUntil.current = performance.now() + 600;
      el.scrollTo({ top: el.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
    });
    ro.observe(content);
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', userTookOver, { passive: true });
    el.addEventListener('touchstart', userTookOver, { passive: true });
    el.addEventListener('keydown', userTookOver);
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', userTookOver);
      el.removeEventListener('touchstart', userTookOver);
      el.removeEventListener('keydown', userTookOver);
    };
  }, [scrollRef, contentRef]);

  return { away, toBottom };
}
