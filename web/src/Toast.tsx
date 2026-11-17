import { useEffect } from 'react';
import type { BridgeError } from './bridge';

/** Dismissible error toast; hides itself after a few seconds. */
export function Toast({ error, onDismiss }: { error: BridgeError | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(onDismiss, 6000);
    return () => clearTimeout(t);
  }, [error, onDismiss]);

  if (!error) return null;
  return (
    <div className="toast" role="alert">
      <span>{error.message}</span>
      <button className="icon-btn" onClick={onDismiss} aria-label="닫기">
        ✕
      </button>
    </div>
  );
}
