'use client';
// Role dashboards on Home (PRD 4.17, TASKS P5-09): sales, plant, management. Refresh every 30 s
// and on the dashboard.* SSE events (app-shell invalidates ['dashboards']).
import { DASHBOARD_REFRESH_MS } from '@dcl/shared';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  ClipboardList,
  FileCheck2,
  FileClock,
  Gauge,
  Landmark,
  Scale,
  Timer,
  Truck,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { BarList, DayBars, Flag, Kpi, ReconFlag } from './widgets';
import { ProblemAlert, Section } from '@/components/common/page';
import { api } from '@/lib/api';
import { fmtDate, fmtPKR, fmtQty } from '@/lib/format';

const useDash = (kind, brnch) =>
  useQuery({
    queryKey: ['dashboards', kind, brnch],
    queryFn: () => api(`/dashboards/${kind}${brnch ? `?brnch=${brnch}` : ''}`),
    refetchInterval: DASHBOARD_REFRESH_MS,
  });

const t = (v) => `${fmtQty(v)} t`;
const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);
const mins = (m) =>
  m === null || m === undefined
    ? '—'
    : m < 60
      ? `${m} min`
      : `${Math.floor(m / 60)} h ${m % 60} min`;
const STAGE = {
  TOKEN: 'Token',
  IN: 'Inside, before tare',
  TARE_DONE: 'Loading (tare done)',
  GROSS_DONE: 'Gross done',
  VARIANCE_BLOCKED: 'Variance blocked',
  OVERRIDDEN: 'Weight override',
  INVOICED: 'Invoiced, at exit',
};

function Loading({ q }) {
  if (q.error) return <ProblemAlert error={q.error} />;
  return <p className="text-sm text-muted-foreground">Loading…</p>;
}

function AgeRow({ label, byAge }) {
  return (
    <BarList
      label={label}
      rows={byAge.map((b) => ({
        key: b.key,
        label: b.label,
        value: b.count,
        text: String(b.count),
      }))}
    />
  );
}

export function SalesDashboard({ brnch }) {
  const q = useDash('sales', brnch);
  if (!q.data) return <Loading q={q} />;
  const d = q.data;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          icon={ClipboardList}
          label="SRFs pending"
          value={d.srfPending.count}
          hint="Draft or submitted, OC not confirmed"
          href="/orders/srf"
        />
        <Kpi
          icon={FileClock}
          label="OCs pending"
          value={d.ocPending.count}
          hint={d.ocPending.byStatus.map((s) => `${s.count} ${s.status.toLowerCase()}`).join(' · ')}
          href="/orders/oc"
        />
        <Kpi
          icon={Wallet}
          label="BRVs to verify"
          value={d.brvUnverified.count}
          hint={`${fmtPKR(d.brvUnverified.amount)}${
            d.brvUnverified.oldestDays !== null ? ` · oldest ${d.brvUnverified.oldestDays} d` : ''
          }`}
          href="/payments/verification"
          tone="bg-warning-soft text-warning"
        />
        <Kpi
          icon={Landmark}
          label="Permits at CFO"
          value={d.permitsPendingCfo.count}
          hint={fmtPKR(d.permitsPendingCfo.value)}
          href="/permits/cfo"
          tone="bg-info-soft text-info"
        />
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Section title="SRFs pending by age" icon={ClipboardList}>
          <AgeRow label="SRFs pending by age" byAge={d.srfPending.byAge} />
        </Section>
        <Section title="OCs pending by age" icon={FileClock}>
          <AgeRow label="OCs pending by age" byAge={d.ocPending.byAge} />
        </Section>
        <Section
          title="OCs short of balance"
          icon={AlertTriangle}
          actions={
            d.ocShort.count > 0 ? (
              <Flag tone="bad" icon={AlertTriangle}>
                {fmtPKR(d.ocShort.shortfall)} short
              </Flag>
            ) : (
              <Flag tone="good">None</Flag>
            )
          }
        >
          {d.ocShort.customers.length ? (
            <ul className="divide-y text-sm">
              {d.ocShort.customers.map((c) => (
                <li key={`${c.brnch}-${c.customerCode}`} className="flex gap-3 py-2">
                  <Link
                    href={`/customers/${c.brnch}/${c.customerCode}`}
                    className="min-w-0 flex-1 truncate hover:text-brand-teal"
                  >
                    {c.customerName ?? c.customerCode}
                    <span className="block text-xs text-muted-foreground">
                      {c.ocCount} OC · {fmtPKR(c.value)} · available {fmtPKR(c.available)}
                    </span>
                  </Link>
                  <span className="shrink-0 font-medium tabular-nums text-danger">
                    {fmtPKR(c.shortfall)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              Every approved OC is covered by its customer&apos;s balance.
            </p>
          )}
        </Section>
      </div>
    </div>
  );
}

export function PlantDashboard({ brnch }) {
  const q = useDash('plant', brnch);
  if (!q.data) return <Loading q={q} />;
  const d = q.data;
  const disp = d.dispatchToday;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          icon={Truck}
          label="Trucks inside"
          value={d.trucksInside.count}
          hint={`${d.exitedToday} exited today`}
          href="/plant/queue"
        />
        <Kpi
          icon={TrendingUp}
          label="Dispatched today"
          value={t(disp.tons)}
          hint={`${disp.invoices} invoices · target ${t(disp.target)} (${pct(disp.pct)})`}
          tone="bg-success-soft text-success"
        />
        <Kpi
          icon={Scale}
          label="Weight overrides today"
          value={d.overridesToday.count}
          hint={`${d.manualWeightsToday} manual weight(s) today`}
          tone="bg-warning-soft text-warning"
        />
        <Kpi
          icon={FileCheck2}
          label="FBR pending / rejected"
          value={`${d.fbr.pending} / ${d.fbr.rejected}`}
          hint={
            d.notificationsFailed
              ? `${d.notificationsFailed} notification(s) failed`
              : 'Notifications OK'
          }
          href="/plant/dc"
          tone={d.fbr.rejected ? 'bg-danger-soft text-danger' : 'bg-info-soft text-info'}
        />
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Section title="Trucks by stage" icon={Timer}>
          <BarList
            label="Trucks inside by stage"
            empty="No trucks inside."
            rows={d.trucksInside.stages.map((s) => ({
              key: s.status,
              label: STAGE[s.status] ?? s.status,
              value: s.count,
              text: String(s.count),
              note: `longest ${mins(s.maxWaitMin)}`,
            }))}
          />
        </Section>
        <Section title="Longest waiting" icon={Gauge}>
          {d.trucksInside.longest.length ? (
            <ul className="divide-y text-sm">
              {d.trucksInside.longest.map((g) => (
                <li key={g.gpId} className="flex gap-3 py-2">
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{g.vehicleNo}</span>
                    <span className="block text-xs text-muted-foreground">
                      {STAGE[g.status] ?? g.status} · {g.customerName ?? '—'}
                    </span>
                  </span>
                  <Flag
                    tone={g.waitMin > 120 ? 'bad' : g.waitMin > 60 ? 'warn' : 'info'}
                    icon={Timer}
                  >
                    {mins(g.waitMin)}
                  </Flag>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No trucks inside.</p>
          )}
        </Section>
        <Section title="Dispatched today by product" icon={TrendingUp}>
          <BarList
            label="Dispatched today by product"
            empty="No invoices today."
            rows={disp.byProduct.map((p) => ({
              key: p.productCode,
              label: p.productCode,
              value: Number(p.tons),
              text: t(p.tons),
              note: `${p.invoices} inv`,
            }))}
          />
        </Section>
      </div>
      {(d.overridesToday.count > 0 || d.fbr.rejectedItems.length > 0) && (
        <div className="grid gap-6 xl:grid-cols-2">
          <Section title="Weight overrides today" icon={Scale}>
            <ul className="divide-y text-sm">
              {d.overridesToday.items.map((o) => (
                <li key={o.gpId} className="flex gap-3 py-2">
                  <span className="flex-1 font-medium">{o.vehicleNo}</span>
                  <span className="tabular-nums">
                    {o.varianceKg} kg ({o.variancePct}%)
                  </span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="FBR rejected" icon={AlertTriangle}>
            <ul className="divide-y text-sm">
              {d.fbr.rejectedItems.map((i) => (
                <li key={`${i.invoiceYear}-${i.invoiceNo}`} className="flex gap-3 py-2">
                  <span className="flex-1 truncate">
                    {i.invoiceNo} · {i.customerName ?? i.customerCode}
                  </span>
                  <span className="text-muted-foreground">{fmtDate(i.invoiceDate)}</span>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      )}
    </div>
  );
}

export function ManagementDashboard({ brnch }) {
  const q = useDash('management', brnch);
  if (!q.data) return <Loading q={q} />;
  const d = q.data;
  const disp = d.dispatch;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          icon={TrendingUp}
          label="Dispatch month to date"
          value={t(disp.tons)}
          hint={`Target to date ${t(disp.targetToDate)} (${pct(disp.pct)}) · month ${t(disp.monthTarget)}`}
          tone="bg-success-soft text-success"
        />
        <Kpi
          icon={Banknote}
          label="Collection month to date"
          value={fmtPKR(d.collection.amount)}
          hint={`${d.collection.receipts} receipts`}
          href="/reports"
        />
        <Kpi
          icon={Wallet}
          label="Receivables"
          value={fmtPKR(d.balances.receivables)}
          hint={`${d.balances.receivableCustomers} customers owe`}
          tone="bg-warning-soft text-warning"
        />
        <Kpi
          icon={Landmark}
          label="Advances held"
          value={fmtPKR(d.balances.advances)}
          hint={`${d.balances.advanceCustomers} customers in credit`}
          tone="bg-info-soft text-info"
        />
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Dispatch per day (tons)" icon={TrendingUp}>
          <DayBars data={disp.daily} format={t} label="Dispatch tons per day this month" />
        </Section>
        <Section title="Collection per day" icon={Banknote}>
          <DayBars
            data={d.collection.daily}
            format={(v) => fmtPKR(v)}
            label="Collection per day this month"
          />
        </Section>
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Section
          title="Ledger reconciliation"
          icon={Scale}
          className="xl:col-span-3"
          actions={
            <Link href="/accounts/ledger-recon" className="text-xs text-primary hover:underline">
              Open
            </Link>
          }
        >
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="Ledger reconciliation by branch">
            {d.ledgerRecon.map((r) => (
              <li key={r.brnch} className="flex items-center gap-3 text-sm">
                <span className="flex-1">
                  Branch .{r.brnch}
                  <span className="block text-xs text-muted-foreground">
                    {r.runDate ? `Last run ${fmtDate(r.runDate)}` : 'No run yet'}
                    {r.diffCount ? ` · ${r.diffCount} difference(s), ${fmtPKR(r.diffTotal)}` : ''}
                  </span>
                </span>
                <ReconFlag status={r.status} />
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Dispatch by product" icon={TrendingUp}>
          <BarList
            label="Dispatch month to date by product"
            empty="No invoices this month."
            rows={disp.byProduct.map((p) => ({
              key: p.productCode,
              label: p.productCode,
              value: Number(p.tons),
              text: t(p.tons),
            }))}
          />
        </Section>
        <Section title="Dispatch by zone vs target" icon={Gauge}>
          <BarList
            label="Dispatch month to date by zone against the month target"
            empty="No invoices this month."
            rows={disp.byZone.map((z) => ({
              key: z.zoneCode ?? '-',
              label: z.zoneName ?? z.zoneCode ?? 'No zone',
              value: Number(z.tons),
              text: t(z.tons),
              target: z.target ? Number(z.target) : null,
              note: z.pct !== null ? pct(z.pct) : undefined,
            }))}
          />
        </Section>
        <Section title="Top customers this month" icon={Users}>
          {d.topCustomers.length ? (
            <ol className="divide-y text-sm">
              {d.topCustomers.map((c, i) => (
                <li key={`${c.brnch}-${c.customerCode}`} className="flex gap-3 py-2">
                  <span className="w-5 text-muted-foreground">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate">
                    {c.customerName ?? c.customerCode}
                  </span>
                  <span className="tabular-nums">{t(c.tons)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">No invoices this month.</p>
          )}
        </Section>
      </div>
    </div>
  );
}
