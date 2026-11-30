import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** OURA_DATA_DIR points a test bridge at scratch data. */
export const DATA_DIR = process.env.OURA_DATA_DIR
  ? process.env.OURA_DATA_DIR.replace(/\/?$/, '/')
  : new URL('../../data/', import.meta.url).pathname;

export function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** Write to a temp file and rename, so a crash mid-write never leaves half a file. */
export function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, path);
}
