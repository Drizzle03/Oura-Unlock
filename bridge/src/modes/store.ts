import { mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import type { Mode } from '../../../shared/protocol.ts';
import { DATA_DIR, readJson, writeJsonAtomic } from '../storage.ts';
import { BUILTIN_MODES } from './templates.ts';
import { MODE_ID, validateMode } from './validate.ts';

const DIR = DATA_DIR + 'modes/';

/** Built-in templates plus the user's modes, one JSON file each in data/modes/. */
export class ModeStore {
  private user = new Map<string, Mode>();

  constructor() {
    mkdirSync(DIR, { recursive: true });
    for (const f of readdirSync(DIR)) {
      if (!f.endsWith('.json')) continue;
      const r = validateMode(readJson<unknown>(DIR + f, null));
      if ('error' in r || this.isBuiltin(r.mode.id) || `${r.mode.id}.json` !== f) {
        console.warn('[modes] skipping', f, 'error' in r ? r.error : 'bad id');
        continue;
      }
      this.user.set(r.mode.id, r.mode);
    }
  }

  all(): Mode[] {
    return [...BUILTIN_MODES, ...this.user.values()];
  }

  get(id: string): Mode | undefined {
    return BUILTIN_MODES.find((m) => m.id === id) ?? this.user.get(id);
  }

  isBuiltin(id: string): boolean {
    return BUILTIN_MODES.some((m) => m.id === id);
  }

  /** Caller has validated `mode`; the id pattern is re-checked because it becomes a path. */
  put(mode: Mode): void {
    if (!MODE_ID.test(mode.id) || this.isBuiltin(mode.id)) throw new Error(`bad mode id ${mode.id}`);
    writeJsonAtomic(`${DIR}${mode.id}.json`, mode);
    this.user.set(mode.id, mode);
  }

  remove(id: string): boolean {
    if (!this.user.delete(id)) return false;
    try {
      unlinkSync(`${DIR}${id}.json`);
    } catch {}
    return true;
  }
}
