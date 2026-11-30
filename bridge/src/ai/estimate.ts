import type { AiEstimate } from '../../../shared/protocol.ts';
import { DATA_DIR, readJson, writeJsonAtomic } from '../storage.ts';

/** What kind of turn this is; each has its own typical duration. */
export type TurnClass = 'question' | 'buildUi' | 'build' | 'edit';

const FILE = DATA_DIR + 'ai-stats.json';
const DEFAULT_SECONDS: Record<TurnClass, number> = { question: 15, buildUi: 180, build: 60, edit: 90 };
const ALPHA = 0.3;
const TICK_MS = 5000;

type Stats = Partial<Record<TurnClass, { avg: number; n: number }>>;

/** Milestones of a turn, in the order they usually happen. Progress per class. */
export type Milestone = 'guide' | 'reply' | 'mode' | 'script' | 'uiStart' | 'ui' | 'edit' | 'check' | 'fix' | 'preview';

const PROGRESS: Record<TurnClass, Partial<Record<Milestone, number>>> = {
  question: { guide: 0.35, reply: 0.85 },
  build: { guide: 0.15, mode: 0.45, script: 0.65, edit: 0.6, check: 0.85, fix: 0.88, preview: 0.95 },
  buildUi: { guide: 0.08, mode: 0.2, script: 0.3, uiStart: 0.35, ui: 0.72, edit: 0.75, check: 0.85, fix: 0.88, preview: 0.94 },
  edit: { guide: 0.1, mode: 0.45, script: 0.45, uiStart: 0.3, ui: 0.6, edit: 0.55, check: 0.82, fix: 0.86, preview: 0.93 },
};

const PHASE: Record<Milestone, string> = {
  guide: '요청 분석 중',
  reply: '질문 정리 중',
  mode: '모드 설정 작성 중',
  script: '컨트롤러 로직 작성 중',
  uiStart: '화면 만드는 중',
  ui: '화면 다듬는 중',
  edit: '수정 중',
  check: '검증 중',
  fix: '오류 고치는 중',
  preview: '미리보기 만드는 중',
};

/**
 * Rough "time left" for a running turn: the class's running-average duration
 * (data/ai-stats.json), corrected by how far along the milestones are.
 */
export class Estimator {
  private stats: Stats = readJson<Stats>(FILE, {});
  private start = Date.now();
  private cls: TurnClass;
  private milestoneP = 0.02;
  private shownP = 0;
  private phase = '요청 분석 중';
  private timer: ReturnType<typeof setInterval>;
  private send: (e: Omit<AiEstimate, 'conversationId'>) => void;
  private lastSent = '';

  constructor(cls: TurnClass, send: (e: Omit<AiEstimate, 'conversationId'>) => void) {
    this.cls = cls;
    this.send = send;
    this.timer = setInterval(() => this.emit(true), TICK_MS);
    this.emit(true);
  }

  get turnClass(): TurnClass {
    return this.cls;
  }

  /** Re-classify from what the agent is doing (it wrote reply.json → a question, touched ui/ → a screen build). */
  setClass(cls: TurnClass): void {
    if (cls === this.cls || this.cls === 'edit') return;
    this.cls = cls;
    this.milestoneP = 0.02;
    this.emit();
  }

  reach(m: Milestone): void {
    const p = PROGRESS[this.cls][m];
    if (p !== undefined && p >= this.milestoneP) {
      this.milestoneP = p;
      this.phase = PHASE[m];
    }
    this.emit();
  }

  /** A screen file is being written: move between 'uiStart' and 'ui' with its line count (~400 lines for a full game). */
  writing(lines: number): void {
    const a = PROGRESS[this.cls].uiStart;
    const b = PROGRESS[this.cls].ui;
    if (a === undefined || b === undefined) return;
    const p = a + (b - a) * Math.min(1, lines / 400) * 0.95;
    if (p > this.milestoneP) {
      this.milestoneP = p;
      this.emit();
    }
  }

  /** Called on every progress step so the estimate moves with the transcript. */
  touch(): void {
    this.emit();
  }

  private expected(): number {
    return this.stats[this.cls]?.avg ?? DEFAULT_SECONDS[this.cls];
  }

  private emit(force = false): void {
    const elapsed = (Date.now() - this.start) / 1000;
    const expected = this.expected();
    const p = this.milestoneP;
    // Trust the milestones more the further along they are.
    const projected = p > 0.1 ? (1 - p) * expected + p * (elapsed / p) : expected;
    let remaining: number | null = Math.round(projected - elapsed);
    let phase = this.phase;
    if (remaining <= 0 || elapsed >= expected * 1.5) {
      remaining = null;
      phase = '마무리 중';
    } else remaining = Math.max(1, remaining);
    const timeP = remaining === null ? 0.95 : elapsed / (elapsed + remaining);
    this.shownP = Math.min(0.97, Math.max(this.shownP, p, timeP * 0.9));
    const e = { phase, progress: Math.round(this.shownP * 100) / 100, remainingSeconds: remaining, elapsedSeconds: Math.round(elapsed) };
    const key = `${e.phase}|${e.progress}|${e.remainingSeconds}`;
    if (!force && key === this.lastSent) return;
    this.lastSent = key;
    this.send(e);
  }

  /** Ends the turn; a successful one updates the class's running average. */
  finish(ok: boolean): void {
    clearInterval(this.timer);
    const elapsed = (Date.now() - this.start) / 1000;
    this.send({ phase: ok ? '완료' : '중단됨', progress: ok ? 1 : this.shownP, remainingSeconds: 0, elapsedSeconds: Math.round(elapsed) });
    if (!ok) return;
    // Re-read: another conversation may have finished a turn meanwhile.
    this.stats = readJson<Stats>(FILE, {});
    const prev = this.stats[this.cls];
    const avg = prev ? prev.avg * (1 - ALPHA) + elapsed * ALPHA : DEFAULT_SECONDS[this.cls] * (1 - ALPHA * 2) + elapsed * ALPHA * 2;
    this.stats[this.cls] = { avg: Math.round(avg * 10) / 10, n: (prev?.n ?? 0) + 1 };
    try {
      writeJsonAtomic(FILE, this.stats);
    } catch (e) {
      console.warn('[ai] could not save stats', e);
    }
  }
}
