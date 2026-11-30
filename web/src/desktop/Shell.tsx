/**
 * PC layout (Figma "PC" frames, 1440×900): a 248px sidebar and a scrolling main
 * area. Routes with a PC design render their desktop screen; the rest reuse the
 * phone screen in a centered column. Sheets become modals (see ui/kit Sheet).
 */
import type { ReactNode, RefObject } from 'react';
import { cn } from '@/lib/utils';
import { useApp } from '../nav';
import { DesktopAiCustom } from './AiCustom';
import { DesktopCommunity } from './Community';
import { DesktopCreate } from './Create';
import { DesktopHome } from './Home';
import { DesktopMyTemplates } from './MyTemplates';
import { DesktopPresent } from './Present';
import { Sidebar } from './Sidebar';
import { DesktopTemplateDetail } from './TemplateDetail';

export function DesktopShell({
  inert,
  scrollRef,
  routeKey,
  fallback,
  children,
}: {
  inert: boolean;
  scrollRef: RefObject<HTMLElement | null>;
  routeKey: string;
  /** The phone screen for routes without a PC frame. */
  fallback: ReactNode;
  /** Overlays (sheets, dialogs, toasts, overlay root). */
  children: ReactNode;
}) {
  const { route } = useApp();
  const isChat = route.name === 'chat';

  let body: ReactNode;
  let wide = true;
  switch (route.name) {
    case 'home':
      body = <DesktopHome />;
      break;
    case 'custom':
      body = <DesktopCreate />;
      break;
    case 'chat':
      body = <DesktopAiCustom />;
      break;
    case 'community':
      body = <DesktopCommunity key={`${route.filter ?? ''}:${route.query ?? ''}`} initialFilter={route.filter} initialQuery={route.query} />;
      break;
    case 'templates':
      body = <DesktopMyTemplates notice={route.notice} />;
      break;
    case 'mode':
      body = <DesktopTemplateDetail target={{ kind: 'mode', id: route.id }} />;
      break;
    case 'post':
      body = <DesktopTemplateDetail target={{ kind: 'post', id: route.id }} />;
      break;
    case 'present':
      // Full-screen slide view (Figma "발표화면"), drawn over the shell below.
      body = null;
      break;
    default:
      wide = false;
      body = fallback;
  }

  return (
    <div inert={inert} className="relative flex h-dvh w-full overflow-hidden bg-black">
      {/* Figma "bg gradient": 420px brand glow across the whole frame, under the sidebar too. */}
      <div aria-hidden className="hero-glow pointer-events-none absolute inset-x-0 top-0 h-[420px]" />
      <Sidebar />
      <main
        ref={scrollRef}
        className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overscroll-contain', isChat ? 'overflow-y-hidden' : 'overflow-y-auto')}
      >
        <div key={routeKey} className={cn('relative flex flex-1 flex-col animate-in duration-200 ease-out fade-in', isChat && 'min-h-0')}>
          {wide ? body : <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col pt-9">{body}</div>}
        </div>
      </main>
      {route.name === 'present' && <DesktopPresent />}
      {children}
    </div>
  );
}
