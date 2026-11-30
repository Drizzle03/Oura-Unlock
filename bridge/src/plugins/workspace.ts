import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { Mode } from '../../../shared/protocol.ts';
import { DATA_DIR } from '../storage.ts';
import { MODE_ID } from '../modes/validate.ts';

/**
 * Layout:
 *   data/plugins/<id>/              the AI agent's workspace (its cwd; the only place it can write)
 *     mode.json, script.js, ui/…, PLUGIN_GUIDE.md, reply.json
 *   data/plugin-builds/<id>/<hash>/ immutable copies of ui/ taken by the bridge (what is served)
 *   data/plugin-builds/<id>/previews/<n>.png
 * Builds live outside the workspace so a later agent turn can't change a screen
 * the user already approved; the served files always match the mode's uiHash.
 */
export const PLUGINS_DIR = DATA_DIR + 'plugins/';
export const BUILDS_DIR = DATA_DIR + 'plugin-builds/';

export const UI_MAX_BYTES = 300_000;
const UI_MAX_FILES = 60;
const MAX_BUILDS = 8;
const MAX_PREVIEWS = 10;
export const HASH_RE = /^[a-f0-9]{64}$/;
/** One path segment of a ui/ file. No dots-only names, no separators. */
export const SEGMENT_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,80}$/;

export const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
};
const TEXT_EXT = new Set(['html', 'htm', 'js', 'mjs', 'css', 'json', 'txt', 'svg']);

export const ext = (p: string) => (p.includes('.') ? p.slice(p.lastIndexOf('.') + 1).toLowerCase() : '');

function assertId(id: string): void {
  if (!MODE_ID.test(id)) throw new Error(`bad mode id ${id}`);
}

export function workspaceDir(id: string): string {
  assertId(id);
  return `${PLUGINS_DIR}${id}/`;
}

export function buildDir(id: string, hash: string): string {
  assertId(id);
  if (!HASH_RE.test(hash)) throw new Error('bad ui hash');
  return `${BUILDS_DIR}${id}/${hash}/`;
}

export function previewsDir(id: string): string {
  assertId(id);
  return `${BUILDS_DIR}${id}/previews/`;
}

export function hasBuild(id: string, hash: string): boolean {
  try {
    return existsSync(buildDir(id, hash) + 'index.html');
  } catch {
    return false;
  }
}

export interface UiFile {
  /** Relative to ui/, '/'-separated. */
  path: string;
  abs: string;
  size: number;
}

/** Lists ui/ files; anything that isn't a plain file in a plain folder is an error, not skipped. */
export function listUi(root: string): { files: UiFile[]; errors: string[] } {
  const files: UiFile[] = [];
  const errors: string[] = [];
  const walk = (dir: string, rel: string, depth: number) => {
    for (const name of readdirSync(dir).sort()) {
      const relPath = rel ? `${rel}/${name}` : name;
      if (name === '.DS_Store') continue;
      if (!SEGMENT_RE.test(name)) {
        errors.push(`ui/${relPath}: 파일 이름은 영문·숫자·. - _ 만 쓸 수 있습니다.`);
        continue;
      }
      const abs = join(dir, name);
      const st = lstatSync(abs);
      if (st.isDirectory()) {
        if (depth >= 3) errors.push(`ui/${relPath}: 폴더가 너무 깊습니다.`);
        else walk(abs, relPath, depth + 1);
      } else if (st.isFile()) {
        if (!CONTENT_TYPES[ext(name)]) errors.push(`ui/${relPath}: 허용되지 않는 파일 형식입니다 (.${ext(name) || '?'}).`);
        else files.push({ path: relPath, abs, size: st.size });
      } else {
        errors.push(`ui/${relPath}: 일반 파일만 쓸 수 있습니다.`);
      }
    }
  };
  if (existsSync(root)) walk(root, '', 0);
  return { files, errors };
}

/** sha256 over (path, size, bytes) of every ui/ file, sorted by path. */
export function hashUi(files: UiFile[]): string {
  const h = createHash('sha256');
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    h.update(`${f.path}\0${f.size}\0`);
    h.update(readFileSync(f.abs));
  }
  return h.digest('hex');
}

/** Early, human-readable feedback; the CSP on served files is the real guard. */
const FORBIDDEN: [RegExp, string][] = [
  [/<script\b[^>]*\bsrc\s*=\s*["']?\s*(?:https?:)?\/\//i, '외부 스크립트(<script src="http…">)'],
  [/<link\b[^>]*\bhref\s*=\s*["']?\s*(?:https?:)?\/\//i, '외부 스타일시트/리소스(<link href="http…">)'],
  [/<(?:img|audio|video|source|iframe)\b[^>]*\bsrc\s*=\s*["']?\s*(?:https?:)?\/\//i, '외부 이미지/미디어/iframe'],
  [/@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i, '외부 CSS @import'],
  [/url\(\s*["']?\s*(?:https?:)?\/\//i, '외부 url(…) 리소스'],
  [/\bfetch\s*\(/, 'fetch()'],
  [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
  [/\bWebSocket\b/, 'WebSocket'],
  [/\bEventSource\b/, 'EventSource'],
  [/\bsendBeacon\b/, 'navigator.sendBeacon'],
  [/\bimport\s*\(/, '동적 import()'],
  [/\beval\s*\(/, 'eval()'],
  [/\bnew\s+Function\s*\(/, 'new Function()'],
  [/\b(?:localStorage|sessionStorage|indexedDB|document\.cookie)\b/, '브라우저 저장소(localStorage 등, 샌드박스에서 동작하지 않음)'],
];

export interface UiCheck {
  files: UiFile[];
  hash?: string;
  errors: string[];
}

/** Checks the workspace's ui/ folder. No ui/ (or an empty one) is fine: the mode just has no screen. */
export function checkUi(id: string): UiCheck {
  const root = workspaceDir(id) + 'ui';
  const { files, errors } = listUi(root);
  if (files.length === 0 && errors.length === 0) return { files, errors };
  if (!files.some((f) => f.path === 'index.html')) errors.push('ui/index.html이 없습니다. 화면의 시작 파일은 ui/index.html이어야 합니다.');
  if (files.length > UI_MAX_FILES) errors.push(`ui/ 파일이 너무 많습니다 (최대 ${UI_MAX_FILES}개).`);
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > UI_MAX_BYTES) errors.push(`ui/ 전체 크기가 ${Math.round(total / 1000)}KB입니다. ${UI_MAX_BYTES / 1000}KB 이하로 줄여 주세요.`);
  for (const f of files) {
    if (!TEXT_EXT.has(ext(f.path)) || f.size > UI_MAX_BYTES) continue;
    const text = readFileSync(f.abs, 'utf8');
    for (const [re, what] of FORBIDDEN) {
      const m = re.exec(text);
      if (!m) continue;
      const line = text.slice(0, m.index).split('\n').length;
      errors.push(`ui/${f.path}:${line}: ${what}은(는) 쓸 수 없습니다 (네트워크·외부 리소스·eval 금지).`);
    }
  }
  return { files, errors, hash: errors.length ? undefined : hashUi(files) };
}

/** Copies the checked ui/ files to builds/<hash>/ (once per hash) and prunes old builds. */
export function snapshotUi(id: string, check: UiCheck, keep: (string | undefined)[]): string {
  if (!check.hash) throw new Error('snapshot of an unchecked ui');
  const dest = buildDir(id, check.hash);
  if (!existsSync(dest + 'index.html')) {
    const tmp = dest.replace(/\/$/, `.${process.pid}.tmp/`);
    rmSync(tmp, { recursive: true, force: true });
    for (const f of check.files) {
      mkdirSync(dirname(tmp + f.path), { recursive: true });
      copyFileSync(f.abs, tmp + f.path);
    }
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dirname(dest.replace(/\/$/, '')), { recursive: true });
    renameSync(tmp.replace(/\/$/, ''), dest.replace(/\/$/, ''));
  }
  pruneBuilds(id, [check.hash, ...keep]);
  return check.hash;
}

function pruneBuilds(id: string, keep: (string | undefined)[]): void {
  const root = `${BUILDS_DIR}${id}/`;
  const builds = readdirSync(root)
    .filter((n) => HASH_RE.test(n))
    .map((n) => ({ n, t: statSync(root + n).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const b of builds.slice(MAX_BUILDS)) {
    if (!keep.includes(b.n)) rmSync(root + b.n, { recursive: true, force: true });
  }
}

/** Latest build by time, for serving a draft that was never saved. */
export function latestBuild(id: string): string | undefined {
  const root = `${BUILDS_DIR}${id}/`;
  if (!MODE_ID.test(id) || !existsSync(root)) return undefined;
  return readdirSync(root)
    .filter((n) => HASH_RE.test(n) && existsSync(`${root}${n}/index.html`))
    .map((n) => ({ n, t: statSync(root + n).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0]?.n;
}

/** Reserves the next preview file name; keeps the newest MAX_PREVIEWS. */
export function nextPreviewPath(id: string): { file: string; n: number } {
  const dir = previewsDir(id);
  mkdirSync(dir, { recursive: true });
  const nums = readdirSync(dir)
    .map((f) => /^(\d+)\.png$/.exec(f)?.[1])
    .filter((x) => x !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
  const n = (nums.at(-1) ?? 0) + 1;
  for (const old of nums.slice(0, Math.max(0, nums.length - (MAX_PREVIEWS - 1)))) {
    try {
      unlinkSync(`${dir}${old}.png`);
    } catch {}
  }
  return { file: `${dir}${n}.png`, n };
}

/** Removes a deleted mode's workspace, builds and previews. */
export function removePlugin(id: string): void {
  if (!MODE_ID.test(id)) return;
  rmSync(`${PLUGINS_DIR}${id}`, { recursive: true, force: true });
  rmSync(`${BUILDS_DIR}${id}`, { recursive: true, force: true });
}

/**
 * Creates (or resets) the workspace for a conversation. `seed` = the mode being
 * edited: its mode.json/script.js and, if it has a screen, the approved ui/ build.
 * A fresh workspace starts empty except for the guide.
 */
export function prepareWorkspace(id: string, seed: Mode | undefined, guide: string): string {
  const dir = workspaceDir(id);
  mkdirSync(dir, { recursive: true });
  if (seed) {
    rmSync(dir + 'ui', { recursive: true, force: true });
    rmSync(dir + 'script.js', { force: true });
    const { id: _i, author: _a, builtin: _b, script, uiHash, ...rest } = seed;
    writeFileSync(dir + 'mode.json', JSON.stringify(rest, null, 2) + '\n');
    if (script) writeFileSync(dir + 'script.js', script);
    if (uiHash && !seed.builtin && hasBuild(seed.id, uiHash)) {
      const src = buildDir(seed.id, uiHash);
      for (const f of listUi(src).files) {
        mkdirSync(dirname(`${dir}ui/${f.path}`), { recursive: true });
        copyFileSync(f.abs, `${dir}ui/${f.path}`);
      }
    }
  }
  writeGuide(id, guide);
  return dir;
}

/** Rewritten before every turn so the agent always reads the current contract. */
export function writeGuide(id: string, guide: string): void {
  writeFileSync(workspaceDir(id) + 'PLUGIN_GUIDE.md', guide);
}

/** Fingerprint of the deliverables, to tell whether a turn changed anything. */
export function deliverablesHash(id: string): string {
  const dir = workspaceDir(id);
  const h = createHash('sha256');
  for (const f of ['mode.json', 'script.js']) {
    h.update(f + '\0');
    try {
      h.update(readFileSync(dir + f));
    } catch {
      h.update('-');
    }
  }
  try {
    h.update(hashUi(listUi(dir + 'ui').files));
  } catch {}
  return h.digest('hex');
}
