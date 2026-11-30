import { useState } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

/** "코드 포함" note with a toggle that reveals a mode script. */
export function CodeView({ code, note = '이 모드에는 직접 실행되는 코드가 포함되어 있어요.' }: { code: string; note?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="shrink-0 rounded-full border border-teal/50 px-2 py-[3px] text-[11px] font-medium text-teal">코드 포함</span>
        <small className="min-w-0 flex-1 text-xs text-muted-foreground">{note}</small>
        <CollapsibleTrigger className="shrink-0 rounded-full px-1 text-xs font-medium text-teal underline-offset-4 hover:underline">
          {open ? '숨기기' : '코드 보기'}
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent asChild>
        <pre
          tabIndex={0}
          aria-label="모드 코드"
          className="m-0 max-h-[260px] overflow-auto rounded-[10px] border border-white/10 bg-code px-3 py-2.5 font-mono text-xs leading-normal whitespace-pre text-foreground [tab-size:2]"
        >
          <code>{code}</code>
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}
