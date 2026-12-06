import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Mode } from '../../shared/protocol.ts';
import { ActionLog } from './ActionLog';
import { useAiChat } from './AiChat';
import { useBridge, type BridgeError } from './bridge';
import { CATEGORY_NAME, savedModeId, type CommunityPost } from './community';
import { Toaster } from '@/components/ui/sonner';
import { cn } from '@/lib/utils';
import { PortalContainer } from '@/lib/portal';
import { DesktopContext, useDesktopQuery } from '@/lib/breakpoint';
import { DesktopShell } from './desktop/Shell';
import { AppContext, ROOTS, WITH_TAB_BAR, isRoot, type App as AppApi, type Play, type Route } from './nav';
import { PermissionDialog } from './PermissionDialog';
import { DemoSlides } from './play/DemoSlides';
import { PluginScreen } from './play/PluginScreen';
import { DodgeGame } from './play/DodgeGame';
import { RingGame } from './play/RingGame';
import { Applied } from './screens/Applied';
import { Community } from './screens/Community';
import { ChatScreen, Customize, tileText } from './screens/Customize';
import { Home } from './screens/Home';
import { Lab } from './screens/Lab';
import { MenuPanel } from './screens/Menu';
import { MoreSheet, MyTemplates } from './screens/MyTemplates';
import { LaptopConnect, PresentMode } from './screens/Present';
import { Profile } from './screens/Profile';
import { ResultSheet } from './screens/ResultSheet';
import { Settings } from './screens/Settings';
import { ImportSheet, TemplateDetail } from './screens/TemplateDetail';
import { Sheet, TabBar, type TabId } from './ui/kit';

/** Which tab a pushed screen belongs to when it is the root of the stack. */
function tabOf(stack: Route[]): TabId {
  const root = stack[0];
  if (root.name === 'custom' || root.name === 'chat') return 'custom';
  if (root.name === 'community') return 'community';
  if (root.name === 'profile') return 'profile';
  return 'home';
}

const routeKey = (r: Route, depth: number) => `${depth}:${r.name}:${'id' in r ? r.id : 'modeId' in r ? r.modeId : ''}`;

export function App() {
  const bridge = useBridge();
  const chat = useAiChat(bridge);
  const [stack, setStack] = useState<Route[]>([ROOTS.home]);
  // Slide direction of the screen transition: 1 push, -1 back, 0 tab switch.
  const [dir, setDir] = useState(0);
  const route = stack[stack.length - 1];
  const tab = tabOf(stack);
  const scrollRef = useRef<HTMLElement>(null);
  const scrollMemo = useRef<number[]>([]);
  const [portalEl, setPortalEl] = useState<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [seenAction, setSeenAction] = useState(0);
  const [play, setPlay] = useState<Play | null>(null);
  const [screen, setScreen] = useState<Mode | null>(null);
  const [result, setResult] = useState<{ draft: Mode; open: boolean } | null>(null);
  const [importing, setImporting] = useState<{ post: CommunityPost; open: boolean } | null>(null);
  const [more, setMore] = useState<{ mode: Mode; open: boolean } | null>(null);
  const keyboardOpen = useAppViewport(route.name === 'chat');
  const desktop = useDesktopQuery();
  const { actions, send } = bridge;
  const unread = actions.length > 0 && actions[0].t !== seenAction;
  const seenIndex = actions.findIndex((a) => a.t === seenAction);
  const unreadCount = seenIndex < 0 ? actions.length : seenIndex;

  const remember = useCallback(() => {
    scrollMemo.current[stack.length - 1] = scrollRef.current?.scrollTop ?? 0;
  }, [stack.length]);

  const go = useCallback(
    (r: Route) => {
      remember();
      setMenuOpen(false);
      if (isRoot(r)) {
        setDir(0);
        setStack([r]);
      } else {
        setDir(1);
        setStack((s) => [...s, r]);
      }
    },
    [remember],
  );
  const back = useCallback(() => {
    setDir(-1);
    setStack((s) => (s.length > 1 ? s.slice(0, -1) : [ROOTS.home]));
  }, []);
  const selectTab = useCallback((t: TabId) => go(ROOTS[t]), [go]);

  // Restore the scroll position when coming back; start at the top otherwise.
  const key = routeKey(route, stack.length - 1);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = dir < 0 ? (scrollMemo.current[stack.length - 1] ?? 0) : 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const startChat = useCallback(
    (category?: Parameters<AppApi['startChat']>[0]) => {
      if (category && category !== 'custom') {
        const label = category === 'presentation' ? CATEGORY_NAME.presentation : tileText(category);
        if (!chat.start(label, label)) toast('연결되면 AI와 대화할 수 있어요');
      } else chat.reset();
      remember();
      setMenuOpen(false);
      setDir(1);
      setStack([ROOTS.custom, { name: 'chat' }]);
    },
    [chat, remember],
  );

  const startChatText = useCallback(
    (text: string) => {
      if (!chat.start(text, null)) {
        toast('연결되면 AI와 대화할 수 있어요');
        return;
      }
      remember();
      setMenuOpen(false);
      setDir(1);
      setStack([ROOTS.custom, { name: 'chat' }]);
    },
    [chat, remember],
  );

  const editWithAi = useCallback(
    (mode: Mode) => {
      chat.editMode(mode);
      setMore((m) => (m ? { ...m, open: false } : m));
      setResult((r) => (r ? { ...r, open: false } : r));
      setMenuOpen(false);
      setDir(1);
      setStack([ROOTS.custom, { name: 'chat' }]);
    },
    [chat],
  );

  const openLog = useCallback(() => {
    if (actions.length) setSeenAction(actions[0].t);
    setLogOpen(true);
  }, [actions]);

  const openScreen = useCallback((mode: Mode) => {
    setMenuOpen(false);
    setResult((r) => (r ? { ...r, open: false } : r));
    setScreen(mode);
  }, []);

  const importPost = useCallback(
    (post: CommunityPost) => {
      const mode: Mode = { ...post.mode, id: savedModeId(post), builtin: false };
      send({ type: 'mode.save', mode });
      send({ type: 'mode.activate', id: mode.id });
      return mode;
    },
    [send],
  );

  const app: AppApi = useMemo(
    () => ({
      bridge,
      chat,
      route,
      tab,
      go,
      back,
      selectTab,
      startChat,
      startChatText,
      editWithAi,
      openMenu: () => setMenuOpen(true),
      openLog,
      openPlay: (p) => {
        setMenuOpen(false);
        setPlay(p);
      },
      openScreen,
      openResult: (draft) => setResult({ draft, open: true }),
      openImport: (post) => setImporting({ post, open: true }),
      openMore: (mode) => setMore({ mode, open: true }),
      importPost,
      unread,
      unreadCount,
      desktop,
    }),
    [bridge, chat, route, tab, go, back, selectTab, startChat, startChatText, editWithAi, openLog, openScreen, importPost, unread, unreadCount, desktop],
  );

  // Esc closes the menu.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const isChat = route.name === 'chat';
  let body: React.ReactNode;
  switch (route.name) {
    case 'home':
      body = <Home />;
      break;
    case 'custom':
      body = <Customize />;
      break;
    case 'chat':
      body = <ChatScreen keyboardOpen={keyboardOpen} />;
      break;
    case 'community':
      body = <Community initialFilter={route.filter} />;
      break;
    case 'profile':
      body = <Profile />;
      break;
    case 'templates':
      body = <MyTemplates notice={route.notice} />;
      break;
    case 'mode':
      body = <TemplateDetail target={{ kind: 'mode', id: route.id }} />;
      break;
    case 'post':
      body = <TemplateDetail target={{ kind: 'post', id: route.id }} />;
      break;
    case 'applied':
      body = <Applied modeId={route.modeId} />;
      break;
    case 'laptop':
      body = <LaptopConnect />;
      break;
    case 'present':
      body = <PresentMode />;
      break;
    case 'settings':
      body = <Settings />;
      break;
    case 'lab':
      body = <Lab />;
      break;
  }

  // Sheets, dialogs, toasts and the overlay root; shared by both layouts.
  const overlays = (
    <>
      {result && (
        <ResultSheet
          draft={result.draft}
          open={result.open}
          onOpenChange={(open) => setResult((r) => (r ? { ...r, open } : r))}
          connected={bridge.connected}
          onEdit={() => setResult((r) => (r ? { ...r, open: false } : r))}
          onApply={(mode) => {
            chat.apply(mode);
            setResult((r) => (r ? { ...r, open: false } : r));
            go({ name: 'applied', modeId: mode.id });
          }}
        />
      )}
      {importing && <ImportSheet post={importing.post} open={importing.open} onOpenChange={(open) => setImporting((s) => (s ? { ...s, open } : s))} />}
      {more && <MoreSheet mode={more.mode} open={more.open} onOpenChange={(open) => setMore((s) => (s ? { ...s, open } : s))} />}
      <Sheet open={logOpen} onOpenChange={setLogOpen} title="알림" description="링 제스처로 실행된 동작 기록이에요." className="gap-4" panel>
        <div className="flex flex-col gap-1 pt-1">
          <h2 className="text-title-md">알림</h2>
          <p className="text-body-sm text-tertiary">링 제스처로 실행된 동작 기록이에요.</p>
        </div>
        <ActionLog entries={actions} />
      </Sheet>

      {/* The plugin screen asks for permissions itself; a modal dialog behind it would block its clicks. */}
      {!screen && <PermissionDialog bridge={bridge} />}
      <ErrorToasts error={bridge.error} onDismiss={bridge.dismissError} />
      {/* Overlay root: `contain` makes fixed children (sheets, dialogs, toasts) position and clip inside the phone column (or the desktop shell). */}
      <div ref={setPortalEl} className="pointer-events-none absolute inset-0 z-50 [contain:layout_paint] [&>*]:pointer-events-auto">
        <Toaster />
      </div>
    </>
  );

  return (
    <DesktopContext.Provider value={desktop}>
      <AppContext.Provider value={app}>
        <PortalContainer.Provider value={portalEl}>
          {desktop ? (
            <DesktopShell inert={!!play || !!screen} scrollRef={scrollRef} routeKey={key} fallback={body}>
              {overlays}
            </DesktopShell>
          ) : (
            <div inert={!!play || !!screen} className="relative mx-auto h-[var(--app-h,100dvh)] w-full max-w-[430px] overflow-hidden bg-black">
              <MenuPanel open={menuOpen} onClose={() => setMenuOpen(false)} />
              <div
                className={cn(
                  'absolute inset-0 flex flex-col overflow-hidden bg-black transition-[transform,border-radius] duration-300 ease-out motion-reduce:transition-none',
                  menuOpen && 'translate-x-[calc(100%-72px)] rounded-[36px] shadow-[-12px_0_40px_rgb(0_0_0/0.6)]',
                )}
              >
                <div inert={menuOpen} className="relative flex min-h-0 flex-1 flex-col">
                  <main ref={scrollRef} className={cn('relative flex min-h-0 flex-1 flex-col overflow-x-hidden overscroll-contain', isChat ? 'overflow-y-hidden' : 'overflow-y-auto')}>
                    <div aria-hidden className="hero-glow pointer-events-none absolute inset-x-0 top-0 h-[340px]" />
                    <div
                      key={key}
                      className={cn(
                        'relative flex flex-1 flex-col animate-in duration-250 ease-out fade-in',
                        isChat && 'min-h-0',
                        dir > 0 && 'slide-in-from-right-6',
                        dir < 0 && 'slide-in-from-left-6',
                      )}
                    >
                      {body}
                    </div>
                  </main>
                  {WITH_TAB_BAR.includes(route.name) && <TabBar active={tab} onSelect={selectTab} />}
                </div>
                {menuOpen && <button aria-label="메뉴 닫기" onClick={() => setMenuOpen(false)} className="absolute inset-0 z-30 cursor-default bg-black/40 animate-in fade-in duration-300" />}
              </div>

              {overlays}
            </div>
          )}
          {play === 'game' && <RingGame bridge={bridge} onClose={() => setPlay(null)} />}
          {play === 'dodge' && (
            <DodgeGame
              bridge={bridge}
              onClose={() => setPlay(null)}
              onHome={() => {
                setPlay(null);
                selectTab('home');
              }}
            />
          )}
          {play === 'slides' && <DemoSlides bridge={bridge} onClose={() => setPlay(null)} openGame={() => setPlay('game')} />}
          {screen && !play && <PluginScreen key={screen.id} bridge={bridge} mode={screen} onClose={() => setScreen(null)} />}
        </PortalContainer.Provider>
      </AppContext.Provider>
    </DesktopContext.Provider>
  );
}

/**
 * Keeps the app inside the visible area when the on-screen keyboard opens (iOS
 * doesn't shrink dvh for it). Returns whether the keyboard looks open in the chat.
 */
function useAppViewport(chatOpen: boolean) {
  const [kb, setKb] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!vv) return;
    const update = () => {
      root.style.setProperty('--app-h', `${vv.height}px`);
      setKb(window.innerHeight - vv.height > 120);
    };
    update();
    vv.addEventListener('resize', update);
    return () => {
      vv.removeEventListener('resize', update);
      root.style.removeProperty('--app-h');
    };
  }, []);
  return chatOpen && kb;
}

/** Bridge errors as Sonner toasts; clears the bridge error when a toast goes away. */
function ErrorToasts({ error, onDismiss }: { error: BridgeError | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!error) return;
    toast.error(error.message, {
      id: `bridge-error-${error.id}`,
      duration: 6000,
      onDismiss,
      onAutoClose: onDismiss,
    });
  }, [error, onDismiss]);
  return null;
}
