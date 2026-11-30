/** Small PC-only pieces shared by the desktop screens (header + search, section titles, back link, pills). */
import { DropdownMenu } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { usePortalContainer } from '@/lib/portal';
import { cn } from '@/lib/utils';
import { A, PC } from '../ui/assets';
import { Glyph } from '../ui/kit';

/** "search" field from the PC header: 320×44, surface fill. Enter submits when `onSubmit` is given. */
export function SearchBox({
  value,
  onChange,
  onSubmit,
  placeholder = '템플릿, 기능 검색',
  id,
  className,
}: {
  value?: string;
  onChange?: (v: string) => void;
  onSubmit?: (v: string) => void;
  placeholder?: string;
  id?: string;
  className?: string;
}) {
  const [own, setOwn] = useState('');
  const v = value ?? own;
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.(v.trim());
      }}
      className={cn('flex h-11 w-[320px] shrink-0 items-center gap-2 rounded-[22px] bg-surface pr-4 pl-4 focus-within:ring-2 focus-within:ring-ring/60', className)}
    >
      <Glyph src={PC.search} size={18} />
      <input
        id={id}
        type="search"
        value={v}
        onChange={(e) => (onChange ? onChange(e.target.value) : setOwn(e.target.value))}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-full min-w-0 flex-1 bg-transparent text-body-md outline-none placeholder:text-tertiary [&::-webkit-search-cancel-button]:hidden"
      />
    </form>
  );
}

/** Page header: title (+ subtitle) on the left, search on the right. */
export function PageHeader({ title, sub, search }: { title: ReactNode; sub?: ReactNode; search?: ReactNode }) {
  return (
    <header className="flex items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h1 className="truncate text-title-lg">{title}</h1>
        {sub && <p className="truncate text-body-md text-sub">{sub}</p>}
      </div>
      {search}
    </header>
  );
}

/** Section title with a text action on the right ("전체 보기", "관리"). */
export function SectionTitle({ title, action, onAction }: { title: ReactNode; action?: string; onAction?: () => void }) {
  return (
    <div className="flex items-center">
      <h2 className="min-w-0 flex-1 truncate text-title-sm">{title}</h2>
      {action && onAction && (
        <button onClick={onAction} className="-my-1 -mr-2 rounded-full px-2 py-1 text-body-md text-sub transition-colors hover:text-foreground">
          {action}
        </button>
      )}
    </div>
  );
}

/** "‹ 커뮤니티" link above a detail page. */
export function BackLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="-my-1 -ml-1 flex items-center gap-1.5 self-start rounded-full py-1 pr-2 pl-1 text-label-md text-sub transition-colors hover:text-foreground" aria-label={`뒤로 · ${label}`}>
      <Glyph src={PC.chevronLeft} size={18} />
      {label}
    </button>
  );
}

/** Filled pill tabs (PC 05 "tabs"): primary when selected, surface otherwise. */
export function PillTabs<T extends string>({ items, value, onChange, label }: { items: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-2">
      {items.map((it) => {
        const on = it.id === value;
        return (
          <button
            key={it.id}
            role="tab"
            aria-selected={on}
            onClick={() => onChange(it.id)}
            className={cn('rounded-[18px] px-4 py-2 text-label-md transition-colors', on ? 'bg-primary text-foreground' : 'bg-surface text-sub hover:bg-surface-raised hover:text-foreground')}
          >
            {it.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Overlay menu (PC 03-1 "정렬 메뉴"): brand-subtle card, 6px inset, 40px options;
 * the selected option is tinted with a check. Portals into the app overlay root.
 */
export function Menu<T extends string>({
  trigger,
  items,
  value,
  onSelect,
  align = 'end',
  label,
}: {
  trigger: ReactNode;
  items: { id: T; label: string }[];
  value?: T;
  onSelect: (id: T) => void;
  align?: 'start' | 'end';
  label: string;
}) {
  const container = usePortalContainer();
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content
          align={align}
          sideOffset={8}
          aria-label={label}
          className="z-50 flex w-[200px] flex-col rounded-[16px] bg-brand-subtle p-1.5 shadow-[0_12px_32px_rgb(0_0_0/0.35)] outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          {items.map((it) => {
            const on = it.id === value;
            return (
              <DropdownMenu.Item
                key={it.id}
                onSelect={() => onSelect(it.id)}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-[10px] px-3 py-2.5 text-label-md outline-none select-none data-[highlighted]:bg-surface',
                  on ? 'bg-surface text-mint' : 'text-foreground',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {on && <Glyph src={A.check16} size={16} />}
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Main-column frame of the PC pages: 48px gutters, 36px top, content up to 1280px. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mx-auto flex w-full max-w-[1376px] flex-col px-12 pt-9 pb-16', className)}>{children}</div>;
}
