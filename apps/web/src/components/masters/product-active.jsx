'use client';

// Product codes of the branch with an Active switch (feedback 4 Dec 2026): only active products
// are offered on new SRFs, permits, prices and incentives. Active = latest period open (STATUS O).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { ProblemAlert } from '@/components/common/page';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

export function ProductActive() {
  const s = useSession();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(null);
  const list = useQuery({
    queryKey: ['products', s.branch],
    queryFn: () => api('/products'),
  });
  const canEdit = s.can('masters.update');
  const toggle = async (p, on) => {
    setBusy(p.value);
    try {
      await api(`/products/${encodeURIComponent(p.value)}/${on ? 'activate' : 'deactivate'}`, {
        method: 'POST',
        body: {},
      });
      toast.success(`${p.value} ${on ? 'activated' : 'deactivated'}`);
      await qc.invalidateQueries({ queryKey: ['products'] });
      await qc.invalidateQueries({ queryKey: ['lookups'] });
    } catch (e) {
      toast.error(e?.detail ?? e?.message ?? 'Could not change the product');
    } finally {
      setBusy(null);
    }
  };
  const items = list.data?.items ?? [];
  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground">
        Only active products can be picked on new documents. Existing documents keep their product.
      </p>
      <ProblemAlert error={list.error} className="mb-3" />
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((p) => (
          <label
            key={p.value}
            className="flex items-center justify-between gap-3 rounded-md border px-3 py-2"
          >
            <span className="min-w-0">
              <span className="font-mono text-sm font-medium">{p.value}</span>{' '}
              <span className="truncate text-sm text-muted-foreground">{p.label}</span>
            </span>
            <Switch
              aria-label={`Active ${p.value}`}
              checked={p.active}
              disabled={!canEdit || busy === p.value}
              onCheckedChange={(v) => toggle(p, v)}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
