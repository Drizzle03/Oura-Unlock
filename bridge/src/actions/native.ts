import { execFile } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const NATIVE = new URL('../../native/', import.meta.url).pathname;
const SOURCE = NATIVE + 'helper.swift';
const BINARY = NATIVE + 'build/oura-helper';

let building: Promise<string> | undefined;

function upToDate(): boolean {
  try {
    return statSync(BINARY).mtimeMs >= statSync(SOURCE).mtimeMs;
  } catch {
    return false;
  }
}

/**
 * Compiles native/helper.swift on first use (a few seconds) and reuses the
 * binary afterwards. Concurrent callers share one build; a failed build is
 * retried on the next call.
 */
function helper(): Promise<string> {
  if (upToDate()) return Promise.resolve(BINARY);
  building ??= (async () => {
    try {
      await run('/usr/bin/which', ['swiftc']);
    } catch {
      throw new Error('swiftc가 없습니다. Xcode Command Line Tools를 설치하세요 (xcode-select --install).');
    }
    mkdirSync(NATIVE + 'build', { recursive: true });
    console.log('[native] compiling helper.swift');
    try {
      await run('swiftc', ['-O', SOURCE, '-o', BINARY], { timeout: 180_000 });
    } catch (e: any) {
      throw new Error(`네이티브 도우미 컴파일 실패: ${String(e.stderr || e.message).trim().slice(0, 300)}`);
    }
    return BINARY;
  })().finally(() => {
    building = undefined;
  });
  return building;
}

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
