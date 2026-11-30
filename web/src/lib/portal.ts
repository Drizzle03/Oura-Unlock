import { createContext, useContext } from 'react';

/**
 * Element inside the app column that dialogs, drawers and toasts portal into,
 * so overlays stay within the phone-width column on wide screens.
 */
export const PortalContainer = createContext<HTMLElement | null>(null);
export const usePortalContainer = () => useContext(PortalContainer) ?? undefined;
