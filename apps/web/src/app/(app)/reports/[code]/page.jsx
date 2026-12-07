'use client';

// One report (PRD 4.18): parameters (date range, customer, branch or all branches) in the URL,
// Run → on-screen grid; PDF / Excel → background job, opened when ready.
import { useQuery } from '@tanstack/react-query';
import { BarChart3, FileSpreadsheet, FileText, Loader2, Play } from 'lucide-react';
import { useParams } from 'next/navigation';
import { parseAsString, useQueryStates } from 'nuqs';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { businessDate } from '@dcl/shared';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { CustomerPicker } from '@/components/customers/customer-picker';
import { ReportGrid } from '@/components/reports/report-grid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { api, qs } from '@/lib/api';
import { ShareButtons } from '@/components/share/share-buttons';
import { renderReport, renderReportFile } from '@/lib/report-job';
import { useSession } from '@/lib/session';

const monthStart = () => `${businessDate(new Date()).slice(0, 8)}01`;

export default function ReportPage() {
  const { code } = useParams();
  const s = useSession();
  const list = useQuery({ queryKey: ['reports', 'list'], queryFn: () => api('/reports') });
  const def = list.data?.items.find((r) => r.code === code);
  const [p, setP] = useQueryStates({
    from: parseAsString.withDefault(monthStart()),
    to: parseAsString.withDefault(businessDate(new Date())),
    asOf: parseAsString.withDefault(businessDate(new Date())),
    customer: parseAsString.withDefault(''),
    customerFrom: parseAsString.withDefault(''),
    customerTo: parseAsString.withDefault(''),
    brnch: parseAsString.withDefault(''),
  });
  const form = def?.form ?? [];
  const [run, setRun] = useState(null); // params of the last run
  const [customer, setCustomer] = useState(p.customer ? { customerCode: p.customer } : null);
  const [busy, setBusy] = useState(null);
  const params = {
    ...(form.includes('asOf') ? { asOf: p.asOf } : { from: p.from, to: p.to }),
    ...(p.customer ? { customer: p.customer } : {}),
    ...(p.brnch ? { brnch: p.brnch } : {}),
    ...(form.includes('customerRange') && p.customerFrom ? { customerFrom: p.customerFrom } : {}),
    ...(form.includes('customerRange') && p.customerTo ? { customerTo: p.customerTo } : {}),
  };
  const doc = useQuery({
    queryKey: ['reports', code, run],
    queryFn: () => api(`/reports/${code}${qs(run)}`),
    enabled: !!run,
  });
  // share = the PDF of the last run (exactly what is on screen, spec 10.4), rendered once per run
  const shared = useRef({ key: null, attId: null });
  const sharedFile = async () => {
    const key = JSON.stringify(run);
    if (shared.current.key !== key || !shared.current.attId) {
      shared.current = { key, attId: await renderReportFile(code, 'pdf', run) };
    }
    return shared.current.attId;
  };
  const exportAs = async (format) => {
    setBusy(format);
    try {
      await renderReport(code, format, params);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        icon={BarChart3}
        title={def ? `${code.toUpperCase()} ${def.title}` : code.toUpperCase()}
        subtitle={def ? `Grouped by ${def.groupBy}` : ''}
        crumbs={[{ label: 'Reports', href: '/reports' }, { label: code.toUpperCase() }]}
        actions={
          def?.canExport && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => exportAs('pdf')} disabled={!!busy}>
                {busy === 'pdf' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <FileText className="size-4" />
                )}{' '}
                PDF
              </Button>
              <Button variant="outline" onClick={() => exportAs('xlsx')} disabled={!!busy}>
                {busy === 'xlsx' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="size-4" />
                )}{' '}
                Excel
              </Button>
              {s.can('report.share') && (
                <ShareButtons
                  className="contents"
                  getFile={sharedFile}
                  customerCode={run?.customer ?? null}
                  disabled={!run || !doc.data}
                />
              )}
            </div>
          )
        }
      />
      <Section className="mb-4">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setRun({ ...params });
          }}
        >
          {form.includes('range') && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="rp-from">From</Label>
                <Input
                  id="rp-from"
                  type="date"
                  value={p.from}
                  onChange={(e) => setP({ from: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rp-to">To</Label>
                <Input
                  id="rp-to"
                  type="date"
                  value={p.to}
                  onChange={(e) => setP({ to: e.target.value })}
                />
              </div>
            </>
          )}
          {form.includes('asOf') && (
            <div className="space-y-1.5">
              <Label htmlFor="rp-asof">As on</Label>
              <Input
                id="rp-asof"
                type="date"
                value={p.asOf}
                onChange={(e) => setP({ asOf: e.target.value })}
              />
            </div>
          )}
          {form.includes('customer') && (
            <div className="w-80 space-y-1.5">
              <Label htmlFor="rp-cust">Customer (empty = all)</Label>
              <div className="flex gap-1">
                <CustomerPicker
                  id="rp-cust"
                  brnch={s.branch}
                  value={customer}
                  onChange={(c) => {
                    setCustomer(c);
                    setP({ customer: c?.customerCode ?? '' });
                  }}
                />
                {customer && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setCustomer(null);
                      setP({ customer: '' });
                    }}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>
          )}
          {form.includes('customerRange') && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="rp-cf">Customer from</Label>
                <CustomerPicker
                  id="rp-cf"
                  label="Customer from"
                  brnch={s.branch}
                  className="w-64"
                  value={p.customerFrom ? { customerCode: p.customerFrom } : null}
                  placeholder="First customer"
                  clearLabel="First customer (no limit)"
                  onChange={(c) => setP({ customerFrom: c?.customerCode ?? '' })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rp-ct">Customer to</Label>
                <CustomerPicker
                  id="rp-ct"
                  label="Customer to"
                  brnch={s.branch}
                  className="w-64"
                  value={p.customerTo ? { customerCode: p.customerTo } : null}
                  placeholder="Last customer"
                  clearLabel="Last customer (no limit)"
                  onChange={(c) => setP({ customerTo: c?.customerCode ?? '' })}
                />
              </div>
            </>
          )}
          {list.data?.canMerge && (
            <div className="space-y-1.5">
              <Label htmlFor="rp-br">Branch</Label>
              <Select
                value={p.brnch || 'mine'}
                onValueChange={(v) => setP({ brnch: v === 'mine' ? '' : v })}
              >
                <SelectTrigger id="rp-br" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="mine">{s.currentBranch?.name ?? 'This branch'}</SelectItem>
                  <SelectItem value="all">All branches</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <Button type="submit" disabled={doc.isFetching}>
            {doc.isFetching ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Play className="size-4" />
            )}{' '}
            Run
          </Button>
        </form>
      </Section>
      <ProblemAlert error={list.error ?? doc.error} className="mb-3" />
      {doc.data && (
        <Section title={doc.data.paramText}>
          <ReportGrid doc={doc.data} />
        </Section>
      )}
    </>
  );
}
