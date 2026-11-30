import { execFile } from 'node:child_process';
import { mkdirSync, renameSync, statSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const NATIVE = new URL('../../native/', import.meta.url).pathname;

/** Thrown when swiftc isn't installed, so callers can stop retrying. */
export class NoSwiftError extends Error {}

const building = new Map<string, Promise<string>>();

function upToDate(source: string, binary: string): boolean {
  try {
    return statSync(binary).mtimeMs >= statSync(source).mtimeMs;
  } catch {
    return false;
  }
}

/**
 * Compiles native/<name>.swift to native/build/<binary> on first use (a few
 * seconds) and reuses the binary afterwards. Concurrent callers share one
 * build; a failed build is retried on the next call.
 */
function compile(name: string, binary: string): Promise<string> {
  const source = `${NATIVE}${name}.swift`;
  const out = `${NATIVE}build/${binary}`;
  if (upToDate(source, out)) return Promise.resolve(out);
  let p = building.get(name);
  if (p) return p;
  p = (async () => {
    try {
      await run('/usr/bin/which', ['swiftc']);
    } catch {
      throw new NoSwiftError('swiftc가 없습니다. Xcode Command Line Tools를 설치하세요 (xcode-select --install).');
    }
    mkdirSync(NATIVE + 'build', { recursive: true });
    console.log(`[native] compiling ${name}.swift`);
    try {
      // Build to a temp name and rename, so a running copy is never half-written.
      await run('swiftc', ['-O', source, '-o', `${out}.tmp`], { timeout: 180_000 });
      renameSync(`${out}.tmp`, out);
    } catch (e: any) {
      throw new Error(`네이티브 도우미 컴파일 실패: ${String(e.stderr || e.message).trim().slice(0, 300)}`);
    }
    return out;
  })().finally(() => {
    building.delete(name);
  });
  building.set(name, p);
  return p;
}

const helper = () => compile('helper', 'oura-helper');

/** Path to the gesture HUD binary (native/hud.swift), compiling it if needed. */
export const hudBinary = () => compile('hud', 'oura-hud');

export async function runHelper(...args: string[]): Promise<string> {
  const bin = await helper();
  try {
    const { stdout } = await run(bin, args, { timeout: 5000 });
    return stdout.trim();
  } catch (e: any) {
    throw new Error(String(e.stderr || e.message).trim());
  }
}

/** AXIsProcessTrusted() never shows the system prompt, so this is safe to call any time. */
export async function checkAccessibility(): Promise<boolean | null> {
  try {
    return (await runHelper('ax-check')) === 'true';
  } catch (e) {
    console.warn('[native] accessibility check failed:', (e as Error).message);
    return null;
  }
}
