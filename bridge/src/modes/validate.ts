import { randomUUID } from 'node:crypto';
import {
  ACTION_PERMISSION,
  GESTURES,
  PERMISSIONS,
  type Action,
  type Binding,
  type GestureId,
  type Mode,
  type Modifier,
  type ModeCategory,
  type PermissionId,
} from '../../../shared/protocol.ts';
import { KEY_CODES, MODIFIERS } from '../actions/keycodes.ts';

/** Also the file name on disk, so it must never contain a path separator or dot. */
export const MODE_ID = /^[A-Za-z0-9_-]{1,64}$/;

const CATEGORIES: ModeCategory[] = ['presentation', 'media', 'game', 'custom'];
const MEDIA = ['play_pause', 'next', 'previous', 'volume_up', 'volume_down', 'mute'];
const MOUSE = ['click', 'scroll_up', 'scroll_down'];

export const SCRIPT_MAX = 20_000;
const TAGS_MAX = 8;
const TAG_LEN = 20;

/** `actions.<name>(...)` in a script → the permission that call needs (see SCRIPT_API). */
export const SCRIPT_ACTION_PERMISSION: Record<string, PermissionId> = {
  key: 'keyboard',
  media: 'media',
  mouse: 'mouse',
  openApp: 'app',
  notify: 'notify',
  shell: 'shell',
};

class Invalid extends Error {}

function str(v: unknown, what: string, max: number, opts: { required?: boolean } = {}): string {
  if (v === undefined && !opts.required) return '';
  if (typeof v !== 'string') throw new Invalid(`${what}은(는) 문자열이어야 합니다.`);
  const s = v.trim();
  if (opts.required && !s) throw new Invalid(`${what}을(를) 입력하세요.`);
  if (s.length > max) throw new Invalid(`${what}이(가) 너무 깁니다 (최대 ${max}자).`);
  return s;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], what: string): T {
  if (typeof v !== 'string' || !allowed.includes(v as T)) throw new Invalid(`알 수 없는 ${what}: ${String(v)}`);
  return v as T;
}

/** Rebuilds the action from known fields only, so stray fields never reach an executor. */
function action(v: any, where: string): Action {
  if (!v || typeof v !== 'object') throw new Invalid(`${where}: 동작이 없습니다.`);
  switch (v.type) {
    case 'key': {
      const key = oneOf(v.key, Object.keys(KEY_CODES) as (keyof typeof KEY_CODES)[], '키');
      if (v.modifiers === undefined) return { type: 'key', key };
      if (!Array.isArray(v.modifiers)) throw new Invalid(`${where}: 보조키 목록이 잘못되었습니다.`);
      const modifiers = [...new Set(v.modifiers.map((m: unknown) => oneOf(m, MODIFIERS, '보조키')))].sort() as Modifier[];
      return modifiers.length ? { type: 'key', key, modifiers } : { type: 'key', key };
    }
    case 'media':
      return { type: 'media', command: oneOf(v.command, MEDIA, '미디어 명령') as any };
    case 'mouse':
      return { type: 'mouse', op: oneOf(v.op, MOUSE, '마우스 동작') as any };
    case 'open_app': {
      const app = str(v.app, `${where}: 앱 이름`, 200, { required: true });
      // `open -a` would read a leading dash as an option.
      if (app.startsWith('-') || /[\u0000-\u001f]/.test(app)) throw new Invalid(`${where}: 앱 이름이 올바르지 않습니다.`);
      return { type: 'open_app', app };
    }
    case 'notify': {
      const title = str(v.title, `${where}: 알림 제목`, 100, { required: true });
      const body = str(v.body, `${where}: 알림 내용`, 300);
      return body ? { type: 'notify', title, body } : { type: 'notify', title };
    }
    case 'shell':
      return { type: 'shell', command: str(v.command, `${where}: 명령`, 2000, { required: true }) };
    default:
      throw new Invalid(`${where}: 알 수 없는 동작 종류 ${String(v.type)}`);
  }
}

/** For actions from an untrusted source (a mode script): same rules as a binding's action. */
export function parseAction(v: unknown): { action: Action } | { error: string } {
  try {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Invalid('스크립트: 동작 형식이 올바르지 않습니다.');
    return { action: action(v, '스크립트') };
  } catch (e) {
    if (e instanceof Invalid) return { error: e.message };
    throw e;
  }
}

/**
 * Static scan of the `actions.*` calls a script makes, for early feedback at
 * save time. It can be fooled (`actions['sh' + 'ell']`), so the real gate is
 * the per-call permission check when the script runs.
 */
export function scriptPermissions(script: string): { name: string; permission?: PermissionId }[] {
  const found = new Map<string, PermissionId | undefined>();
  const re = /\bactions\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*(['"`])([^'"`]*)\2\s*\])\s*\(/g;
  for (const m of script.matchAll(re)) {
    const name = m[1] ?? m[3];
    found.set(name, Object.hasOwn(SCRIPT_ACTION_PERMISSION, name) ? SCRIPT_ACTION_PERMISSION[name] : undefined);
  }
  return [...found].map(([name, permission]) => ({ name, permission }));
}

function script(v: unknown, permissions: PermissionId[]): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new Invalid('스크립트는 문자열이어야 합니다.');
  if (!v.trim()) return '';
  if (v.length > SCRIPT_MAX) throw new Invalid(`스크립트가 너무 깁니다 (최대 ${SCRIPT_MAX.toLocaleString()}자).`);
  // The sandbox refuses it too; the vm can't contain what import() hands back.
  if (/\bimport\b/.test(v)) throw new Invalid('스크립트에서는 import를 사용할 수 없습니다 (주석이나 문자열 안의 단어도 안 됩니다).');
  for (const { name, permission } of scriptPermissions(v)) {
    if (!permission) throw new Invalid(`스크립트가 알 수 없는 동작 함수 actions.${name}()을(를) 사용합니다.`);
    if (!permissions.includes(permission)) {
      throw new Invalid(`스크립트의 actions.${name}()에는 '${PERMISSIONS[permission].label}' 권한이 필요하지만 모드 권한 목록에 없습니다.`);
    }
  }
  return v;
}

function tags(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new Invalid('태그 목록이 올바르지 않습니다.');
  const out = [...new Set(v.map((t) => str(t, '태그', TAG_LEN)).filter(Boolean))];
  if (out.length > TAGS_MAX) throw new Invalid(`태그는 최대 ${TAGS_MAX}개까지 달 수 있습니다.`);
  return out;
}

/**
 * Checks a mode coming from the client and returns a clean copy. User modes are
 * always saved with builtin: false; a missing id gets a fresh one.
 */
export function validateMode(input: unknown): { mode: Mode } | { error: string } {
  try {
    const v = input as any;
    if (!v || typeof v !== 'object') throw new Invalid('모드 형식이 올바르지 않습니다.');

    let id = typeof v.id === 'string' ? v.id.trim() : '';
    if (!id) id = `user-${randomUUID()}`;
    if (!MODE_ID.test(id)) throw new Invalid('모드 id는 영문, 숫자, -, _ 만 쓸 수 있습니다 (최대 64자).');

    if (!Array.isArray(v.permissions)) throw new Invalid('권한 목록이 없습니다.');
    const permissions = [
      ...new Set(v.permissions.map((p: unknown) => oneOf(p, Object.keys(PERMISSIONS) as PermissionId[], '권한'))),
    ] as PermissionId[];

    if (!Array.isArray(v.bindings)) throw new Invalid('제스처 연결 목록이 없습니다.');
    const seen = new Set<GestureId>();
    const bindings: Binding[] = v.bindings.map((b: any, i: number) => {
      if (!b || typeof b !== 'object') throw new Invalid(`${i + 1}번째 연결이 올바르지 않습니다.`);
      const gesture = oneOf(b.gesture, Object.keys(GESTURES) as GestureId[], '제스처');
      const where = GESTURES[gesture].label;
      if (seen.has(gesture)) throw new Invalid(`'${where}' 제스처가 두 번 연결되어 있습니다. 제스처마다 하나의 동작만 연결할 수 있습니다.`);
      seen.add(gesture);
      const a = action(b.action, where);
      const need = ACTION_PERMISSION[a.type];
      if (!permissions.includes(need)) {
        throw new Invalid(`'${where}' 동작에는 '${PERMISSIONS[need].label}' 권한이 필요하지만 모드 권한 목록에 없습니다.`);
      }
      return { gesture, action: a, label: str(b.label, `${where}: 이름`, 40) || where };
    });

    const code = script(v.script, permissions);
    // The bridge computes uiHash (and refuses to save one it has no build for); here only its shape is checked.
    let uiHash: string | undefined;
    if (v.uiHash !== undefined && v.uiHash !== null && v.uiHash !== '') {
      if (typeof v.uiHash !== 'string' || !/^[a-f0-9]{64}$/.test(v.uiHash)) throw new Invalid('화면(uiHash) 값이 올바르지 않습니다.');
      uiHash = v.uiHash;
    }
    const uiTitle = uiHash ? str(v.uiTitle, '화면 버튼 이름', 40) : '';
    if (bindings.length === 0 && !code && !uiHash) throw new Invalid('제스처 연결이나 스크립트가 하나 이상 있어야 합니다.');
    const tagList = tags(v.tags);

    const mode: Mode = {
      id,
      name: str(v.name, '모드 이름', 60, { required: true }),
      description: str(v.description, '설명', 300),
      category: v.category === undefined ? 'custom' : oneOf(v.category, CATEGORIES, '카테고리'),
      author: str(v.author, '만든 사람', 60) || '나',
      builtin: false,
      permissions,
      bindings,
    };
    if (code) mode.script = code;
    if (tagList.length) mode.tags = tagList;
    if (uiHash) {
      mode.uiHash = uiHash;
      mode.uiTitle = uiTitle || `${mode.name} 열기`.slice(0, 40);
    }
    return { mode };
  } catch (e) {
    if (e instanceof Invalid) return { error: e.message };
    throw e;
  }
}
