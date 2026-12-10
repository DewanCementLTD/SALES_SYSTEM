'use client';

// Accounts › Tax certificates (BR-TWH-01): DCL's own income tax / sales tax (exemption)
// certificates. They cover ALL customers of the branch: while one is in effect on a BRV date no
// customer may keep that tax back (the BRV field is closed). A wrong certificate is cancelled.
import { TAX_KINDS, zTaxExemptCert } from '@dcl/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, BadgeCheck, Loader2, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ReasonDialog } from '@/components/common/dialogs';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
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
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { qk } from '@/lib/query-keys';
import { useSession } from '@/lib/session';

const EMPTY = { taxKind: 'IT', certNo: '', validFrom: '', validTo: '', remarks: '' };

export default function TaxCertificatesPage() {
  const s = useSession();
  const qc = useQueryClient();
  const brnch = s.branch;
  const key = qk.taxCerts(brnch);
  const q = useQuery({ queryKey: key, queryFn: () => api(`/tax-certs/${brnch}`) });
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const canEdit = s.can('note.create');
  const set = (k) => (e) => setForm({ ...form, [k]: e?.target ? e.target.value : e });
  const refresh = () => qc.invalidateQueries({ queryKey: ['tax-certs'] });

  const add = async (e) => {
    e.preventDefault();
    setError(null);
    const v = zTaxExemptCert.safeParse({ ...form, remarks: form.remarks.trim() || null });
    if (!v.success) {
      setErrors(Object.fromEntries(v.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await api(`/tax-certs/${brnch}`, { method: 'POST', body: v.data });
      toast.success('Certificate added');
      setForm(EMPTY);
      await refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const err = (k) => (errors[k] ? <p className="text-xs text-danger">{errors[k]}</p> : null);
  const inEffect = q.data?.inEffect ?? {};
  const items = q.data?.items ?? [];

  return (
    <>
      <PageHeader
        icon={BadgeCheck}
        title="Tax certificates"
        subtitle="DCL's income tax and sales tax certificates. While one is in effect, no customer keeps that tax back on a BRV."
        crumbs={[{ label: 'Accounts' }, { label: 'Tax certificates' }]}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.entries(TAX_KINDS).map(([k, label]) => (
          <div key={k} className="rounded-lg border bg-card p-4 text-sm">
            <div className="text-xs text-muted-foreground">{label} certificate today</div>
            {inEffect[k] ? (
              <div className="mt-1 font-medium text-success">
                {inEffect[k].certNo} · until {fmtDate(inEffect[k].validTo)} — customers pay in full
              </div>
            ) : (
              <div className="mt-1 font-medium">
                None — customers may keep {label.toLowerCase()} back on the BRV
              </div>
            )}
          </div>
        ))}
      </div>

      {canEdit && (
        <Section title="Add a certificate" className="mt-4">
          <form onSubmit={add} noValidate className="space-y-3">
            <ProblemAlert error={error} />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="tec-kind">Tax</Label>
                <Select value={form.taxKind} onValueChange={set('taxKind')}>
                  <SelectTrigger id="tec-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(TAX_KINDS).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tec-no">Certificate no.</Label>
                <Input id="tec-no" maxLength={60} value={form.certNo} onChange={set('certNo')} />
                {err('certNo')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tec-from">Valid from</Label>
                <Input
                  id="tec-from"
                  type="date"
                  value={form.validFrom}
                  onChange={set('validFrom')}
                />
                {err('validFrom')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tec-to">Valid to</Label>
                <Input id="tec-to" type="date" value={form.validTo} onChange={set('validTo')} />
                {err('validTo')}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tec-rem">Remarks</Label>
              <Input id="tec-rem" maxLength={400} value={form.remarks} onChange={set('remarks')} />
            </div>
            <div className="flex justify-end">
              <Button type="submit" disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                Add certificate
              </Button>
            </div>
          </form>
        </Section>
      )}

      <Section title="All certificates" className="mt-4">
        <ProblemAlert error={q.error} className="mb-3" />
        {q.isLoading ? (
          <Loader2 className="mx-auto size-6 animate-spin" aria-label="Loading" />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No certificates recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-2">Tax</th>
                  <th className="py-2 pr-2">Certificate</th>
                  <th className="py-2 pr-2">Valid from</th>
                  <th className="py-2 pr-2">Valid to</th>
                  <th className="py-2 pr-2">Status</th>
                  <th className="py-2 pr-2">Remarks</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.certId} className="border-b last:border-0">
                    <td className="py-2 pr-2">{TAX_KINDS[c.taxKind]}</td>
                    <td className="py-2 pr-2 font-mono">{c.certNo}</td>
                    <td className="py-2 pr-2">{fmtDate(c.validFrom)}</td>
                    <td className="py-2 pr-2">{fmtDate(c.validTo)}</td>
                    <td className="py-2 pr-2">
                      <StatusBadge tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>
                        {c.status.toLowerCase()}
                      </StatusBadge>
                    </td>
                    <td className="py-2 pr-2 text-muted-foreground">
                      {c.cancelReason ? `cancelled: ${c.cancelReason}` : (c.remarks ?? '')}
                    </td>
                    <td className="py-2 text-right">
                      {canEdit && c.status === 'ACTIVE' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setCancelling(c)}
                          aria-label={`Cancel certificate ${c.certNo}`}
                        >
                          <Ban className="size-4" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <ReasonDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Cancel certificate ${cancelling?.certNo ?? ''}`}
        description="The certificate stays on record as cancelled."
        confirmLabel="Cancel certificate"
        destructive
        onConfirm={async (reason) => {
          await api(`/tax-certs/${cancelling.certId}/cancel`, { method: 'POST', body: { reason } });
          toast.success('Certificate cancelled');
          await refresh();
        }}
      />
    </>
  );
}
