/**
 * Design-system pieces from the Figma file (Top Bar, Tab Bar, Section Header,
 * Chip, Device Card, Template Card Compact, sheets, list groups …).
 * Screens compose these; they carry no app state so a desktop layout can reuse them.
 */
import type { CSSProperties, ReactNode } from 'react';
import { Switch as SwitchPrimitive } from 'radix-ui';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { useIsDesktop } from '@/lib/breakpoint';
import { cn } from '@/lib/utils';
import { A, NAV, THUMB_ICON, type Category } from './assets';

// ── Icons ──────────────────────────────────────────────────────────────────

/**
 * An exported Figma glyph in a fixed square box. `tint` draws it through a CSS
 * mask so it takes `currentColor` (nav icons change color with state).
 */
export function Glyph({ src, size, tint, className, style }: { src: string; size: number; tint?: boolean; className?: string; style?: CSSProperties }) {
  if (tint) {
    const url = `url("${src}")`;
    return (
      <span
        aria-hidden
        className={cn('block shrink-0 bg-current', className)}
        style={{ width: size, height: size, maskImage: url, WebkitMaskImage: url, maskSize: '100% 100%', WebkitMaskSize: '100% 100%', maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat', ...style }}
      />
    );
  }
  return <img src={src} alt="" aria-hidden draggable={false} className={cn('block shrink-0 select-none', className)} style={{ width: size, height: size, ...style }} />;
}

export function Logo({ className, scale = 1 }: { className?: string; scale?: number }) {
  return (
    <span role="img" aria-label="OURA UNLOCK" className={cn('relative inline-block shrink-0', className)} style={{ width: 131.313 * scale, height: 20.566 * scale }}>
      <img src={A.logoMark} alt="" className="absolute top-0 left-0 max-w-none" style={{ width: 53.86 * scale, height: 20.33 * scale }} />
      <img src={A.logoUnlock} alt="" className="absolute max-w-none" style={{ left: 59.35 * scale, top: 7.03 * scale, width: 71.966 * scale, height: 13.541 * scale }} />
    </span>
  );
}

export const StatusDot = ({ live = true, size = 6 }: { live?: boolean; size?: number }) =>
  live ? <Glyph src={A.statusDot} size={size} /> : <span aria-hidden className="block shrink-0 rounded-full bg-faint" style={{ width: size, height: size }} />;

// ── Bars ───────────────────────────────────────────────────────────────────

/** Space the Figma status bar takes; real devices use their safe area instead. */
export const TOP_INSET = 'pt-[max(55px,calc(env(safe-area-inset-top)+12px))]';

const iconBtn = 'relative -m-2 grid place-items-center rounded-full p-2 transition-opacity active:opacity-60';

/** Top Bar · Main: menu, logo, bell (with an unread dot). */
export function TopBarMain({ onMenu, onLogo, onBell, unread, menuOpen }: { onMenu: () => void; onLogo?: () => void; onBell?: () => void; unread?: boolean; menuOpen?: boolean }) {
  // Desktop: the sidebar carries the logo, navigation and notifications.
  if (useIsDesktop()) return null;
  return (
    <header className={cn('relative z-10 flex shrink-0 flex-col gap-3 px-6 pb-3', TOP_INSET)}>
      <div className="flex h-8 items-center justify-between">
        <button onClick={onMenu} aria-label="메뉴 열기" aria-expanded={menuOpen} className={iconBtn}>
          <Glyph src={A.menu} size={24} />
        </button>
        <button onClick={onLogo} aria-label="홈으로" className="rounded-md transition-opacity active:opacity-70">
          <Logo className="block" />
        </button>
        {onBell ? (
          <button onClick={onBell} aria-label={unread ? '알림 (새 실행 기록)' : '알림'} className={iconBtn}>
            <Glyph src={A.bell} size={24} className="p-[2.5px_4.1px_3px]" />
            {unread && <span className="absolute top-2 right-2.5 size-[7px] rounded-full bg-mint-strong" aria-hidden />}
          </button>
        ) : (
          <span className="size-6" aria-hidden />
        )}
      </div>
    </header>
  );
}

/** Top Bar · Sub: back chevron + title, optional action on the right. */
export function TopBarSub({ title, onBack, action }: { title: string; onBack: () => void; action?: ReactNode }) {
  const desktop = useIsDesktop();
  return (
    <header className={cn('relative z-10 flex shrink-0 flex-col gap-3 px-6 pb-3', desktop ? 'pt-0' : TOP_INSET)}>
      <div className="flex h-8 items-center justify-between gap-3">
        <button onClick={onBack} className="-my-1 -ml-1 flex min-w-0 items-center gap-2 rounded-full py-1 pr-2 pl-1 text-left transition-opacity active:opacity-60" aria-label={`뒤로 · ${title}`}>
          <Glyph src={A.chevronLeft} size={24} />
          <h1 className="truncate text-title-sm">{title}</h1>
        </button>
        {action}
      </div>
    </header>
  );
}

export function TopBarAction({ label, icon, onClick }: { label: string; icon: string; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className={iconBtn}>
      <Glyph src={icon} size={24} />
    </button>
  );
}

export type TabId = 'home' | 'custom' | 'community' | 'profile';

export const TABS: { id: TabId; label: string }[] = [
  { id: 'home', label: '홈' },
  { id: 'custom', label: '커스텀' },
  { id: 'community', label: '커뮤니티' },
  { id: 'profile', label: '프로필' },
];

/** Tab Bar: frosted, fixed to the bottom of the phone column; 92px incl. home indicator. */
export function TabBar({ active, onSelect, className }: { active: TabId | null; onSelect: (t: TabId) => void; className?: string }) {
  return (
    <nav
      aria-label="메뉴"
      className={cn('absolute inset-x-0 bottom-0 z-20 bg-glass px-6 pt-2.5 pb-[max(34px,env(safe-area-inset-bottom))] backdrop-blur-[20px]', className)}
    >
      <div className="flex h-12 items-start justify-between">
        {TABS.map(({ id, label }) => {
          const on = active === id;
          return (
            <button
              key={id}
              onClick={() => onSelect(id)}
              aria-current={on ? 'page' : undefined}
              className="flex w-[72px] flex-col items-center gap-1 rounded-[10px] transition-opacity active:opacity-70"
            >
              <Glyph src={NAV[id]} size={26} tint className={on ? 'text-mint-strong' : 'text-tertiary'} />
              <span className={cn('text-label-sm', on ? 'text-mint' : 'text-faint')}>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** Height the tab bar covers, for bottom padding of scrolling screens. */
export const TAB_BAR_SPACE = 'pb-[calc(max(34px,env(safe-area-inset-bottom))+90px)]';

// ── Content ────────────────────────────────────────────────────────────────

export function SectionHeader({ title, onMore, moreLabel = '더보기', className }: { title: ReactNode; onMore?: () => void; moreLabel?: string; className?: string }) {
  return (
    <div className={cn('flex h-7 items-center justify-between gap-2', className)}>
      <h2 className="truncate text-title-sm">{title}</h2>
      {onMore && (
        <button onClick={onMore} className="-my-2 -mr-1 flex shrink-0 items-center gap-0.5 rounded-full py-2 pr-1 pl-2 text-body-sm text-tertiary transition-colors hover:text-sub">
          {moreLabel}
          <Glyph src={A.chevronRight} size={14} />
        </button>
      )}
    </div>
  );
}

/** Chip: filter / quick reply. Selected = brand tint + brand border. */
export function Chip({ selected, children, className, ...rest }: React.ComponentProps<'button'> & { selected?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        'shrink-0 rounded-full border px-3 py-1.5 text-label-md whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40',
        selected ? 'border-line-brand bg-brand-tint text-teal' : 'border-line text-sub hover:border-line-strong hover:text-foreground',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Horizontally scrolling chip row that bleeds to the screen edge. */
export function ChipRow({ children, className, label }: { children: ReactNode; className?: string; label: string }) {
  return (
    <div role="group" aria-label={label} className={cn('no-scrollbar -mx-6 flex gap-2 overflow-x-auto px-6', className)}>
      {children}
    </div>
  );
}

/** Button sizes from the Figma "Button" component (Large 48 / Small 32). */
export const BTN = {
  base: 'inline-flex shrink-0 items-center justify-center gap-1 rounded-full whitespace-nowrap transition-[background-color,transform,opacity] duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40',
  lg: 'h-12 px-5 text-label-md',
  sm: 'h-8 px-3 text-label-sm',
  primary: 'bg-primary text-white hover:bg-[#618a81]',
  secondary: 'bg-secondary text-white hover:bg-[#343b3a]',
  surface: 'bg-surface text-white hover:bg-surface-raised',
  ghost: 'text-teal hover:bg-surface',
} as const;

export function Btn({ size = 'lg', variant = 'primary', className, ...rest }: React.ComponentProps<'button'> & { size?: 'lg' | 'sm'; variant?: 'primary' | 'secondary' | 'surface' | 'ghost' }) {
  return <button type="button" className={cn(BTN.base, BTN[size], BTN[variant], className)} {...rest} />;
}

/** "Device Card": ring image, name, live status, chevron. */
export function DeviceCard({ name, status, live, onClick, className, label }: { name: string; status: string; live: boolean; onClick?: () => void; className?: string; label?: string }) {
  const body = (
    <>
      <img src={A.ringPng} alt="" aria-hidden className="size-10 shrink-0 object-cover" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-label-md">{name}</span>
        <span className="flex min-w-0 items-center gap-1.5">
          <StatusDot live={live} />
          <span className={cn('truncate text-body-sm', live ? 'text-mint' : 'text-tertiary')}>{status}</span>
        </span>
      </span>
      {onClick && <Glyph src={A.chevronCard} size={12} className="w-[5px]" style={{ width: 6.5, height: 13.5 }} />}
    </>
  );
  const cls = cn('flex h-[72px] w-full items-center gap-4 rounded-xl bg-surface px-5 py-4 text-left', className);
  return onClick ? (
    <button onClick={onClick} aria-label={label} className={cn(cls, 'transition-[background-color,transform] duration-150 hover:bg-surface-raised active:scale-[0.99]')}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Gradient thumbnail with a category icon. */
export function Thumb({ category, icon, className, iconSize = 40, children }: { category: Category; icon?: string; className?: string; iconSize?: number; children?: ReactNode }) {
  return (
    <span className={cn('thumb-gradient relative flex items-center justify-center overflow-hidden', className)}>
      <Glyph src={icon ?? THUMB_ICON[category]} size={iconSize} />
      {children}
    </span>
  );
}

export const formatCount = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n));

/** "Template Card Compact": 112px thumbnail, title, one-line description, meta + likes. */
export function TemplateCardCompact({
  title,
  description,
  meta,
  likes,
  category,
  icon,
  badge,
  onClick,
  className,
}: {
  title: string;
  description: string;
  meta: ReactNode;
  likes?: number;
  category: Category;
  /** Thumbnail icon override (the PC cards use other tints). */
  icon?: string;
  /** Small corner label on the thumbnail (e.g. "적용 중"). */
  badge?: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex h-[232px] shrink-0 flex-col overflow-hidden rounded-xl bg-surface text-left transition-[background-color,transform] duration-150 hover:bg-surface-raised active:scale-[0.98]',
        className,
      )}
    >
      <Thumb category={category} icon={icon} className="h-[112px] w-full shrink-0">
        {badge && <span className="absolute top-3 left-3 rounded-full bg-black/60 px-2 py-0.5 text-label-sm text-mint backdrop-blur">{badge}</span>}
      </Thumb>
      <span className="flex min-h-0 w-full flex-1 flex-col gap-1.5 px-4 pt-3 pb-4">
        <span className="truncate text-label-md">{title}</span>
        <span className="truncate text-body-sm text-tertiary">{description}</span>
        <span className="flex-1" />
        <span className="flex items-center justify-between gap-2 text-body-sm text-sub">
          <span className="min-w-0 truncate">{meta}</span>
          {likes !== undefined && (
            <span className="flex shrink-0 items-center gap-1">
              <Glyph src={A.heartFilled} size={14} />
              {formatCount(likes)}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

/** Rounded surface list with subtle dividers ("how it works", menus). */
export function ListGroup({ children, className, as: As = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'ul' }) {
  return <As className={cn('flex flex-col rounded-lg bg-surface px-4 py-1 [&>*+*]:border-t [&>*+*]:border-line-subtle', className)}>{children}</As>;
}

/** Label on the left, value on the right (gesture → action lines). */
export function KeyValueRow({ k, v, extra, className }: { k: ReactNode; v: ReactNode; extra?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-center gap-3 py-3 text-body-md', className)}>
      <span className="min-w-0 flex-1 wrap-anywhere text-sub">{k}</span>
      <span className="max-w-[60%] text-right font-medium wrap-anywhere">{v}</span>
      {extra}
    </div>
  );
}

/** Icon + label menu row (profile menu, more sheet). */
export function MenuRow({ icon, label, onClick, trailing, danger, disabled }: { icon: string; label: string; onClick?: () => void; trailing?: ReactNode; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="-mx-4 flex w-[calc(100%+32px)] items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.03] disabled:opacity-40"
    >
      <Glyph src={icon} size={20} />
      <span className={cn('min-w-0 flex-1 truncate text-body-md', danger && 'text-danger')}>{label}</span>
      {trailing}
    </button>
  );
}

/** Three equal stat columns (profile, template detail). */
export function Stats({ items, className, big }: { items: { value: ReactNode; label: string; accent?: boolean }[]; className?: string; big?: boolean }) {
  return (
    <div className={cn('flex rounded-lg bg-surface', big ? 'p-4' : 'px-4 py-3', className)}>
      {items.map((it) => (
        <div key={it.label} className="flex min-w-0 flex-1 flex-col items-center gap-0.5">
          <span className={cn(big ? 'text-title-sm' : 'text-label-md', it.accent && 'text-mint')}>{it.value}</span>
          <span className="truncate text-body-sm text-tertiary">{it.label}</span>
        </div>
      ))}
    </div>
  );
}

export function LetterAvatar({ text, size = 32, className }: { text: string; size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('grid shrink-0 place-items-center rounded-full bg-brand-subtle text-teal', className)}
      style={{ width: size, height: size, fontSize: size >= 60 ? 24 : 14, fontWeight: size >= 60 ? 700 : 500 }}
    >
      {text.slice(0, 1)}
    </span>
  );
}

/** Figma toggle: 46×28, knob 22. */
export function Toggle(props: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      {...props}
      className={cn(
        'peer relative inline-flex h-7 w-[46px] shrink-0 cursor-pointer items-center rounded-full bg-secondary px-[3px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40 data-[state=checked]:bg-primary',
        props.className,
      )}
    >
      <SwitchPrimitive.Thumb className="block size-[22px] rounded-full bg-white shadow-sm transition-transform duration-200 data-[state=checked]:translate-x-[18px]" />
    </SwitchPrimitive.Root>
  );
}

// ── Sheets ─────────────────────────────────────────────────────────────────

/**
 * Bottom sheet (bg/sheet, 28px top corners, 40×4 handle). Renders into the
 * phone-column overlay root via the drawer portal. On desktop the same content
 * opens as a centered modal, or as a right side panel with `panel`.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  panel,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  /** Desktop only: slide in from the right edge instead of a centered modal. */
  panel?: boolean;
}) {
  if (useIsDesktop()) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className={cn(
            'flex max-h-[min(760px,calc(100dvh-64px))] flex-col gap-0 overflow-hidden border-0 bg-sheet p-0',
            panel
              ? 'top-0 right-0 left-auto h-dvh max-h-dvh w-[420px] max-w-[420px] translate-x-0 translate-y-0 rounded-none rounded-l-2xl data-[state=closed]:slide-out-to-right data-[state=closed]:zoom-out-100 data-[state=open]:slide-in-from-right data-[state=open]:zoom-in-100 sm:max-w-[420px]'
              : 'w-[480px] max-w-[calc(100%-64px)] rounded-2xl sm:max-w-[480px]',
          )}
        >
          <DialogTitle className="sr-only">{title}</DialogTitle>
          <DialogDescription className="sr-only">{description ?? title}</DialogDescription>
          <div className={cn('flex min-h-0 flex-col overflow-y-auto overscroll-contain p-7', className)}>{children}</div>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="mx-auto max-h-[92dvh] w-full max-w-[430px] rounded-t-2xl border-0 bg-sheet data-[vaul-drawer-direction=bottom]:mt-0 data-[vaul-drawer-direction=bottom]:max-h-[92dvh] data-[vaul-drawer-direction=bottom]:rounded-t-2xl data-[vaul-drawer-direction=bottom]:border-0">
        <DrawerTitle className="sr-only">{title}</DrawerTitle>
        <DrawerDescription className="sr-only">{description ?? title}</DrawerDescription>
        <div className={cn('flex flex-col overflow-y-auto overscroll-contain px-6 pt-1 pb-[max(44px,calc(env(safe-area-inset-bottom)+16px))]', className)}>{children}</div>
      </DrawerContent>
    </Drawer>
  );
}
