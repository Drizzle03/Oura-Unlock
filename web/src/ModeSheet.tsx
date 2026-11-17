import { useEffect, useId } from 'react';
import { GESTURES, PERMISSIONS, type Mode } from '../../shared/protocol.ts';
import type { Bridge } from './bridge';
import { CodeView } from './CodeView';
import { CATEGORY_LABEL, GRANT_STATUS_LABEL, RISK_LABEL, describeAction, grantStatus } from './modes';

/** A community mode previewed before it is saved to the bridge. */
export interface CommunityPreview {
  installed: boolean;
  onAdd: () => void;
}

/** Bottom sheet with a mode's bindings, permissions, and activation controls. */
export function ModeSheet({
  bridge,
  mode,
  onClose,
  onEditWithAi,
  community,
}: {
  bridge: Bridge;
  mode: Mode;
  onClose: () => void;
  onEditWithAi?: (mode: Mode) => void;
  community?: CommunityPreview;
}) {
  const { modeState, staleGrants, send, connected } = bridge;
  const titleId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  // Community previews render without a bridge; everything else needs mode state.
  if (!modeState && !community) return null;
  const active = modeState?.activeModeId === mode.id;
  const gs = modeState ? grantStatus(modeState, mode, staleGrants) : mode.permissions.length ? 'needed' : 'none_needed';
  const hasGrant = !!modeState?.grants.some((g) => g.modeId === mode.id);
  const notAdded = community && !community.installed;

  return (
    <div className="overlay" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grabber" aria-hidden />
        <div className="row sheet-head">
          <span className="sheet-tags">
            <span className="tag">{CATEGORY_LABEL[mode.category]}</span>
            {mode.script && <span className="tag code-tag">코드 포함</span>}
          </span>
          <button className="icon-btn" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </div>
        <h2 id={titleId}>{mode.name}</h2>
        <p className="sheet-desc">{mode.description}</p>
        <p className="muted">만든 사람 · {mode.author}</p>
        {mode.tags && mode.tags.length > 0 && (
          <p className="tpl-tags sheet-hashtags">
            {mode.tags.map((t) => (
              <span key={t}>#{t}</span>
            ))}
          </p>
        )}

        <h3 className="sheet-sub">제스처</h3>
        <ul className="bindings">
          {mode.bindings.map((b) => (
            <li key={b.gesture}>
              <div className="binding-text">
                <strong>
                  {GESTURES[b.gesture]?.label ?? b.gesture} → {b.label}
                </strong>
                <small className={b.action.type === 'shell' ? 'mono' : ''}>{describeAction(b.action)}</small>
              </div>
              <button
                className="chip small"
                disabled={!active || !connected || notAdded}
                onClick={() => send({ type: 'action.test', gesture: b.gesture })}
                title={active ? undefined : '이 모드를 적용하면 테스트할 수 있어요'}
              >
                테스트
              </button>
            </li>
          ))}
        </ul>

        {mode.script && (
          <>
            <h3 className="sheet-sub">코드</h3>
            <CodeView code={mode.script} note="제스처 연결로 표현할 수 없는 동작을 코드로 실행해요." />
          </>
        )}

        <div className="row sheet-sub">
          <h3>필요한 권한</h3>
          <span className={`status-badge ${gs}`}>{GRANT_STATUS_LABEL[gs]}</span>
        </div>
        {mode.permissions.length === 0 ? (
          <p className="muted">이 모드는 특별한 권한이 필요 없습니다.</p>
        ) : (
          <ul className="perms">
            {mode.permissions.map((p) => {
              const info = PERMISSIONS[p];
              return (
                <li key={p} className={info.risk === 'high' ? 'high' : ''}>
                  <div className="perm-text">
                    <strong>{info.label}</strong>
                    <small>{info.description}</small>
                  </div>
                  <span className={`risk ${info.risk}`}>위험도 {RISK_LABEL[info.risk]}</span>
                </li>
              );
            })}
          </ul>
        )}

        <div className="sheet-actions">
          {notAdded ? (
            <button className="primary" onClick={community.onAdd} disabled={!connected}>
              내 모드에 추가
            </button>
          ) : active ? (
            <button className="secondary" onClick={() => send({ type: 'mode.deactivate' })} disabled={!connected}>
              해제하기
            </button>
          ) : (
            <button className="primary" onClick={() => send({ type: 'mode.activate', id: mode.id })} disabled={!connected}>
              적용하기
            </button>
          )}
          {community?.installed && (
            <button className="secondary" onClick={community.onAdd} disabled={!connected}>
              다시 추가
            </button>
          )}
          {onEditWithAi && !notAdded && (
            <button className="secondary ai-edit" onClick={() => onEditWithAi(mode)}>
              ✦ AI로 수정
            </button>
          )}
          {hasGrant && (
            <button className="ghost-danger" onClick={() => send({ type: 'permission.revoke', modeId: mode.id })}>
              권한 철회
            </button>
          )}
        </div>
        {!connected && <p className="muted">맥 브리지에 연결되면 적용할 수 있어요.</p>}
        {community?.installed && !active && <p className="muted">내 모드에 추가됐어요 · ‘적용하기’로 바로 쓸 수 있어요.</p>}
        {active && <p className="muted">적용 중 · 제스처마다 ‘테스트’로 동작을 확인할 수 있어요.</p>}
      </div>
    </div>
  );
}
