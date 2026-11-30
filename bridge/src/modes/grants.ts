import { createHash } from 'node:crypto';
import type { Grant, Mode, PermissionId } from '../../../shared/protocol.ts';
import { DATA_DIR, readJson, writeJsonAtomic } from '../storage.ts';

const FILE = DATA_DIR + 'grants.json';

/** JSON with object keys sorted, so equal content always hashes the same. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/**
 * Hashes only what the mode can do (permissions + gesture→action + script + screen), so
 * renaming a mode, relabeling a binding or retagging keeps the approval, but
 * any behavior change (including a one-character script edit) asks again.
 */
export function modeHash(mode: Mode): string {
  const behavior = {
    permissions: [...new Set(mode.permissions)].sort(),
    bindings: mode.bindings
      .map((b) => ({ gesture: b.gesture, action: b.action }))
      .sort((a, b) => a.gesture.localeCompare(b.gesture)),
    // Absent for script-less modes, so their existing grants keep matching.
    script: mode.script || undefined,
    // The mode's screen: editing any ui/ file changes the hash and asks again.
    ui: mode.uiHash || undefined,
  };
  return createHash('sha256').update(canonical(behavior)).digest('hex');
}

export class GrantStore {
  private grants = new Map<string, Grant>();

  constructor() {
    for (const g of readJson<Grant[]>(FILE, [])) {
      if (g && typeof g.modeId === 'string' && typeof g.modeHash === 'string' && Array.isArray(g.permissions)) {
        this.grants.set(g.modeId, g);
      }
    }
  }

  /** The grant only counts if it was given to this exact mode content. */
  valid(mode: Mode): Grant | undefined {
    const g = this.grants.get(mode.id);
    return g && g.modeHash === modeHash(mode) ? g : undefined;
  }

  missing(mode: Mode): PermissionId[] {
    const granted = this.valid(mode)?.permissions ?? [];
    return mode.permissions.filter((p) => !granted.includes(p));
  }

  grant(mode: Mode): void {
    this.grants.set(mode.id, {
      modeId: mode.id,
      modeHash: modeHash(mode),
      permissions: [...mode.permissions],
      grantedAt: Date.now(),
    });
    this.save();
  }

  revoke(modeId: string): boolean {
    const had = this.grants.delete(modeId);
    if (had) this.save();
    return had;
  }

  /** Grants that still apply; stale ones stay on disk but are never shown or used. */
  list(modes: Mode[]): Grant[] {
    return modes.map((m) => this.valid(m)).filter((g) => g !== undefined);
  }

  private save(): void {
    writeJsonAtomic(FILE, [...this.grants.values()]);
  }
}
