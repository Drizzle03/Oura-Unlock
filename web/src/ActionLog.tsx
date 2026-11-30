import { GESTURES, type ActionLogEntry } from '../../shared/protocol.ts';
import { Badge } from '@/components/ui/badge';
import { RESULT_LABEL, RESULT_VARIANT, formatTime } from './modes';
import { ListGroup } from './ui/kit';

/** Every action attempt the bridge reported, newest first. */
export function ActionLog({ entries }: { entries: ActionLogEntry[] }) {
  if (entries.length === 0) return <p className="text-body-sm text-tertiary">아직 없음</p>;
  return (
    <ListGroup as="ul">
      {entries.map((e, i) => (
        <li key={`${e.t}-${i}`} className="flex flex-col gap-1 py-3">
          <div className="flex items-center gap-2 text-body-md">
            <span className="min-w-0 flex-1 wrap-anywhere">
              {e.gesture === 'script' ? '스크립트' : (GESTURES[e.gesture]?.label ?? e.gesture)} → {e.label}
            </span>
            <Badge variant={RESULT_VARIANT[e.result] ?? 'secondary'}>{RESULT_LABEL[e.result] ?? e.result}</Badge>
          </div>
          <small className="text-body-sm text-tertiary wrap-anywhere">
            <time className="tabular-nums">{formatTime(e.t)}</time>
            {e.message && ` · ${e.message}`}
          </small>
        </li>
      ))}
    </ListGroup>
  );
}
