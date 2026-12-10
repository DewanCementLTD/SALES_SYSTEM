'use client';

// Tax certificates of a customer (BR-TWH-01): while a certificate is in effect the customer pays in
// full; without one it pays the amount less the tax it withholds (entered on the BRV).
import { TAX_KINDS, zCustomerTaxCert } from '@dcl/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Loader2, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ReasonDialog } from '@/components/common/dialogs';
import { ProblemAlert, StatusBadge } from '@/components/common/page';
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

const EMPTY = { taxKind: 'IT', certNo: '', validFrom: '', validTo: '', remarks: '' };

/** @param {{ c: { brnch: number, customerCode: string }, canEdit: boolean }} p */
export function TaxCertsTab({ c, canEdit }) {
  const qc = useQueryClient();
  const key = qk.taxCerts(c.brnch, c.customerCode);
  const q = useQuery({
    queryKey: key,
    queryFn: () => api(`/customers/${c.brnch}/${encodeURIComponent(c.customerCode)}/tax-certs`),
  });
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e?.target ? e.target.value : e });

  const add = async (e) => {
    e.preventDefault();
    setError(null);
    const body = { ...form, remarks: form.remarks.trim() || null };
    const v = zCustomerTaxCert.safeParse(body);
    if (!v.success) {
      setErrors(Object.fromEntries(v.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await api(`/customers/${c.brnch}/${encodeURIComponent(c.customerCode)}/tax-certs`, {
        method: 'POST',
        body: v.data,
      });
      toast.success('Certificate added');
      setForm(EMPTY);
      await qc.invalidateQueries({ queryKey: key });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const inEffect = q.data?.inEffect ?? {};
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.entries(TAX_KINDS).map(([k, label]) => (
          <div key={k} className="rounded-lg border p-3 text-sm">
            <div className="text-xs text-muted-foreground">{label} certificate today</div>
            {inEffect[k] ? (
              <div className="font-medium text-success">
                {inEffect[k].certNo} · until {fmtDate(inEffect[k].validTo)} — pays in full
              </div>
            ) : (
              <div className="font-medium text-warning">None — pays the amount less the tax</div>
            )}
          </div>
        ))}
      </div>

      {q.isLoading ? (
        <Loader2 className="size-5 animate-spin" aria-label="Loading" />
      ) : (q.data?.items ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">No tax certificates recorded.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3">Kind</th>
                <th className="py-2 pr-3">Certificate no.</th>
                <th className="py-2 pr-3">Valid from</th>
                <th className="py-2 pr-3">Valid to</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Remarks</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((x) => (
                <tr key={x.certId} className="border-b last:border-0">
                  <td className="py-2 pr-3">{TAX_KINDS[x.taxKind]}</td>
                  <td className="py-2 pr-3 font-mono">{x.certNo}</td>
                  <td className="py-2 pr-3">{fmtDate(x.validFrom)}</td>
                  <td className="py-2 pr-3">{fmtDate(x.validTo)}</td>
                  <td className="py-2 pr-3">
                    <StatusBadge tone={x.status === 'ACTIVE' ? 'success' : 'neutral'}>
                      {x.status.toLowerCase()}
                    </StatusBadge>
                  </td>
                  <td className="py-2 pr-3 text-muted-foreground">
                    {x.cancelReason ?? x.remarks ?? ''}
                  </td>
                  <td className="py-2 text-right">
                    {canEdit && x.status === 'ACTIVE' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger"
                        onClick={() => setCancelling(x)}
                      >
                        <Ban className="size-4" /> Cancel
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canEdit && (
        <form onSubmit={add} noValidate className="space-y-3 rounded-lg border bg-muted/30 p-3">
          <h3 className="text-sm font-semibold text-heading">Add a certificate</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="tc-kind">Kind</Label>
              <Select value={form.taxKind} onValueChange={set('taxKind')}>
                <SelectTrigger id="tc-kind" className="w-full">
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
            {[
              ['certNo', 'Certificate no.', 'text'],
              ['validFrom', 'Valid from', 'date'],
              ['validTo', 'Valid to', 'date'],
            ].map(([k, label, type]) => (
              <div key={k} className="space-y-1.5">
                <Label htmlFor={`tc-${k}`}>{label}</Label>
                <Input
                  id={`tc-${k}`}
                  type={type}
                  value={form[k]}
                  onChange={set(k)}
                  aria-invalid={!!errors[k] || undefined}
                />
                {errors[k] && <p className="text-xs text-danger">{errors[k]}</p>}
              </div>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tc-remarks">Remarks</Label>
            <Input id="tc-remarks" value={form.remarks} onChange={set('remarks')} />
          </div>
          <ProblemAlert error={error} />
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            Add certificate
          </Button>
        </form>
      )}

      <ReasonDialog
        open={!!cancelling}
        onOpenChange={(v) => !v && setCancelling(null)}
        title={`Cancel certificate ${cancelling?.certNo ?? ''}`}
        description="The certificate stays on record as cancelled."
        confirmLabel="Cancel certificate"
        destructive
        onConfirm={async (reason) => {
          await api(`/tax-certs/${cancelling.certId}/cancel`, { method: 'POST', body: { reason } });
          toast.success('Certificate cancelled');
          await qc.invalidateQueries({ queryKey: key });
        }}
      />
    </div>
  );
}
