/**
 * Live "developer transcript" for an AI turn, Claude-Code style but in the
 * Figma chat look (03-2 "설계 중"): steps (read / write / check ...) stream in under the user's
 * bubble, previews of the screen being built show inline, and the panel folds
 * into a one-line summary when the turn ends.
 */
import {
  IconAiBotHead,
  IconAiBotHeadLooking,
  IconBook,
  IconChecklist,
  IconChevronBottom,
  IconChevronLeft,
  IconChevronRight,
  IconCrossMedium,
  IconEyeSparkle,
  IconFileEdit,
  IconFileText,
  IconHammer,
  IconMagnifyingGlass,
  IconSparkle,
  type CentralIconBaseProps,
} from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
// Status marks use the stroke-2 set so they hold up at 14px next to body text.
import { IconCheckmark1, IconExclamationCircle, IconLoadingCircle } from '@central-icons-react/round-filled-radius-3-stroke-2';
import { useEffect, useId, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import type { AiEstimate, AiProgress } from '../../shared/protocol.ts';
import { cn } from '@/lib/utils';
import { bridgeAsset } from './bridge';

export type WorkStep = Omit<AiProgress, 'conversationId'>;
export type WorkEstimate = Omit<AiEstimate, 'conversationId'> & { at: number };

export interface Work {
  steps: WorkStep[];
  startedAt: number;
  endedAt?: number;
  estimate?: WorkEstimate;
  outcome?: 'done' | 'error';
}

export interface PreviewImage {
  key: string;
  src: string;
  caption: string;
}

type CentralIcon = ComponentType<CentralIconBaseProps>;

const ICON: Partial<Record<WorkStep['kind'], CentralIcon>> = {
  thinking: IconAiBotHead,
  read: IconBook,
  search: IconMagnifyingGlass,
  write: IconFileText,
  edit: IconFileEdit,
  check: IconChecklist,
  fix: IconHammer,
  preview: IconEyeSparkle,
};

/** "1분 12초", "40초", "2분". */
export function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}분 ${r}초` : `${m}분`;
}

function fmtRemaining(sec: number): string {
  if (sec >= 90) return `${Math.round(sec / 60)}분`;
  if (sec >= 50) return '1분';
  return `${Math.max(5, Math.ceil(sec / 5) * 5)}초`;
}

/** Re-renders every second while `active`. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function previewsOf(work: Work): PreviewImage[] {
  const out: PreviewImage[] = [];
  for (const s of work.steps) {
    const src = s.kind === 'preview' ? bridgeAsset(s.image) : undefined;
    if (src) out.push({ key: s.stepId, src, caption: [s.title, s.detail].filter(Boolean).join(' · ') });
  }
  return out;
}

function summarize(work: Work): string {
  const files = (kind: WorkStep['kind']) =>
    new Set(work.steps.filter((s) => s.kind === kind && s.status !== 'error').map((s) => s.detail?.split(' ')[0] || s.title)).size;
  const parts: string[] = [];
  const written = files('write');
  const edited = files('edit');
  if (written) parts.push(`파일 ${written}개 작성`);
  if (edited) parts.push(`${edited}개 수정`);
  const lastCheck = [...work.steps].reverse().find((s) => s.kind === 'check');
  if (lastCheck?.status === 'done') parts.push('검증 통과');
  else if (lastCheck?.status === 'error') parts.push('검증 실패');
  if (work.outcome === 'error') parts.push('중단됨');
  if (!parts.length) parts.push('작업 완료');
  parts.push(fmtDuration(((work.endedAt ?? Date.now()) - work.startedAt) / 1000));
  return parts.join(' · ');
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function WorkPanel({ work, onOpenImage }: { work: Work; onOpenImage: (images: PreviewImage[], index: number) => void }) {
  const live = !work.endedAt;
  const [open, setOpen] = useState(live);
  const bodyId = useId();
  // Fold into the summary once the turn ends.
  const wasLive = useRef(live);
  useEffect(() => {
    if (wasLive.current && !live) setOpen(false);
    wasLive.current = live;
  }, [live]);

  const now = useNow(live);
  const previews = previewsOf(work);
  const latest = previews[previews.length - 1];
  const lastPreviewIdx = work.steps.findLastIndex((s) => s.kind === 'preview' && bridgeAsset(s.image));
  const elapsed = ((work.endedAt ?? now) - work.startedAt) / 1000;

  return (
    <section
      aria-label={live ? 'AI 작업 진행 상황' : `AI 작업 기록: ${summarize(work)}`}
      aria-busy={live}
      className="flex flex-col rounded-lg bg-surface animate-in fade-in slide-in-from-bottom-1 duration-200 ease-out"
    >
      <div className={cn('rounded-t-lg', !live && 'rounded-b-lg')}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="flex min-h-12 w-full items-center gap-2.5 rounded-lg px-4 py-3 text-left transition-colors duration-150 hover:bg-white/[0.03]"
      >
        {live ? (
          <>
            <span className="relative grid size-4 shrink-0 place-items-center" aria-hidden>
              <span className="absolute size-2 animate-ping rounded-full bg-mint-strong/40 [animation-duration:1.6s]" />
              <span className="size-1.5 rounded-full bg-mint-strong" />
            </span>
            <span className="shimmer-text text-label-md">설계 중</span>
            {!work.estimate && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{fmtDuration(elapsed)}</span>}
          </>
        ) : (
          <>
            {latest ? (
              <img src={latest.src} alt="" loading="lazy" className="h-[22px] w-[39px] shrink-0 rounded-[4px] border border-white/10 bg-black object-cover" />
            ) : work.outcome === 'error' ? (
              <StatusError />
            ) : (
              <IconCheckmark1 className="size-4 shrink-0 text-mint-strong" aria-hidden />
            )}
            <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{summarize(work)}</span>
          </>
        )}
        <IconChevronBottom
          className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-200', live && work.estimate && 'ml-auto', open && 'rotate-180')}
          aria-hidden
        />
      </button>

      {live && work.estimate && <EstimateBar estimate={work.estimate} now={now} />}
      </div>

      <div
        id={bodyId}
        className={cn('grid transition-[grid-template-rows,opacity] duration-250 ease-out', open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}
        inert={!open}
      >
        <div className="min-h-0 overflow-hidden rounded-b-lg">
          <ol className="flex flex-col gap-2.5 border-t border-line-subtle px-4 pt-3 pb-4">
            {work.steps.map((s, i) => {
              if (s.kind === 'preview') {
                if (i !== lastPreviewIdx) return null;
                return (
                  <li key="previews" className="animate-in fade-in duration-250">
                    <PreviewGallery images={previews} onOpen={(idx) => onOpenImage(previews, idx)} />
                  </li>
                );
              }
              if (s.kind === 'text') return <TextStep key={s.stepId} step={s} />;
              return <StepRow key={s.stepId} step={s} />;
            })}
            {work.steps.length === 0 && <li className="shimmer-text text-[13px]">준비 중…</li>}
          </ol>
        </div>
      </div>
    </section>
  );
}

function EstimateBar({ estimate, now }: { estimate: WorkEstimate; now: number }) {
  const since = Math.max(0, (now - estimate.at) / 1000);
  const elapsed = estimate.elapsedSeconds + since;
  const remaining = estimate.remainingSeconds == null ? null : Math.max(0, estimate.remainingSeconds - since);
  // Creep toward done between updates so the bar never looks stuck; never go backwards within a turn.
  const projected =
    estimate.remainingSeconds && estimate.remainingSeconds > 0
      ? estimate.progress + (1 - estimate.progress) * Math.min(1, since / (estimate.remainingSeconds + since)) * 0.9
      : estimate.progress;
  const maxRef = useRef(0);
  maxRef.current = Math.max(maxRef.current, Math.min(0.98, Math.max(0, projected)));
  const pct = maxRef.current * 100;
  const left = remaining == null || remaining < 1 ? '마무리 중' : `약 ${fmtRemaining(remaining)} 남음`;
  return (
    <div className="flex flex-col gap-1.5 px-4 pb-3">
      <div
        className="relative h-[3px] overflow-hidden rounded-full bg-white/[0.08]"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        aria-label="예상 진행률"
      >
        <div className="progress-sheen h-full rounded-full bg-mint-strong transition-[width] duration-1000 ease-linear" style={{ width: `${pct}%` }} />
      </div>
      <p className="truncate text-[11px] text-muted-foreground tabular-nums">
        <span className="text-mint">{estimate.phase}</span>
        {left !== estimate.phase && ` · ${left}`} · {fmtDuration(elapsed)} 경과
      </p>
    </div>
  );
}

function StatusError() {
  return <IconExclamationCircle className="size-4 shrink-0 text-destructive-foreground" aria-hidden={false} aria-label="오류" />;
}

function StepStatus({ status }: { status: WorkStep['status'] }) {
  if (status === 'running') return <IconLoadingCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden={false} aria-label="진행 중" />;
  if (status === 'error') return <StatusError />;
  return <IconCheckmark1 className="size-3.5 shrink-0 text-teal animate-in zoom-in-50 fade-in duration-200" aria-hidden={false} aria-label="완료" />;
}

/**
 * The bot glances around while it thinks: straight ahead → right → ahead → left,
 * one look every ~700 ms. Static once the step is done or under reduced motion.
 */
const GLANCES = ['ahead', 'right', 'ahead', 'left'] as const;
function ThinkingBot({ running, className }: { running: boolean; className?: string }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!running || reducedMotion()) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 700);
    return () => {
      clearInterval(t);
      setTick(0);
    };
  }, [running]);
  const glance = running ? GLANCES[tick % GLANCES.length] : 'ahead';
  return glance === 'ahead' ? (
    <IconAiBotHead className={className} aria-hidden />
  ) : (
    <IconAiBotHeadLooking className={cn(className, glance === 'left' && '-scale-x-100')} aria-hidden />
  );
}

function StepRow({ step }: { step: WorkStep }) {
  const Icon = ICON[step.kind] ?? IconSparkle;
  const err = step.status === 'error';
  const thinking = step.kind === 'thinking';
  const iconClass = cn('mt-0.5 size-4 shrink-0', err ? 'text-destructive-foreground' : 'text-mint-strong');
  return (
    <li className="flex items-start gap-2.5 animate-in fade-in slide-in-from-bottom-1 duration-200 ease-out">
      {thinking ? <ThinkingBot running={step.status === 'running'} className={iconClass} /> : <Icon className={iconClass} aria-hidden />}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('text-[13px] leading-[17px] wrap-anywhere', thinking && step.status === 'running' ? 'shimmer-text' : thinking ? 'text-muted-foreground' : 'text-foreground')}>
          {step.title}
        </span>
        {step.detail && (
          <span className={cn('text-[11px] leading-[14px] wrap-anywhere', err ? 'text-destructive-foreground/90' : 'text-muted-foreground')}>{step.detail}</span>
        )}
      </div>
      {!thinking || step.status !== 'done' ? <StepStatus status={step.status} /> : null}
    </li>
  );
}

function TextStep({ step }: { step: WorkStep }) {
  const text = step.detail ?? step.title;
  return (
    <li className="py-0.5 text-sm leading-[1.5] whitespace-pre-wrap text-foreground/90 wrap-anywhere animate-in fade-in duration-250">
      {text}
      {step.status === 'running' && <span className="caret-blink ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] rounded-full bg-teal" aria-hidden />}
    </li>
  );
}

/** One screenshot, 16:9, fades in once loaded. */
export function Screenshot({ image, onOpen, className }: { image: PreviewImage; onOpen: () => void; className?: string }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <figure className={cn('flex flex-col gap-1.5', className)}>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`미리보기 크게 보기: ${image.caption}`}
        className="group relative aspect-video w-full overflow-hidden rounded-lg border border-line-subtle bg-black transition-transform duration-150 active:scale-[0.99]"
      >
        {!loaded && !failed && <span className="absolute inset-0 animate-pulse bg-white/[0.04]" aria-hidden />}
        {failed ? (
          <span className="absolute inset-0 grid place-items-center text-xs text-muted-foreground">미리보기를 불러오지 못했어요</span>
        ) : (
          <img
            key={image.src}
            src={image.src}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={cn('size-full object-contain transition-opacity duration-250 group-hover:opacity-90', loaded ? 'opacity-100' : 'opacity-0')}
          />
        )}
      </button>
      {image.caption && <figcaption className="truncate text-[11px] text-muted-foreground">{image.caption}</figcaption>}
    </figure>
  );
}

function PreviewGallery({ images, onOpen }: { images: PreviewImage[]; onOpen: (index: number) => void }) {
  const last = images.length - 1;
  return (
    <div className="flex flex-col gap-2 pt-0.5">
      <Screenshot key={images[last].key} image={images[last]} onOpen={() => onOpen(last)} className="animate-in fade-in zoom-in-[0.98] duration-250" />
      {last > 0 && (
        <div className="no-scrollbar -mx-0.5 flex gap-1.5 overflow-x-auto px-0.5 pb-0.5">
          {images.slice(0, last).map((img, i) => (
            <button
              key={img.key}
              type="button"
              onClick={() => onOpen(i)}
              aria-label={`이전 미리보기 ${i + 1}: ${img.caption}`}
              className="h-9 w-16 shrink-0 overflow-hidden rounded-[6px] border border-white/10 bg-black opacity-70 transition-opacity duration-150 hover:opacity-100"
            >
              <img src={img.src} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Full-size screenshot viewer; Esc / backdrop closes, arrows step through. */
export function Lightbox({ images, index, onClose }: { images: PreviewImage[]; index: number; onClose: () => void }) {
  const [i, setI] = useState(index);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
      else if (e.key === 'ArrowRight') setI((x) => Math.min(images.length - 1, x + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [images.length, onClose]);
  const img = images[i];
  if (!img) return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="미리보기"
      className="fixed inset-0 z-[95] flex flex-col items-center justify-center gap-3 bg-black/90 p-4 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label="닫기"
        className="absolute top-[max(16px,env(safe-area-inset-top))] right-4 grid size-10 place-items-center rounded-full bg-white/[0.08] text-white/85 hover:bg-white/[0.14]"
      >
        <IconCrossMedium className="size-5" />
      </button>
      <img
        key={img.src}
        src={img.src}
        alt={img.caption}
        className="max-h-[78dvh] max-w-full rounded-[10px] border border-white/10 bg-black object-contain animate-in fade-in zoom-in-[0.97] duration-200"
      />
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        {images.length > 1 && (
          <button type="button" aria-label="이전" disabled={i === 0} onClick={() => setI(i - 1)} className="grid size-9 place-items-center rounded-full bg-white/[0.06] disabled:opacity-30">
            <IconChevronLeft className="size-4" />
          </button>
        )}
        <span className="max-w-[60vw] truncate text-center">
          {img.caption}
          {images.length > 1 && <span className="ml-2 text-xs text-white/40 tabular-nums">{i + 1}/{images.length}</span>}
        </span>
        {images.length > 1 && (
          <button
            type="button"
            aria-label="다음"
            disabled={i === images.length - 1}
            onClick={() => setI(i + 1)}
            className="grid size-9 place-items-center rounded-full bg-white/[0.06] disabled:opacity-30"
          >
            <IconChevronRight className="size-4" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

export { reducedMotion };
