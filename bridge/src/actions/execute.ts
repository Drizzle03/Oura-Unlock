import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Action } from '../../../shared/protocol.ts';
import { KEY_CODES, MODIFIERS } from './keycodes.ts';
import { runHelper } from './native.ts';

const run = promisify(execFile);

async function osascript(lines: string[], argv: string[] = []): Promise<void> {
  const args = lines.flatMap((l) => ['-e', l]);
  try {
    await run('/usr/bin/osascript', [...args, ...argv], { timeout: 5000 });
  } catch (e: any) {
    const msg = String(e.stderr || e.message).trim();
    // -1719 / -25211: the terminal running the bridge lacks Accessibility.
    if (/-1719|-25211|not allowed assistive/.test(msg)) {
      throw new Error('손쉬운 사용 권한이 없습니다. 시스템 설정 > 개인정보 보호 및 보안 > 손쉬운 사용에서 터미널을 허용하세요.');
    }
    throw new Error(msg);
  }
}

/**
 * Performs an already-validated action on this Mac. Every call goes through
 * execFile with an argument list; user text reaches AppleScript as argv, never
 * spliced into the script. Only `shell` runs a shell, by design.
 */
export async function executeAction(a: Action): Promise<string | undefined> {
  switch (a.type) {
    case 'key': {
      const code = KEY_CODES[a.key];
      if (code === undefined) throw new Error(`unknown key ${a.key}`);
      const mods = (a.modifiers ?? []).map((m) => {
        if (!MODIFIERS.includes(m)) throw new Error(`unknown modifier ${m}`);
        return `${m} down`;
      });
      const using = mods.length ? ` using {${mods.join(', ')}}` : '';
      await osascript([`tell application "System Events" to key code ${code}${using}`]);
      return;
    }
    case 'media':
      await runHelper('media', a.command);
      return;
    case 'mouse':
      await runHelper('mouse', a.op);
      return;
    case 'open_app':
      await run('/usr/bin/open', ['-a', a.app], { timeout: 10_000 });
      return;
    case 'notify':
      await osascript(
        ['on run argv', 'display notification (item 2 of argv) with title (item 1 of argv)', 'end run'],
        [a.title, a.body ?? ''],
      );
      return;
    case 'shell': {
      const { stdout } = await run('/bin/zsh', ['-c', a.command], { timeout: 10_000, maxBuffer: 1 << 20 });
      return stdout.trim().slice(0, 200) || undefined;
    }
  }
}
