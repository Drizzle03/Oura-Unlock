import { createReadStream, lstatSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve, sep } from 'node:path';
import { MODE_ID } from '../modes/validate.ts';
import { buildDir, CONTENT_TYPES, ext, HASH_RE, latestBuild, previewsDir, SEGMENT_RE } from './workspace.ts';

/** For files a mode's screen loads. connect-src 'none': the screen can't phone home or reach the bridge. */
const UI_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; " +
  "worker-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors *";

const HARNESS_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; img-src data:; base-uri 'none'";

export interface PluginLookup {
  /** uiHash of the saved mode, if any. */
  saved(id: string): string | undefined;
  /** uiHash of the latest validated draft for this id (this bridge run). */
  draft(id: string): string | undefined;
}

/** A synthetic input step the preview harness plays into the screen. */
export interface HarnessStep {
  gesture?: string;
  action?: unknown;
  label?: string;
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' });
  res.end('not found\n');
}

/** Each segment decoded and checked on its own, then the joined path re-checked against the root. */
function safeJoin(root: string, segments: string[]): string | undefined {
  const parts: string[] = [];
  // "ui/" (trailing slash) means ui/index.html.
  if (segments.at(-1) === '') segments = segments.slice(0, -1);
  for (const raw of segments) {
    let s: string;
    try {
      s = decodeURIComponent(raw);
    } catch {
      return undefined;
    }
    if (!SEGMENT_RE.test(s)) return undefined;
    parts.push(s);
  }
  if (parts.length === 0) parts.push('index.html');
  const base = resolve(root);
  const full = resolve(base, ...parts);
  if (!full.startsWith(base + sep)) return undefined;
  try {
    const st = lstatSync(full);
    return st.isFile() ? full : undefined;
  } catch {
    return undefined;
  }
}

function sendFile(req: IncomingMessage, res: ServerResponse, file: string, headers: Record<string, string>): void {
  const type = CONTENT_TYPES[ext(file)];
  if (!type) return notFound(res);
  const size = lstatSync(file).size;
  res.writeHead(200, {
    'content-type': type,
    'content-length': String(size),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'cross-origin',
    ...headers,
  });
  if (req.method === 'HEAD') return void res.end();
  createReadStream(file).pipe(res);
}

/**
 * GET /plugins/<id>/ui/<path>            the saved mode's screen (or the latest draft if never saved)
 * GET /plugins/<id>/h/<uiHash>/ui/<path> one exact build (drafts, previews)
 * GET /plugins/<id>/.previews/<n>.png    AI progress screenshots
 * GET /plugins/<id>/.harness.html?h=&s=  page the screenshotter loads: the screen in a sandboxed iframe + fake ring input
 * Returns false when the URL isn't under /plugins/.
 */
export function servePlugin(req: IncomingMessage, res: ServerResponse, lookup: PluginLookup): boolean {
  const url = new URL(req.url ?? '/', 'http://bridge');
  if (!url.pathname.startsWith('/plugins/')) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' });
    res.end();
    return true;
  }
  const [, , id, ...rest] = url.pathname.split('/');
  if (!id || !MODE_ID.test(id)) return notFound(res), true;

  if (rest[0] === 'ui') {
    const hash = lookup.saved(id) ?? lookup.draft(id) ?? latestBuild(id);
    const file = hash && safeJoin(buildDir(id, hash), rest.slice(1));
    if (!file) return notFound(res), true;
    sendFile(req, res, file, { 'content-security-policy': UI_CSP, 'cache-control': 'no-cache' });
    return true;
  }
  if (rest[0] === 'h' && rest[2] === 'ui' && HASH_RE.test(rest[1] ?? '')) {
    const file = safeJoin(buildDir(id, rest[1]), rest.slice(3));
    if (!file) return notFound(res), true;
    sendFile(req, res, file, { 'content-security-policy': UI_CSP, 'cache-control': 'public, max-age=31536000, immutable' });
    return true;
  }
  if (rest[0] === '.previews' && rest.length === 2 && /^\d{1,6}\.png$/.test(rest[1])) {
    const file = safeJoin(previewsDir(id), [rest[1]]);
    if (!file) return notFound(res), true;
    sendFile(req, res, file, { 'content-security-policy': "default-src 'none'", 'cache-control': 'no-cache' });
    return true;
  }
  if (rest[0] === '.harness.html' && rest.length === 1) {
    const hash = url.searchParams.get('h') ?? '';
    if (!HASH_RE.test(hash)) return notFound(res), true;
    let steps: HarnessStep[] = [];
    try {
      const s = JSON.parse(Buffer.from(url.searchParams.get('s') ?? '', 'base64url').toString('utf8'));
      if (Array.isArray(s)) steps = s.slice(0, 40);
    } catch {}
    const name = (url.searchParams.get('n') ?? '').slice(0, 60);
    const body = harnessHtml(id, hash, name, steps);
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': HARNESS_CSP,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  }
  notFound(res);
  return true;
}

/** JSON safe to inline in a <script>. */
const inline = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, '');

function harnessHtml(id: string, hash: string, name: string, steps: HarnessStep[]): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>preview</title>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style></head>
<body><iframe id="f" sandbox="allow-scripts" src="/plugins/${id}/h/${hash}/ui/index.html"></iframe>
<script>
const MODE = ${inline({ id, name })};
const STEPS = ${inline(steps)};
const f = document.getElementById('f');
const post = (m) => f.contentWindow && f.contentWindow.postMessage(m, '*');
f.addEventListener('load', () => {
  post({ type: 'oura.init', mode: MODE, dryRun: true });
  // Fake health ingredients so screens that show them render with values.
  const now = Date.now();
  post({ type: 'oura.healthSnapshot', snapshot: { source: 'mock', device: { model: 'Oura Ring 5 (가상)', firmware: 'mock', serial: 'MOCK-0000' }, latest: {
    heart: { kind: 'heart', t: now - 18000, bpm: 72, ibiMs: 833 },
    hrv: { kind: 'hrv', t: now - 120000, rmssdMs: 46, bpm: 70 },
    skinTemp: { kind: 'skinTemp', t: now - 40000, celsius: 33.8 },
    motion: { kind: 'motion', t: now - 25000, intensity: 'low', seconds: 12, orientation: 3 },
    wear: { kind: 'wear', t: now - 600000, worn: true },
    activity: { kind: 'activity', t: now - 25000, met: 1.4 },
    battery: { kind: 'battery', t: now - 60000, percent: 76 },
  } } });
  let beatT = now - 18000;
  setInterval(() => {
    const ibi = Math.round(60000 / (72 + Math.sin(beatT / 9000) * 5));
    beatT += ibi;
    post({ type: 'oura.health', event: { kind: 'heart', t: beatT, bpm: Math.round(60000 / ibi), ibiMs: ibi } });
  }, 800);
  setInterval(() => {
    const t = Date.now(), samples = [];
    for (let k = 0; k < 3; k++) {
      const tt = t + k * 17;
      samples.push({ t: tt, x: Math.round(Math.sin(tt / 280) * 400), y: Math.round(Math.cos(tt / 410) * 175), z: 1024 });
    }
    post({ type: 'oura.samples', samples });
    const roll = Math.round(Math.sin(t / 900) * 20 * 10) / 10;
    post({ type: 'oura.tilt', roll, steer: Math.max(-1, Math.min(1, roll / 15)), live: true });
  }, 50);
  STEPS.forEach((s, i) => setTimeout(() => {
    const t = Date.now();
    if (s.gesture) post({ type: 'oura.gesture', gesture: s.gesture, t });
    if (s.action) post({ type: 'oura.action', action: s.action, label: s.label || '', result: 'dry_run', t });
  }, 300 + i * 200));
});
</script></body></html>`;
}
