import type { KeyName } from '../../../shared/protocol.ts';

/** macOS virtual key codes (Carbon kVK_*), which are layout-independent positions. */
export const KEY_CODES: Record<KeyName, number> = {
  left: 123, right: 124, down: 125, up: 126,
  space: 49, return: 36, escape: 53, tab: 48,
  page_up: 116, page_down: 121, home: 115, end: 119,
  a: 0, b: 11, c: 8, d: 2, e: 14, f: 3, g: 5, h: 4, i: 34, j: 38, k: 40, l: 37, m: 46,
  n: 45, o: 31, p: 35, q: 12, r: 15, s: 1, t: 17, u: 32, v: 9, w: 13, x: 7, y: 16, z: 6,
  '0': 29, '1': 18, '2': 19, '3': 20, '4': 21, '5': 23, '6': 22, '7': 26, '8': 28, '9': 25,
};

export const MODIFIERS = ['command', 'shift', 'option', 'control'] as const;
