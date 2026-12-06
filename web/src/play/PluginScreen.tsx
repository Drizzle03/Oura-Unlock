/**
 * Full-viewport host for a mode's own screen (an AI-built game, player...).
 * The screen runs in a sandboxed iframe served by the bridge with a strict CSP
 * and talks to the app only through PLUGIN_UI_API (shared/protocol.ts): the app
 * relays ring samples, gestures, the mode's actions and health ingredients; the screen can only say
 * "ready" or "close".
 *
 * Unlike the ring game this does NOT suspend mode actions: the screen is driven
 * by what the mode does.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconArrowRotateClockwise, IconExclamationTriangle, IconLoadingCircle } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { PERMISSIONS, type Mode } from '../../../shared/protocol.ts';
import { pluginScreenUrl, type Bridge } from '../bridge';
import { cn } from '@/lib/utils';
import { CloseButton, FullscreenButton, IconButton, useBodyLock, useFullscreen } from './common';
import { TiltReader } from './tilt';

const CHROME_HIDE_MS = 2600;
const READY_FALLBACK_MS = 6000;

type PluginToApp = { type: 'oura.ready' } | { type: 'oura.close' };

/** Only these shapes are accepted from the screen; anything else is dropped. */
function parse(data: unknown): PluginToApp | null {
  if (!data || typeof data !== 'object') return null;
  const t = (data as { type?: unknown }).type;
  return t === 'oura.ready' || t === 'oura.close' ? { type: t } : null;
}

export function PluginScreen({ bridge, mode: given, onClose }: { bridge: Bridge; mode: Mode; onClose: () => void }) {
  const { connected, modeState, send, onSamples, onGesture, onAction, onHealth, health, healthRef, permissionRequest, dismissPermissionRequest } = bridge;
  // Prefer the saved copy (it may have been edited / re-hashed); a draft is shown as given.
  const saved = modeState?.modes.find((m) => m.id === given.id);
  const mode = saved ?? given;
  const dryRun = modeState?.dryRun ?? true;
  const active = modeState?.activeModeId === mode.id;

  const rootRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const fs = useFullscreen(rootRef);
  useBodyLock();

  const src = pluginScreenUrl(mode.id, mode.uiHash);
  // Bumped to force a fresh load (retry, or the screen navigated itself away).
  const [loadKey, setLoadKey] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  /** Set once our own document has loaded; a later load means the frame navigated. */
  const expectingLoad = useRef(true);
  const live = useRef(false);

  const post = useCallback((msg: unknown) => {
    const w = frameRef.current?.contentWindow;
    // The sandboxed frame has an opaque origin, so '*' is the only target that
    // reaches it; `live` stops relaying if it ever navigates off our document.
    if (w && live.current) w.postMessage(msg, '*');
  }, []);

  const sendInit = useCallback(() => {
    post({ type: 'oura.init', mode: { id: mode.id, name: mode.name }, dryRun });
    post({ type: 'oura.healthSnapshot', snapshot: healthRef.current });
  }, [post, mode.id, mode.name, dryRun, healthRef]);

  const onLoad = () => {
    if (!expectingLoad.current) {
      // The screen navigated or reloaded itself: stop relaying and load our URL again.
      live.current = false;
      setLoaded(false);
      setReady(false);
      expectingLoad.current = true;
      setLoadKey((k) => k + 1);
      return;
    }
    expectingLoad.current = false;
    live.current = true;
    setLoaded(true);
    sendInit();
    frameRef.current?.focus();
  };

  const reload = () => {
    live.current = false;
    expectingLoad.current = true;
    setLoaded(false);
    setReady(false);
    setSlow(false);
    setLoadKey((k) => k + 1);
  };

  // A new ui build (uiHash) reloads the screen.
  const hash = mode.uiHash;
  const firstHash = useRef(hash);
  useEffect(() => {
    if (hash !== firstHash.current) {
      firstHash.current = hash;
      reload();
    }
  }, [hash]);

  // Re-send init whenever what it carries changes, and after a bridge reconnect.
  useEffect(() => {
    if (loaded) sendInit();
  }, [loaded, sendInit, connected, modeState]);

  // A new snapshot from the bridge (reconnect, source switch, device info) replaces the screen's copy.
  useEffect(() => {
    if (loaded) post({ type: 'oura.healthSnapshot', snapshot: healthRef.current });
  }, [loaded, post, healthRef, health.source, health.device]);

  // Loading state: hide on oura.ready; don't spin forever if the screen never says it.
  useEffect(() => {
    if (ready) return;
    const t = window.setTimeout(() => setSlow(true), READY_FALLBACK_MS);
    return () => clearTimeout(t);
  }, [ready, loadKey]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      if (e.origin !== 'null') return; // sandboxed without allow-same-origin ⇒ opaque origin
      const msg = parse(e.data);
      if (!msg) return;
      if (msg.type === 'oura.ready') setReady(true);
      else onClose();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onClose]);

  // Relay ring data.
  useEffect(() => onSamples((samples) => post({ type: 'oura.samples', samples })), [onSamples, post]);
  // Calibrated tilt (the Sensor Lab calibration, same as the built-in games), so a screen can steer smoothly.
  const tiltRef = useRef<TiltReader | null>(null);
  if (!tiltRef.current) tiltRef.current = new TiltReader(bridge.samples, bridge.gestureConfigRef);
  useEffect(
    () =>
      onSamples(() => {
        const tilt = tiltRef.current!;
        tilt.update();
        post({ type: 'oura.tilt', roll: Math.round(tilt.angle * 10) / 10, steer: Math.round(tilt.steer * 1000) / 1000, live: tilt.live });
      }),
    [onSamples, post],
  );
  useEffect(() => onGesture((g) => post({ type: 'oura.gesture', gesture: g.gesture, t: g.t })), [onGesture, post]);
  useEffect(
    () =>
      onAction((a) => {
        if (a.modeId === mode.id) post({ type: 'oura.action', action: a.action, label: a.label, result: a.result, t: a.t });
      }),
    [onAction, post, mode.id],
  );

  useEffect(() => onHealth((event) => post({ type: 'oura.health', event })), [onHealth, post]);

  // Esc closes when the app (not the frame) has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !fs.on && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, fs.on]);

  // Auto-hiding chrome. Pointer moves over the frame don't reach us, so a thin
  // strip at the top brings it back.
  const [chrome, setChrome] = useState(true);
  const hideTimer = useRef<number | undefined>(undefined);
  const poke = useCallback(() => {
    setChrome(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setChrome(false), CHROME_HIDE_MS);
  }, []);
  useEffect(() => {
    poke();
    return () => clearTimeout(hideTimer.current);
  }, [poke]);

  const needsApproval = permissionRequest?.modeId === mode.id ? permissionRequest : null;
  const pinned = !ready || !active || !!needsApproval; // keep chrome up while there's something to act on
  const showChrome = chrome || pinned;

  const activate = () => {
    if (!connected) return;
    if (!saved) send({ type: 'mode.save', mode: { ...mode, builtin: false } });
    send({ type: 'mode.activate', id: mode.id });
  };
  const approve = () => {
    send({ type: 'permission.grant', modeId: mode.id });
    send({ type: 'mode.activate', id: mode.id });
    dismissPermissionRequest();
  };

  return (
    <div
      ref={rootRef}
      // pointer-events-auto: a closing drawer may still hold pointer-events:none on <body>.
      className="pointer-events-auto fixed inset-0 z-[80] overflow-hidden bg-black text-white animate-in fade-in duration-200"
      role="dialog"
      aria-label={mode.uiTitle ?? mode.name}
      onPointerMove={poke}
      onPointerDown={poke}
    >
      <iframe
        key={loadKey}
        ref={frameRef}
        src={src}
        title={mode.uiTitle ?? `${mode.name} 화면`}
        sandbox="allow-scripts"
        allow="fullscreen; autoplay"
        referrerPolicy="no-referrer"
        onLoad={onLoad}
        className={cn('absolute inset-0 size-full border-0 bg-black transition-opacity duration-300', ready || slow ? 'opacity-100' : 'opacity-0')}
      />

      {!ready && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          {slow ? (
            <div className="pointer-events-auto flex flex-col items-center gap-3 rounded-[20px] bg-black/60 px-5 py-4 text-center backdrop-blur-md animate-in fade-in duration-200">
              <p className="text-sm text-white/75">화면이 응답하지 않아요</p>
              <button onClick={reload} className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs text-white hover:bg-white/15">
                <IconArrowRotateClockwise className="size-3.5" aria-hidden />
                다시 불러오기
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 text-white/60 animate-in fade-in duration-300">
              <IconLoadingCircle className="size-6 animate-spin text-teal" aria-hidden />
              <span className="text-sm">{mode.uiTitle ?? mode.name} 불러오는 중…</span>
            </div>
          )}
        </div>
      )}

      {/* Hot strip that brings the chrome back while it's hidden. */}
      {!showChrome && <div className="absolute inset-x-0 top-0 h-6" onPointerEnter={poke} onClick={poke} aria-hidden />}

      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 top-0 flex flex-col gap-2 bg-[linear-gradient(to_bottom,rgb(0_0_0/0.55),rgb(0_0_0/0))] px-4 pt-[max(16px,env(safe-area-inset-top))] pb-8 transition-[opacity,transform] duration-250 ease-out sm:px-6 sm:pt-5',
          showChrome ? 'opacity-100' : '-translate-y-2 opacity-0',
        )}
      >
        <div className={cn('flex items-center justify-between gap-2', showChrome && '[&>*]:pointer-events-auto')}>
          <div className="flex min-w-0 items-center gap-2">
            <CloseButton onClose={onClose} />
            <span className="inline-flex h-8 min-w-0 items-center gap-2 rounded-full bg-white/[0.06] px-3 text-xs font-medium text-white/80 backdrop-blur-md">
              <span
                className={cn('size-1.5 shrink-0 rounded-full', connected && active ? 'bg-teal shadow-[0_0_8px_var(--teal)]' : 'bg-white/30')}
                aria-hidden
              />
              <span className="truncate">
                {mode.name}
                {dryRun && ' · 테스트 모드'}
                {!connected && ' · 연결 해제됨'}
              </span>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <IconButton label="다시 불러오기" onClick={reload}>
              <IconArrowRotateClockwise className="size-[17px]" />
            </IconButton>
            <FullscreenButton fs={fs} />
          </div>
        </div>

        {connected && !active && (
          <div
            role="status"
            className={cn(
              'flex w-full max-w-[460px] flex-col gap-2.5 self-center rounded-[14px] border border-white/10 bg-[#0e0e0e]/90 px-3.5 py-3 text-sm backdrop-blur-xl animate-in fade-in slide-in-from-top-1 duration-250',
              showChrome && 'pointer-events-auto',
            )}
          >
            {needsApproval ? (
              <>
                <p className="flex items-start gap-2 leading-[1.45]">
                  {needsApproval.missing.includes('shell') && <IconExclamationTriangle className="mt-0.5 size-4 shrink-0 text-destructive-foreground" aria-hidden />}
                  <span>
                    권한 허용이 필요해요:{' '}
                    <span className="text-teal">{needsApproval.missing.map((p) => PERMISSIONS[p]?.label ?? p).join(' · ')}</span>
                  </span>
                </p>
                <div className="flex gap-2">
                  <button onClick={dismissPermissionRequest} className="flex-1 rounded-full bg-white/10 px-3 py-2 text-[13px] whitespace-nowrap hover:bg-white/15">
                    취소
                  </button>
                  <button
                    onClick={approve}
                    className={cn(
                      'flex-1 rounded-full px-3 py-2 text-[13px] font-medium whitespace-nowrap text-white',
                      needsApproval.missing.includes('shell') ? 'bg-destructive hover:bg-destructive/85' : 'bg-primary hover:bg-primary/85',
                    )}
                  >
                    허용하고 적용
                  </button>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-3">
                <p className="min-w-0 flex-1 leading-[1.4] break-keep text-white/85">이 모드를 적용해야 링 입력이 화면에 전달돼요</p>
                <button
                  onClick={activate}
                  className="shrink-0 rounded-full bg-primary px-3.5 py-2 text-[13px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-primary/85 active:scale-[0.97]"
                >
                  적용하기
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {!showChrome && (
        <span aria-hidden className="pointer-events-none absolute top-2 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-white/25 animate-in fade-in duration-300" />
      )}
    </div>
  );
}
