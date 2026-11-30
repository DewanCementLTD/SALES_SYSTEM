'use client';

// On-screen report grid (PRD 4.18): the common report document flattened into rows (group title,
// opening, lines, totals, closing, grand total) and virtualised, so a 20,000-line ledger scrolls
// smoothly. Money in brackets when negative, as on the PDF.
import { useVirtualizer } from '@tanstack/react-virtual';
import { useMemo, useRef } from 'react';
import { formatAmount } from '@dcl/shared';
import { fmtDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const NUM = ['money', 'qty', 'int'];
function cell(kind, v) {
  if (v === null || v === undefined || v === '') return '';
  try {
    if (kind === 'money') return formatAmount(v, { brackets: true });
    if (kind === 'qty') return formatAmount(v, { decimals: 3, brackets: true });
  } catch {
    return String(v);
  }
  if (kind === 'date') return fmtDate(`${v}T00:00:00+05:00`);
  return String(v);
}

/** @param {{ doc: any }} p */
export function ReportGrid({ doc }) {
  const parent = useRef(null);
  const flat = useMemo(() => {
    const out = [];
    for (const g of doc.groups) {
      out.push({ type: 'group', title: g.title });
      if (g.opening) out.push({ type: 'sub', r: g.opening });
      for (const r of g.rows) out.push({ type: 'row', r });
      if (g.totals) out.push({ type: 'tot', r: g.totals });
      if (g.closing) out.push({ type: 'sub', r: g.closing });
    }
    if (doc.totals) out.push({ type: 'grand', r: doc.totals });
    return out;
  }, [doc]);
  const v = useVirtualizer({
    count: flat.length,
    getScrollElement: () => parent.current,
    estimateSize: () => 32,
    overscan: 20,
  });
  // wide text columns (narration) take the free space; the others keep their width (chars × 9 px)
  const template = doc.columns
    .map((c) =>
      c.kind === 'text' && (c.width ?? 12) >= 30
        ? `minmax(${(c.width ?? 12) * 5}px, 1fr)`
        : `${(c.width ?? 12) * 9 + 8}px`,
    )
    .join(' ');

  return (
    <div className="rounded-md border text-sm" role="table" aria-label={doc.title}>
      <div
        role="row"
        className="grid border-b bg-muted font-medium"
        style={{ gridTemplateColumns: template }}
      >
        {doc.columns.map((c) => (
          <div
            key={c.key}
            role="columnheader"
            className={cn('px-2 py-2', NUM.includes(c.kind) && 'text-right')}
          >
            {c.header}
          </div>
        ))}
      </div>
      <div ref={parent} className="max-h-[65vh] overflow-auto">
        {!flat.length && (
          <div className="py-6 text-center text-muted-foreground">Nothing in this range.</div>
        )}
        <div style={{ height: v.getTotalSize(), position: 'relative' }}>
          {v.getVirtualItems().map((it) => {
            const x = flat[it.index];
            const style = {
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${it.start}px)`,
            };
            if (x.type === 'group')
              return (
                <div
                  key={it.key}
                  role="row"
                  style={style}
                  className="border-b bg-muted/60 px-2 py-1.5 font-semibold"
                >
                  {x.title}
                </div>
              );
            return (
              <div
                key={it.key}
                role="row"
                style={{ ...style, gridTemplateColumns: template }}
                className={cn(
                  'grid border-b',
                  x.type === 'sub' && 'italic text-muted-foreground',
                  x.type === 'tot' && 'font-semibold',
                  x.type === 'grand' && 'bg-muted font-bold',
                )}
              >
                {doc.columns.map((c) => (
                  <div
                    key={c.key}
                    role="cell"
                    className={cn(
                      'truncate px-2 py-1.5',
                      NUM.includes(c.kind) && 'text-right tabular-nums',
                    )}
                    title={c.kind === 'text' ? String(x.r[c.key] ?? '') : undefined}
                  >
                    {cell(c.kind, x.r[c.key])}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
