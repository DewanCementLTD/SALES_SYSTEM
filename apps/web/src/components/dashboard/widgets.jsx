'use client';
// Dashboard building blocks (P5-09): KPI tile, day bars (one series), horizontal bar list with an
// optional target tick. Plain SVG/CSS, no chart library; every chart has a table view.
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { cn } from '@/lib/utils';

export function Kpi({ icon: Icon, label, value, hint, href, tone = 'bg-brand-sky text-heading' }) {
  const body = (
    <div className="flex h-full items-center gap-4 rounded-xl border bg-card p-5 shadow-xs transition-colors hover:border-ring/40">
      {Icon && (
        <div className={cn('grid size-12 shrink-0 place-items-center rounded-xl', tone)}>
          <Icon className="size-6" aria-hidden="true" />
        </div>
      )}
      <div className="min-w-0">
        <div className="text-sm text-muted-foreground">{label}</div>
        <div className="text-2xl font-bold tabular-nums text-heading">{value}</div>
        {hint && <div className="truncate text-xs text-muted-foreground">{hint}</div>}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block h-full">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Table view under a chart (accessibility, exact figures). */
function TableView({ caption, head, rows }) {
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
        Show table
      </summary>
      <table className="mt-2 w-full text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="text-muted-foreground">
            {head.map((h, i) => (
              <th key={h} className={cn('py-1 font-medium', i > 0 && 'text-right')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]} className="border-t">
              {r.map((c, i) => (
                <td key={`${r[0]}-${i}`} className={cn('py-1', i > 0 && 'text-right tabular-nums')}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/**
 * Vertical bars, one per day. @param {{ data: { day: string, value: string }[], format: (v: string) => string, label: string }} p
 */
export function DayBars({ data, format, label }) {
  const [hover, setHover] = useState(null);
  const values = data.map((d) => Number(d.value));
  const max = Math.max(...values, 0);
  const W = 100 / Math.max(data.length, 1);
  const H = 120;
  const shown = hover ?? data.length - 1;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-xs text-muted-foreground">
        <span>
          {data[shown] ? `${data[shown].day.slice(8)}/${data[shown].day.slice(5, 7)}` : ''}
        </span>
        <span className="font-medium tabular-nums text-foreground">
          {data[shown] ? format(data[shown].value) : ''}
        </span>
      </div>
      <svg
        viewBox={`0 0 100 ${H}`}
        preserveAspectRatio="none"
        className="h-32 w-full"
        role="img"
        aria-label={label}
        onMouseLeave={() => setHover(null)}
      >
        <line x1="0" x2="100" y1={H - 0.5} y2={H - 0.5} className="stroke-border" />
        {data.map((d, i) => {
          const h = max > 0 ? (Number(d.value) / max) * (H - 6) : 0;
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)}>
              <rect x={i * W} y="0" width={W} height={H} fill="transparent" />
              <rect
                x={i * W + W * 0.18}
                y={H - h}
                width={W * 0.64}
                height={h}
                rx="0.8"
                className={cn('fill-primary', hover !== null && hover !== i && 'opacity-50')}
              />
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
        <span>{data[0]?.day.slice(8)}</span>
        <span>{data.at(-1)?.day.slice(8)}</span>
      </div>
      <TableView
        caption={label}
        head={['Day', 'Value']}
        rows={data.map((d) => [d.day, format(d.value)])}
      />
    </div>
  );
}

/**
 * Horizontal bars with an optional target tick per row.
 * @param {{ rows: { key: string, label: string, value: number, text: string, target?: number|null, note?: string }[], label: string, empty?: string }} p
 */
export function BarList({ rows, label, empty = 'Nothing yet' }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...rows.map((r) => Math.max(r.value, r.target ?? 0)), 0) || 1;
  return (
    <div>
      <ul className="space-y-2.5" aria-label={label}>
        {rows.map((r) => (
          <li key={r.key} title={`${r.label}: ${r.text}${r.note ? ` · ${r.note}` : ''}`}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate">{r.label}</span>
              <span className="shrink-0 tabular-nums">
                {r.text}
                {r.note && <span className="ml-2 text-xs text-muted-foreground">{r.note}</span>}
              </span>
            </div>
            <div className="relative h-2 rounded-full bg-muted">
              <div
                className="h-2 rounded-full bg-primary"
                style={{ width: `${Math.max(0, (r.value / max) * 100)}%` }}
              />
              {r.target ? (
                <div
                  className="absolute -top-1 h-4 w-0.5 bg-foreground/70"
                  style={{ left: `${(r.target / max) * 100}%` }}
                  aria-hidden="true"
                />
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {rows.some((r) => r.target) && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          <span className="mr-1 inline-block h-3 w-0.5 bg-foreground/70 align-middle" /> target
        </p>
      )}
    </div>
  );
}

/** Status pill with icon + text (status colour is never the only signal). */
export function Flag({ tone, icon: Icon, children }) {
  const tones = {
    good: 'bg-success-soft text-success',
    warn: 'bg-warning-soft text-warning',
    bad: 'bg-danger-soft text-danger',
    info: 'bg-info-soft text-info',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        tones[tone],
      )}
    >
      {Icon && <Icon className="size-3.5" aria-hidden="true" />}
      {children}
    </span>
  );
}

/** BR-LED-02 reconciliation status (icon + text). */
export function ReconFlag({ status }) {
  if (status === 'OK')
    return (
      <Flag tone="good" icon={CheckCircle2}>
        Agrees
      </Flag>
    );
  if (status === 'DIFF')
    return (
      <Flag tone="bad" icon={AlertTriangle}>
        Differences
      </Flag>
    );
  if (status === 'FAILED')
    return (
      <Flag tone="warn" icon={XCircle}>
        Failed
      </Flag>
    );
  return <Flag tone="info">Not run yet</Flag>;
}
