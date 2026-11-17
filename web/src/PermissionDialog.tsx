import { useEffect, useId, useRef } from 'react';
import { PERMISSIONS } from '../../shared/protocol.ts';
import type { Bridge } from './bridge';
import { RISK_LABEL } from './modes';

/** Shown when the bridge refuses activation for missing permissions. */
export function PermissionDialog({ bridge }: { bridge: Bridge }) {
  const { permissionRequest: req, dismissPermissionRequest, modeState, send } = bridge;
  const titleId = useId();
  const descId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!req) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        dismissPermissionRequest();
      }
    };
    // Capture so Escape closes this dialog before a sheet underneath sees it.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [req, dismissPermissionRequest]);

  if (!req) return null;
  const mode = modeState?.modes.find((m) => m.id === req.modeId);
  const regrant = modeState?.grants.some((g) => g.modeId === req.modeId);
  const hasShell = req.missing.includes('shell');

  const approve = () => {
    send({ type: 'permission.grant', modeId: req.modeId });
    send({ type: 'mode.activate', id: req.modeId });
    dismissPermissionRequest();
  };

  return (
    <div className="overlay center" onClick={dismissPermissionRequest}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId}>권한 허용이 필요해요</h2>
        <p id={descId} className="dialog-desc">
          <strong>{mode?.name ?? req.modeId}</strong> 모드가 맥에서 아래 동작을 하려고 합니다.
          {regrant && ' 모드 내용이 바뀌어 다시 승인이 필요합니다.'}
        </p>
        <ul className="perms">
          {req.missing.map((p) => {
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
        {hasShell && (
          <p className="warning" role="alert">
            ⚠ 이 모드는 터미널 명령을 실행합니다. 만든 사람을 신뢰할 때만 허용하세요.
          </p>
        )}
        <div className="dialog-actions">
          <button ref={cancelRef} className="secondary" onClick={dismissPermissionRequest}>
            취소
          </button>
          <button className={hasShell ? 'danger' : 'primary'} onClick={approve}>
            허용하고 적용
          </button>
        </div>
      </div>
    </div>
  );
}
