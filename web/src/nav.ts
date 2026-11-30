import { createContext, useContext } from 'react';
import type { Mode } from '../../shared/protocol.ts';
import type { AiChatState } from './AiChat';
import type { Bridge } from './bridge';
import type { CommunityPost } from './community';
import type { Category } from './ui/assets';
import type { TabId } from './ui/kit';

/**
 * Screens of the app. Tab roots replace the stack; everything else is pushed.
 * The same routes can drive a desktop layout (sidebar = tabs, content = top of stack).
 */
export type Route =
  | { name: 'home' }
  | { name: 'custom' }
  | { name: 'chat' }
  | { name: 'community'; filter?: string; query?: string }
  | { name: 'profile' }
  | { name: 'templates'; notice?: string }
  | { name: 'mode'; id: string }
  | { name: 'post'; id: string }
  | { name: 'applied'; modeId: string }
  | { name: 'laptop' }
  | { name: 'present' }
  | { name: 'settings' }
  | { name: 'lab' };

export type RouteName = Route['name'];

export const ROOTS: Record<TabId, Route> = {
  home: { name: 'home' },
  custom: { name: 'custom' },
  community: { name: 'community' },
  profile: { name: 'profile' },
};

export const isRoot = (r: Route) => r.name === 'home' || r.name === 'custom' || r.name === 'community' || r.name === 'profile';

/** Screens that show the bottom tab bar (Figma: 01, 02, 05, 06, 08). */
export const WITH_TAB_BAR: RouteName[] = ['home', 'custom', 'community', 'profile', 'templates'];

/** Full-viewport views outside the phone column. */
export type Play = 'game' | 'slides' | 'rhythm';

export interface App {
  bridge: Bridge;
  chat: AiChatState;
  route: Route;
  tab: TabId;
  go: (r: Route) => void;
  back: () => void;
  selectTab: (t: TabId) => void;
  /** Starts a new AI conversation, optionally seeded with a category (Customize tile). */
  startChat: (category?: Category | 'custom') => void;
  /** Starts a new AI conversation whose first message is `text` (desktop composer). */
  startChatText: (text: string) => void;
  /** Opens the chat editing an existing mode. */
  editWithAi: (mode: Mode) => void;
  openMenu: () => void;
  openLog: () => void;
  openPlay: (p: Play) => void;
  openScreen: (mode: Mode) => void;
  openResult: (draft: Mode) => void;
  openImport: (post: CommunityPost) => void;
  openMore: (mode: Mode) => void;
  /** Saves (installs) a community post and activates it. */
  importPost: (post: CommunityPost) => Mode;
  unread: boolean;
  /** Action-log entries since the notifications were last opened (sidebar badge). */
  unreadCount: number;
  /** The desktop (sidebar) layout is showing. */
  desktop: boolean;
}

export const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const a = useContext(AppContext);
  if (!a) throw new Error('useApp outside AppContext');
  return a;
}
