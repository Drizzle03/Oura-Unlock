/** Line icons for the ring gestures (tilt / flick / shake), drawn in currentColor. */
import type { GestureId } from '../../../shared/protocol.ts';
import { cn } from '@/lib/utils';

type Kind = GestureId | 'tilt';

/** Ring seen at an angle: two ellipses form the band. */
function Ring({ rot = 0 }: { rot?: number }) {
  return (
    <g transform={`rotate(${rot} 24 26)`}>
      <ellipse cx="24" cy="26" rx="10.5" ry="10.5" strokeWidth="3.2" />
      <ellipse cx="24" cy="26" rx="6" ry="6" strokeWidth="1.4" opacity="0.45" />
      <circle cx="24" cy="15.6" r="1.6" fill="currentColor" stroke="none" />
    </g>
  );
}

export function GestureIcon({ kind, className }: { kind: Kind; className?: string }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" className={cn('size-10', className)} aria-hidden>
      {kind === 'tilt' && (
        <>
          <Ring rot={-18} />
          <path d="M8 13c4-5 9-7.5 16-7.5S36 8 40 13" strokeWidth="2" />
          <path d="M7.5 8.5 8 13l4.4-.6M40.5 8.5 40 13l-4.4-.6" strokeWidth="2" />
        </>
      )}
      {kind === 'tilt_left' && (
        <>
          <Ring rot={-22} />
          <path d="M38 10c-4-3.4-8.6-4.6-14-4.6S13 7.5 9.5 11.5" strokeWidth="2" />
          <path d="M9 6.8l.5 4.7 4.6-.7" strokeWidth="2" />
        </>
      )}
      {kind === 'tilt_right' && (
        <>
          <Ring rot={22} />
          <path d="M10 10c4-3.4 8.6-4.6 14-4.6S35 7.5 38.5 11.5" strokeWidth="2" />
          <path d="M39 6.8l-.5 4.7-4.6-.7" strokeWidth="2" />
        </>
      )}
      {kind === 'flick' && (
        <>
          <Ring />
          <path d="M24 9V3.5M33.5 12.5l3.6-3.8M14.5 12.5l-3.6-3.8M38 21h4.8M10 21H5.2" strokeWidth="2.2" />
        </>
      )}
      {(kind === 'swipe_left' || kind === 'swipe_right') && (
        <g transform={kind === 'swipe_right' ? 'matrix(-1 0 0 1 48 0)' : undefined}>
          <Ring />
          <path d="M40 9H12M17 4l-5 5 5 5" strokeWidth="2.2" />
          <path d="M42 26h-4M44 32h-5" strokeWidth="1.6" opacity="0.5" />
        </g>
      )}
      {kind === 'shake' && (
        <>
          <Ring />
          <path d="M7 19l-3 4 3 4-3 4M41 19l3 4-3 4 3 4" strokeWidth="2.2" />
        </>
      )}
    </svg>
  );
}
