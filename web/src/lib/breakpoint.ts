import { createContext, useContext, useSyncExternalStore } from 'react';

/**
 * Desktop breakpoint (Figma "PC" frames, 1440×900). At or above it the app
 * renders the sidebar layout; below it the phone column (centered past 430px).
 */
export const DESKTOP_QUERY = '(min-width: 1024px)';

const subscribe = (onChange: () => void) => {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
};

/** Live media-query value; App reads it once and provides it below. */
export function useDesktopQuery() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP_QUERY).matches);
}

export const DesktopContext = createContext(false);
/** Whether the desktop layout is showing (stateless kit pieces adapt to it). */
export const useIsDesktop = () => useContext(DesktopContext);
