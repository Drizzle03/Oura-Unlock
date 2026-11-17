import { GESTURES, type ActionLogEntry } from '../../shared/protocol.ts';
import { RESULT_LABEL, formatTime } from './modes';

/** Every action attempt the bridge reported, newest first. */
export function ActionLog({ entries }: { entries: ActionLogEntry[] }) {
  return (
    <section className="card">
      <h3>실행 로그</h3>
      {entries.length === 0 ? (
        <p className="muted">아직 없음</p>
      ) : (
        <ul className="action-log">
          {entries.map((e, i) => (
            <li key={`${e.t}-${i}`}>
              <div className="action-line">
                <span className="action-text">
                  {e.gesture === 'script' ? '스크립트' : (GESTURES[e.gesture]?.label ?? e.gesture)} → {e.label}
                </span>
                <span className={`result ${e.result}`}>{RESULT_LABEL[e.result] ?? e.result}</span>
              </div>
              <small className="action-msg">
                <time>{formatTime(e.t)}</time>
                {e.message && ` · ${e.message}`}
              </small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
