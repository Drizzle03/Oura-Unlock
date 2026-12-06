import type { Action, ActionResult, Grant, Mode, ModeCategory, ModeState, Risk } from '../../shared/protocol.ts';

export const CATEGORY_LABEL: Record<ModeCategory, string> = {
  presentation: '발표',
  media: '미디어',
  game: '게임',
  custom: '커스텀',
};

export const RISK_LABEL: Record<Risk, string> = {
  low: '낮음',
  medium: '보통',
  high: '높음',
};

export const RESULT_LABEL: Record<ActionResult, string> = {
  executed: '실행됨',
  dry_run: '테스트 모드',
  blocked: '차단됨',
  error: '오류',
};

const KEY_LABEL: Record<string, string> = {
  left: '←',
  right: '→',
  up: '↑',
  down: '↓',
  space: '스페이스',
  return: '리턴',
  escape: 'esc',
  tab: '탭',
  page_up: 'Page Up',
  page_down: 'Page Down',
  home: 'Home',
  end: 'End',
};

const MOD_LABEL: Record<string, string> = { command: '⌘', shift: '⇧', option: '⌥', control: '⌃' };

const MEDIA_LABEL: Record<string, string> = {
  play_pause: '재생/일시정지',
  next: '다음 곡',
  previous: '이전 곡',
  volume_up: '볼륨 올리기',
  volume_down: '볼륨 내리기',
  mute: '음소거',
};

const MOUSE_LABEL: Record<string, string> = { click: '클릭', scroll_up: '위로 스크롤', scroll_down: '아래로 스크롤' };

/** Short technical summary of what an action does, e.g. "키 ⌘→". */
export function describeAction(a: Action): string {
  switch (a.type) {
    case 'key':
      return `키 ${(a.modifiers ?? []).map((m) => MOD_LABEL[m] ?? m).join('')}${KEY_LABEL[a.key] ?? a.key.toUpperCase()}`;
    case 'media':
      return `미디어 · ${MEDIA_LABEL[a.command] ?? a.command}`;
    case 'mouse':
      return `마우스 · ${MOUSE_LABEL[a.op] ?? a.op}`;
    case 'open_app':
      return `앱 열기 · ${a.app}`;
    case 'notify':
      return `알림 · ${a.title}`;
    case 'shell':
      return `명령 · ${a.command}`;
  }
}

export type GrantStatus = 'none_needed' | 'granted' | 'needed' | 'stale';

export function grantFor(state: ModeState, modeId: string): Grant | undefined {
  return state.grants.find((g) => g.modeId === modeId);
}

/**
 * Approval as far as the client can tell. Hash validity is checked by the
 * bridge; a grant it refused is reported through `staleGrants`.
 */
export function grantStatus(state: ModeState, mode: Mode, staleGrants: Record<string, number>): GrantStatus {
  if (mode.permissions.length === 0) return 'none_needed';
  const grant = grantFor(state, mode.id);
  if (!grant) return 'needed';
  if (staleGrants[mode.id] === grant.grantedAt) return 'stale';
  return mode.permissions.every((p) => grant.permissions.includes(p)) ? 'granted' : 'needed';
}

export const GRANT_STATUS_LABEL: Record<GrantStatus, string> = {
  none_needed: '권한 필요 없음',
  granted: '허용됨',
  needed: '처음 한 번 허용',
  stale: '바뀌어서 다시 허용 필요',
};

export function formatTime(t: number): string {
  return new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
}

/** Badge colors for risk levels, grant states, and action results. */
export const RISK_VARIANT = { low: 'success', medium: 'warning', high: 'destructive' } as const satisfies Record<Risk, string>;

export const GRANT_STATUS_VARIANT = {
  none_needed: 'success',
  granted: 'success',
  needed: 'warning',
  stale: 'warning',
} as const satisfies Record<GrantStatus, string>;

export const RESULT_VARIANT = {
  executed: 'success',
  dry_run: 'warning',
  blocked: 'destructive',
  error: 'destructive',
} as const satisfies Record<ActionResult, string>;
