/**
 * Runs one mode script. Spawned by ./host.ts as its own Node process under the
 * permission model (it may read only this file; no network, child processes,
 * workers, addons or writes), which is the security boundary. The vm context
 * below is a second layer: it keeps `process`, `require` and `import` out of
 * the script's reach, but vm alone is not a boundary.
 *
 * Self-contained on purpose: importing another file would need another read
 * permission.
 *
 * Parent → child: {type:'init', script, health} once, then {type:'gesture', gesture},
 * {type:'samples', samples}, {type:'health', events} and {type:'healthSnapshot', latest}. Child → parent: {type:'ready'}, {type:'hb'}
 * every 500 ms, {type:'action', action, label?}, {type:'log', args},
 * {type:'error', message, fatal?}.
 */
import vm from 'node:vm';

const MAX_TIMERS = 200;
const MIN_INTERVAL_MS = 10;
const MAX_STRING = 4000;

const send = (m: object): void => {
  try {
    process.send?.(m);
  } catch {}
};

// The parent going away (crash, kill) must take the script with it.
process.on('disconnect', () => process.exit(0));
setInterval(() => send({ type: 'hb' }), 500);

// Defence in depth for the case the script escapes the vm: signalling other
// processes is not covered by the permission model.
for (const k of ['kill', '_kill', 'dlopen', 'chdir', 'setuid', 'setgid', 'seteuid', 'setegid', 'setgroups', 'initgroups']) {
  try {
    Object.defineProperty(process, k, { value: undefined, writable: false, configurable: false });
  } catch {}
}

const BOOTSTRAP = String.raw`(function (host) {
  'use strict';
  const gestureHandlers = new Map();
  const sampleHandlers = [];
  const HEALTH_KINDS = ['heart', 'hrv', 'skinTemp', 'motion', 'wear', 'spo2Raw', 'activity', 'steps', 'battery'];
  const healthHandlers = new Map();
  let latestHealth = Object.freeze({});
  const timers = new Map();
  let nextTimer = 1;

  function describe(e) {
    try { return e && typeof e === 'object' && 'stack' in e ? String(e.stack) : String(e); } catch { return '알 수 없는 오류'; }
  }
  function call(fn, arg) {
    try { fn(arg); } catch (e) { host('error', describe(e)); }
  }
  function fmt(v) {
    if (typeof v === 'string') return v;
    try { const s = JSON.stringify(v); return s === undefined ? String(v) : s; } catch { try { return String(v); } catch { return '?'; } }
  }
  function act(action, label) {
    let json;
    try { json = JSON.stringify({ action, label: typeof label === 'string' ? label : undefined }); } catch { throw new TypeError('동작 인자가 올바르지 않습니다.'); }
    host('action', json);
  }
  function fnArg(fn, what) {
    if (typeof fn !== 'function') throw new TypeError(what + ': 함수가 필요합니다.');
  }
  function addTimer(fn, ms, repeat, args) {
    fnArg(fn, repeat ? 'setInterval' : 'setTimeout');
    if (timers.size >= ${MAX_TIMERS}) throw new RangeError('타이머가 너무 많습니다.');
    const id = nextTimer++;
    timers.set(id, { fn: () => fn(...args), repeat });
    host('timer', id, Number(ms) || 0, repeat ? 1 : 0);
    return id;
  }
  function clearTimer(id) {
    if (timers.delete(id)) host('clear', id);
  }

  const ring = Object.freeze({
    on(gesture, handler) {
      if (typeof gesture !== 'string') throw new TypeError('ring.on: 제스처 id가 필요합니다.');
      fnArg(handler, 'ring.on');
      let list = gestureHandlers.get(gesture);
      if (!list) gestureHandlers.set(gesture, (list = []));
      list.push(handler);
    },
    onSample(handler) {
      fnArg(handler, 'ring.onSample');
      sampleHandlers.push(handler);
    },
    onHealth(kind, handler) {
      if (kind !== '*' && !HEALTH_KINDS.includes(kind)) {
        throw new TypeError('ring.onHealth: 알 수 없는 종류입니다 (' + HEALTH_KINDS.join(', ') + ", '*').");
      }
      fnArg(handler, 'ring.onHealth');
      let list = healthHandlers.get(kind);
      if (!list) healthHandlers.set(kind, (list = []));
      list.push(handler);
    },
    health() {
      return latestHealth;
    },
  });
  // Events are rebuilt from JSON inside this realm, frozen, with only known fields.
  function healthEvent(e) {
    if (!e || typeof e !== 'object' || !HEALTH_KINDS.includes(e.kind) || !Number.isFinite(+e.t)) return null;
    const out = { kind: e.kind, t: +e.t };
    for (const k of ['bpm', 'ibiMs', 'rmssdMs', 'celsius', 'seconds', 'orientation', 'r', 'perfusion', 'met', 'percent']) {
      if (typeof e[k] === 'number') out[k] = e[k];
    }
    if (typeof e.intensity === 'string') out.intensity = e.intensity;
    if (typeof e.worn === 'boolean') out.worn = e.worn;
    if (typeof e.text === 'string') out.text = e.text.slice(0, 200);
    return Object.freeze(out);
  }
  function setLatest(map) {
    const next = {};
    for (const k of HEALTH_KINDS) {
      const e = map && healthEvent(map[k]);
      if (e && e.kind === k) next[k] = e;
    }
    latestHealth = Object.freeze(next);
  }
  const actions = Object.freeze({
    key(key, modifiers, label) {
      if (typeof modifiers === 'string' && label === undefined) { label = modifiers; modifiers = undefined; }
      act(modifiers === undefined ? { type: 'key', key } : { type: 'key', key, modifiers }, label);
    },
    media(command, label) { act({ type: 'media', command }, label); },
    mouse(op, label) { act({ type: 'mouse', op }, label); },
    openApp(app, label) { act({ type: 'open_app', app }, label); },
    notify(title, body, label) { act(body === undefined ? { type: 'notify', title } : { type: 'notify', title, body }, label); },
    shell(command, label) { act({ type: 'shell', command }, label); },
  });
  const api = {
    ring,
    actions,
    log(...args) { host('log', args.map(fmt).join(' ')); },
    setTimeout(fn, ms, ...args) { return addTimer(fn, ms, false, args); },
    setInterval(fn, ms, ...args) { return addTimer(fn, ms, true, args); },
    clearTimeout: clearTimer,
    clearInterval: clearTimer,
  };
  for (const k of Object.keys(api)) Object.defineProperty(globalThis, k, { value: api[k], enumerable: true });

  return function deliver(kind, a) {
    if (kind === 'gesture') {
      for (const fn of gestureHandlers.get(a) || []) call(fn);
    } else if (kind === 'samples') {
      if (sampleHandlers.length === 0) return;
      for (const s of JSON.parse(a)) {
        const sample = Object.freeze({ t: +s.t, x: +s.x, y: +s.y, z: +s.z });
        for (const fn of sampleHandlers) call(fn, sample);
      }
    } else if (kind === 'health') {
      for (const raw of JSON.parse(a)) {
        const e = healthEvent(raw);
        if (!e) continue;
        const prev = latestHealth[e.kind];
        if (!prev || e.t >= prev.t) latestHealth = Object.freeze({ ...latestHealth, [e.kind]: e });
        for (const fn of healthHandlers.get(e.kind) || []) call(fn, e);
        for (const fn of healthHandlers.get('*') || []) call(fn, e);
      }
    } else if (kind === 'healthSnapshot') {
      setLatest(JSON.parse(a));
    } else if (kind === 'timer') {
      const t = timers.get(a);
      if (!t) return;
      if (!t.repeat) timers.delete(a);
      call(t.fn);
    } else if (kind === 'unhandled') {
      host('error', describe(a));
    }
  };
})`;

// A fresh realm whose global is an ordinary object of that realm (no
// interceptor onto an outer-realm sandbox object), with eval / new Function
// and WebAssembly compilation disabled inside it.
const context = vm.createContext(vm.constants.DONT_CONTEXTIFY, {
  name: 'mode-script',
  codeGeneration: { strings: false, wasm: false },
});
// Strip what the realm would otherwise offer beyond the documented API.
vm.runInContext(
  `for (const k of ['WebAssembly', 'SharedArrayBuffer', 'Atomics', 'FinalizationRegistry', 'WeakRef']) delete globalThis[k];`,
  context,
);
// Errors handed to the script must come from its own realm: an outer-realm
// object's constructor chain leads back to the outer Function and `process`.
const InnerError = vm.runInContext('Error', context) as ErrorConstructor;

const realTimers = new Map<number, NodeJS.Timeout>();
let deliver: ((kind: string, a?: unknown) => void) | undefined;

function safeDeliver(kind: string, a?: unknown): void {
  try {
    deliver?.(kind, a);
  } catch {}
}

/** The only outer function the realm holds (captured in a closure, never global). Takes and returns primitives only, never throws. */
function host(kind: unknown, a: unknown, b: unknown, c: unknown): undefined {
  try {
    if (kind === 'action' && typeof a === 'string' && a.length <= 10_000) {
      const p = JSON.parse(a);
      send({ type: 'action', action: p?.action, label: typeof p?.label === 'string' ? p.label.slice(0, 100) : undefined });
    } else if (kind === 'log' && typeof a === 'string') {
      send({ type: 'log', args: [a.slice(0, MAX_STRING)] });
    } else if (kind === 'error' && typeof a === 'string') {
      send({ type: 'error', message: a.slice(0, MAX_STRING) });
    } else if (kind === 'timer' && typeof a === 'number' && typeof b === 'number' && !realTimers.has(a)) {
      const repeat = c === 1;
      const ms = Math.min(Math.max(b, repeat ? MIN_INTERVAL_MS : 0), 2 ** 31 - 1);
      const fire = () => {
        if (!repeat) realTimers.delete(a);
        safeDeliver('timer', a);
      };
      realTimers.set(a, repeat ? setInterval(fire, ms) : setTimeout(fire, ms));
    } else if (kind === 'clear' && typeof a === 'number') {
      const t = realTimers.get(a);
      if (t) {
        clearTimeout(t);
        clearInterval(t);
        realTimers.delete(a);
      }
    }
  } catch {}
  return undefined;
}

process.on('unhandledRejection', (reason) => safeDeliver('unhandled', reason));
process.on('uncaughtException', (e) => {
  send({ type: 'error', message: String((e as Error)?.stack ?? e).slice(0, MAX_STRING) });
});

function start(code: string, health: unknown): void {
  try {
    // import() rejects with an outer-realm error before any callback runs, and
    // that error's constructor chain reaches the outer Function. String code
    // generation is off, so the keyword can only appear literally: refuse it.
    if (/\bimport\b/.test(code)) throw new InnerError('스크립트에서는 import를 사용할 수 없습니다.');
    const install = vm.runInContext(BOOTSTRAP, context, { filename: 'sandbox-api' }) as (h: typeof host) => typeof deliver;
    deliver = install(host);
    // Before the script runs, so ring.health() already has values at top level.
    if (health && typeof health === 'object') safeDeliver('healthSnapshot', JSON.stringify(health));
    const script = new vm.Script(code, {
      filename: 'mode-script.js',
      importModuleDynamically: (() => {
        throw new InnerError('스크립트에서는 import를 사용할 수 없습니다.');
      }) as any,
    });
    script.runInContext(context, { timeout: 1000, breakOnSigint: false });
    send({ type: 'ready' });
  } catch (e) {
    let message: string;
    try {
      message = String((e as Error)?.stack ?? e);
    } catch {
      message = '알 수 없는 오류';
    }
    send({ type: 'error', message: message.slice(0, MAX_STRING), fatal: true });
  }
}

process.on('message', (m: any) => {
  if (!m || typeof m !== 'object') return;
  if (m.type === 'init' && typeof m.script === 'string' && !deliver) start(m.script, m.health);
  else if (m.type === 'gesture' && typeof m.gesture === 'string') safeDeliver('gesture', m.gesture);
  else if (m.type === 'samples' && Array.isArray(m.samples)) safeDeliver('samples', JSON.stringify(m.samples));
  else if (m.type === 'health' && Array.isArray(m.events)) safeDeliver('health', JSON.stringify(m.events));
  else if (m.type === 'healthSnapshot' && m.latest && typeof m.latest === 'object') safeDeliver('healthSnapshot', JSON.stringify(m.latest));
});
