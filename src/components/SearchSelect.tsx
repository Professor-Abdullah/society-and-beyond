import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';

export interface SearchOption { id: string; name: string; hint?: string | null }

/** Accessible searchable combobox. Options are filtered locally (case-insensitive, all words must match). */
export function SearchSelect({ id, label, value, options, onChange, placeholder = 'Search…', clearLabel = 'Not set', footer, disabled }: {
  id: string; label: string; value: string; options: SearchOption[]; onChange: (id: string) => void;
  placeholder?: string; clearLabel?: string; footer?: (query: string, close: () => void) => ReactNode; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((o) => o.id === value);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = words.length ? options.filter((o) => words.every((w) => `${o.name} ${o.hint ?? ''}`.toLowerCase().includes(w))) : options;
    return list.slice(0, 100);
  }, [options, q]);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const pick = (v: string) => { onChange(v); setOpen(false); setQ(''); };
  return (
    <div ref={box} className="relative min-w-0">
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} className="input" role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" autoComplete="off"
        disabled={disabled} placeholder={selected ? selected.name : placeholder}
        value={open ? q : (selected?.name ?? '')}
        onFocus={() => { setOpen(true); setQ(''); setActive(0); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, shown.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && open && shown[active]) { e.preventDefault(); pick(shown[active].id); }
          else if (e.key === 'Escape') setOpen(false);
        }} />
      {open && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-white shadow-card">
          <ul id={listId} role="listbox" aria-label={label}>
            {value && <li role="option" aria-selected={false} className="cursor-pointer px-3 py-3 text-base text-slate-500 hover:bg-surface sm:py-2 sm:text-sm" onMouseDown={(e) => { e.preventDefault(); pick(''); }}>{clearLabel}</li>}
            {shown.map((o, i) => (
              <li key={o.id} role="option" aria-selected={o.id === value}
                className={`cursor-pointer break-words px-3 py-3 text-base text-navy sm:py-2 sm:text-sm ${i === active ? 'bg-surface' : ''} ${o.id === value ? 'font-semibold' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); pick(o.id); }} onMouseEnter={() => setActive(i)}>
                {o.name}{o.hint ? <span className="block text-xs text-slate-500">{o.hint}</span> : null}
              </li>
            ))}
            {!shown.length && <li className="px-3 py-3 text-sm text-slate-500">No matches</li>}
          </ul>
          {footer?.(q, () => setOpen(false))}
        </div>
      )}
    </div>
  );
}
