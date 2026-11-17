import { PERMISSIONS } from '../../shared/protocol.ts';
import type { Bridge } from './bridge';

/** 내 정보 tab: dry-run switch, macOS permission status, granted mode permissions. */
export function Settings({ bridge }: { bridge: Bridge }) {
  const { modeState, send, connected } = bridge;

  if (!modeState) {
    return (
      <section>
        <h2>내 정보</h2>
        <p className="muted">{connected ? '설정을 불러오는 중…' : '맥 브리지에 연결되면 설정을 볼 수 있어요.'}</p>
      </section>
    );
  }

  const ax = modeState.system.accessibility;
  const axLabel = ax === null ? '확인 전' : ax ? '허용됨' : '필요함';
  const axClass = ax === null ? 'unknown' : ax ? 'granted' : 'needed';

  return (
    <>
      <h2>내 정보</h2>

      <section className="card">
        <div className="row">
          <label className="switch-label" htmlFor="dry-run">
            <strong>테스트 모드 (실제 입력 안 보냄)</strong>
            <small>켜두면 동작이 로그에만 남고 맥에는 아무 입력도 가지 않아요.</small>
          </label>
          <button
            id="dry-run"
            role="switch"
            aria-checked={modeState.dryRun}
            className={`switch ${modeState.dryRun ? 'on' : ''}`}
            onClick={() => send({ type: 'settings.dryRun', value: !modeState.dryRun })}
          >
            <span />
          </button>
        </div>
      </section>

      <section className="card">
        <h3>시스템 상태</h3>
        <div className="row">
          <span>손쉬운 사용 권한</span>
          <span className={`status-badge ${axClass}`}>{axLabel}</span>
        </div>
        <p className="muted">시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용 → 터미널(또는 실행 중인 앱) 허용</p>
        <button className="secondary small-btn" onClick={() => send({ type: 'system.check' })} disabled={!connected}>
          다시 확인
        </button>
      </section>

      <section className="card">
        <h3>승인한 권한</h3>
        {modeState.grants.length === 0 ? (
          <p className="muted">아직 승인한 모드가 없어요.</p>
        ) : (
          <ul className="grant-list">
            {modeState.grants.map((g) => {
              const mode = modeState.modes.find((m) => m.id === g.modeId);
              return (
                <li key={g.modeId}>
                  <div className="perm-text">
                    <strong>{mode?.name ?? g.modeId}</strong>
                    <small>
                      {g.permissions.map((p) => PERMISSIONS[p]?.label ?? p).join(', ')} ·{' '}
                      {new Date(g.grantedAt).toLocaleDateString('ko-KR')}
                    </small>
                  </div>
                  <button className="ghost-danger small" onClick={() => send({ type: 'permission.revoke', modeId: g.modeId })}>
                    철회
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
