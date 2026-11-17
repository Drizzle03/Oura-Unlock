import type { Sample } from '../types.ts';

/** Sample minus a running low-pass: what's left is motion, not orientation. */
export class HighPass {
  private lp = { x: 0, y: 0, z: 0 };
  private primed = false;
  private alpha: number;

  constructor(alpha: number) {
    this.alpha = alpha;
  }

  update(s: Sample): { x: number; y: number; z: number } {
    const a = this.primed ? this.alpha : 1;
    this.primed = true;
    this.lp.x += a * (s.x - this.lp.x);
    this.lp.y += a * (s.y - this.lp.y);
    this.lp.z += a * (s.z - this.lp.z);
    return { x: s.x - this.lp.x, y: s.y - this.lp.y, z: s.z - this.lp.z };
  }

  reset(): void {
    this.primed = false;
  }
}
