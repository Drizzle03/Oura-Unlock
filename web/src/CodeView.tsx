import { useId, useState } from 'react';

/** "코드 포함" note with a toggle that reveals a mode script. */
export function CodeView({ code, note = '이 모드에는 직접 실행되는 코드가 포함되어 있어요.' }: { code: string; note?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="code-view">
      <div className="code-note">
        <span className="tag code-tag">코드 포함</span>
        <small>{note}</small>
        <button className="chip small" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          {open ? '코드 숨기기' : '코드 보기'}
        </button>
      </div>
      {open && (
        <pre id={id} className="code mono" tabIndex={0}>
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
