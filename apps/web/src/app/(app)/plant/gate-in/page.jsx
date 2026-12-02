'use client';

// Plant › Gate-in (PRD 4.9, TASKS P3-04): scan the DO or permit QR (USB scanner types into the
// field and presses Enter) or look it up by number (gate.manual_lookup + reason), plan bags/tons per
// DO or permit area, vehicle + driver + transporter + bilty, then issue the gate pass and the DC
// (DO route) or delivery memos (permit route, one per area) (BR-GATE-01…06).
import { useQuery } from '@tanstack/react-query';
import { DoorOpen, Loader2, QrCode, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { QR_REASONS, offlineQrCheck } from '@dcl/shared';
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
import { CameraScan } from '@/components/plant/camera-scan';
import { OfflineBanner } from '@/components/plant/offline-banner';
import { api } from '@/lib/api';
import { cachedDocs, isOffline, queueEvent } from '@/lib/offline';
import { fmtQty } from '@/lib/format';
import { useSession } from '@/lib/session';

const REASON_TEXT = {
  ON_HOLD: 'on hold',
  OLD_VERSION: 'old print',
  BAD_SIGNATURE: 'forged?',
  WRONG_BRANCH: 'other plant',
  NOT_OPEN: 'closed',
  UNKNOWN: 'not found',
};
const blankDriver = { cnic: '', name: '', mobile: '' };

export default function GateInPage() {
  const s = useSession();
  const [scanText, setScanText] = useState('');
  const [docs, setDocs] = useState([]); // cards + plannedBags/plannedTon
  const [packingType, setPackingType] = useState('BAG');
  const [vehicleNo, setVehicleNo] = useState('');
  const [driver, setDriver] = useState(blankDriver);
  const [transpCode, setTranspCode] = useState('');
  const [biltyNo, setBiltyNo] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupNo, setLookupNo] = useState('');
  const [lookupType, setLookupType] = useState('DO');
  const [done, setDone] = useState(null);
  const lookups = useQuery({
    queryKey: ['lookups', 'transporters', s.branch],
    queryFn: () => api('/lookups?types=transporters'),
  });

  const route = docs[0]?.docType ?? null;
  const addCard = (card) => {
    // BR-GATE-03: DOs and permits never share a truck
    if (route && card.docType !== route) {
      setError({ message: 'A truck carries either DOs or permit areas, not both (BR-GATE-03).' });
      return;
    }
    if (card.docType === 'PMT') {
      const open = (card.areas ?? []).filter((a) => Number(a.remainingTon) > 0);
      const fresh = open.filter(
        (a) => !docs.some((d) => d.permitNo === card.permitNo && d.lnkno === a.lnkno),
      );
      if (!open.length) {
        setError({ message: `Permit ${card.permitNo} has nothing left to dispatch` });
        return;
      }
      if (!fresh.length) {
        toast.info(`Permit ${card.permitNo} is already on this truck`);
        return;
      }
      setDocs((x) => [
        ...x,
        ...fresh.map((a) => ({
          ...card,
          key: `${card.permitNo}|${a.lnkno}`,
          lnkno: a.lnkno,
          destName: `${a.areaDoc ?? ''} ${a.areaName ?? ''}`.trim(),
          remainingTon: a.remainingTon,
          plannedBags: '',
          plannedTon: '',
        })),
      ]);
      toast.success(
        `Permit ${card.permitNo} added: ${fresh.length} area${fresh.length > 1 ? 's' : ''}. Plan only the areas on this truck.`,
      );
      return;
    }
    if (docs.some((d) => d.docNo === card.docNo)) {
      toast.info(`DO ${card.doNo} is already on this truck`);
      return;
    }
    setDocs((x) => [...x, { ...card, key: card.docNo, plannedBags: '', plannedTon: '' }]);
    toast.success(`DO ${card.doNo} added: ${fmtQty(card.remainingTon)} t left`);
  };
  const docLabel = (d) => (d.docType === 'PMT' ? `Permit ${d.permitNo}` : `DO ${d.doNo}`);
  const scan = (e) => {
    e.preventDefault();
    checkQr(scanText);
  };
  /** USB scanner / typed text or the camera (P3-10): the same server check, offline fallback */
  const checkQr = async (raw) => {
    const text = raw.trim();
    if (!text) return;
    setBusy('scan');
    setError(null);
    try {
      addCard(await api('/plant/scan', { method: 'POST', body: { qr: text } }));
      setScanText('');
    } catch (err) {
      if (isOffline(err)) {
        // BR-OFF-02: check the signed QR against the cached open documents
        const cache = await cachedDocs(s.branch);
        const r = offlineQrCheck(text, cache?.entries ?? [], s.branch);
        if (r.ok) {
          if (r.entry.docType === 'PMT') addCard({ ...r.entry, permitNo: r.entry.docNo });
          else {
            const [doType, doNo] = r.entry.docNo.split('-');
            addCard({ ...r.entry, doType, doNo });
          }
          setScanText('');
          toast.info('Offline: checked against the cached documents');
        } else setError({ message: `${QR_REASONS[r.reason]} (offline check)` });
        return;
      }
      const reason = err.data?.reason;
      setError(
        reason ? { ...err, message: `${err.message} (${REASON_TEXT[reason] ?? reason})` } : err,
      );
    } finally {
      setBusy(null);
    }
  };
  const lookup = async (reason) => {
    const r = await api('/plant/lookup', {
      method: 'POST',
      body: { docType: lookupType, docNo: lookupNo.trim(), reason },
    });
    if (!r.items.length)
      throw new Error(`No ${lookupType === 'DO' ? 'DO' : 'permit'} ${lookupNo} in this plant`);
    for (const c of r.items) addCard(c);
    setLookupNo('');
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy('in');
    setError(null);
    const clientId = crypto.randomUUID();
    // a permit area left empty is not on this truck
    const onTruck = docs.filter((d) =>
      route !== 'PMT'
        ? true
        : packingType === 'BAG'
          ? Number(d.plannedBags) > 0
          : Number(d.plannedTon) > 0,
    );
    const qty = (d) =>
      packingType === 'BAG'
        ? { plannedBags: Number(d.plannedBags) }
        : { plannedTon: String(d.plannedTon).trim() };
    const body = {
      route: route ?? 'DO',
      packingType,
      vehicleNo,
      driver,
      transpCode,
      ...(biltyNo.trim() ? { biltyNo: biltyNo.trim() } : {}),
      docs: onTruck.map((d) =>
        route === 'PMT'
          ? { permitNo: d.permitNo, lnkno: d.lnkno, ...qty(d) }
          : { doType: d.doType, doNo: d.doNo, ...qty(d) },
      ),
    };
    if (!body.docs.length) {
      setBusy(null);
      setError({ message: 'Enter the quantity of at least one permit area' });
      return;
    }
    const reset = () => {
      setDocs([]);
      setVehicleNo('');
      setDriver(blankDriver);
      setBiltyNo('');
    };
    try {
      const gp = await api('/plant/gate-passes', {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: { ...body, clientId },
      });
      setDone(gp);
      reset();
      toast.success(
        gp.route === 'PMT'
          ? `Gate pass ${gp.gpId} · delivery memo ${gp.lines.map((l) => l.dmNo).join(', ')} issued`
          : `Gate pass ${gp.gpId} · DC ${gp.dcNo} issued`,
      );
    } catch (err) {
      if (isOffline(err)) {
        // BR-OFF-03: saved here; the DC number comes when the event syncs
        await queueEvent('GATE_IN', body, clientId);
        setDone({ offline: true, clientId, vehicleNo, plannedKg: planned * 1000 });
        reset();
        toast.warning('Offline: gate-in saved on this tablet; the DC number comes after sync');
      } else setError(err);
    } finally {
      setBusy(null);
    }
  };
  const planned = docs.reduce(
    (t, d) =>
      t + (packingType === 'BAG' ? (Number(d.plannedBags) || 0) / 20 : Number(d.plannedTon) || 0),
    0,
  );

  return (
    <>
      <PageHeader
        icon={DoorOpen}
        title="Gate-in"
        subtitle="Scan the DO or permit, plan the load, record the truck and driver. The gate pass and DC (or delivery memo) are issued here."
        crumbs={[{ label: 'Plant' }, { label: 'Gate-in' }]}
      />
      <OfflineBanner />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <Section title="1. Documents">
            <form onSubmit={scan} className="flex flex-wrap items-end gap-2">
              <div className="min-w-64 flex-1 space-y-1.5">
                <Label htmlFor="gi-scan">Scan the DO or permit QR (or paste it)</Label>
                <Input
                  id="gi-scan"
                  value={scanText}
                  onChange={(e) => setScanText(e.target.value)}
                  placeholder="DCL|DO|1|…"
                />
              </div>
              <Button type="submit" disabled={busy === 'scan'}>
                {busy === 'scan' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <QrCode className="size-4" />
                )}{' '}
                Check
              </Button>
              <CameraScan
                onResult={checkQr}
                disabled={busy === 'scan'}
                label="Scan the DO or permit QR with the camera"
              />
              {s.can('gate.manual_lookup') && (
                <div className="flex items-end gap-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="gi-type">Document</Label>
                    <Select value={lookupType} onValueChange={setLookupType}>
                      <SelectTrigger id="gi-type" className="w-28">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="DO">DO</SelectItem>
                        <SelectItem value="PMT">Permit</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gi-no">
                      {lookupType === 'DO' ? 'DO number' : 'Permit number'}
                    </Label>
                    <Input
                      id="gi-no"
                      className="w-40"
                      value={lookupNo}
                      onChange={(e) => setLookupNo(e.target.value)}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!lookupNo.trim()}
                    onClick={() => setLookupOpen(true)}
                  >
                    <Search className="size-4" /> Find without QR
                  </Button>
                </div>
              )}
            </form>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2">{route === 'PMT' ? 'Permit' : 'DO'}</th>
                    <th>Customer</th>
                    <th>Product · {route === 'PMT' ? 'area' : 'destination'}</th>
                    <th className="text-right">Left (t)</th>
                    <th className="w-36">{packingType === 'BAG' ? 'Bags' : 'Tons'}</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d, i) => (
                    <tr key={d.key} className="border-b">
                      <td className="py-2 font-mono">
                        {d.docType === 'PMT' ? d.permitNo : `${d.doType} ${d.doNo}`}
                      </td>
                      <td>
                        {d.customerCode} {d.customerName ?? ''}
                      </td>
                      <td>
                        {d.productCode} · {d.destName ?? '—'}
                      </td>
                      <td className="text-right tabular-nums">{fmtQty(d.remainingTon)}</td>
                      <td>
                        <Input
                          aria-label={`Planned ${packingType === 'BAG' ? 'bags' : 'tons'} for ${docLabel(d)}${d.docType === 'PMT' ? ` ${d.destName}` : ''}`}
                          inputMode="decimal"
                          value={packingType === 'BAG' ? d.plannedBags : d.plannedTon}
                          onChange={(e) =>
                            setDocs((x) =>
                              x.map((y, j) =>
                                j === i
                                  ? {
                                      ...y,
                                      [packingType === 'BAG' ? 'plannedBags' : 'plannedTon']:
                                        e.target.value,
                                    }
                                  : y,
                              ),
                            )
                          }
                        />
                      </td>
                      <td>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Remove ${docLabel(d)}${d.docType === 'PMT' ? ` ${d.destName}` : ''}`}
                          onClick={() => setDocs((x) => x.filter((_, j) => j !== i))}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {!docs.length && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-muted-foreground">
                        No document yet. Scan the DO or permit print the driver brought.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title="2. Truck and driver">
            <form
              id="gate-in"
              onSubmit={submit}
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              <div className="space-y-1.5">
                <Label htmlFor="gi-pack">Packing</Label>
                <Select value={packingType} onValueChange={setPackingType}>
                  <SelectTrigger id="gi-pack">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BAG">Bags</SelectItem>
                    <SelectItem value="BULK">Bulker (tons)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gi-veh">Vehicle no</Label>
                <Input
                  id="gi-veh"
                  value={vehicleNo}
                  onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gi-tr">Transporter</Label>
                <Select value={transpCode} onValueChange={setTranspCode}>
                  <SelectTrigger id="gi-tr">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    {(lookups.data?.transporters ?? [])
                      .filter((x) => x.active)
                      .map((x) => (
                        <SelectItem key={x.value} value={x.value}>
                          {x.label}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gi-cnic">Driver CNIC</Label>
                <Input
                  id="gi-cnic"
                  inputMode="numeric"
                  placeholder="42101-1234567-1"
                  value={driver.cnic}
                  onChange={(e) => setDriver({ ...driver, cnic: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gi-dn">Driver name</Label>
                <Input
                  id="gi-dn"
                  value={driver.name}
                  onChange={(e) => setDriver({ ...driver, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gi-dm">Driver mobile</Label>
                <Input
                  id="gi-dm"
                  inputMode="tel"
                  placeholder="03XXXXXXXXX"
                  value={driver.mobile}
                  onChange={(e) => setDriver({ ...driver, mobile: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gi-bilty">Bilty no</Label>
                <Input id="gi-bilty" value={biltyNo} onChange={(e) => setBiltyNo(e.target.value)} />
              </div>
            </form>
          </Section>
        </div>

        <aside className="space-y-4">
          <Section title="Gate pass" className="xl:sticky xl:top-20">
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">
                  {route === 'PMT' ? 'Permit areas' : 'DOs'}
                </dt>
                <dd>{docs.length}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Planned</dt>
                <dd className="tabular-nums">{fmtQty(planned)} t</dd>
              </div>
            </dl>
            <ProblemAlert error={error} className="mt-3" />
            <Button
              type="submit"
              form="gate-in"
              className="mt-4 w-full"
              disabled={!docs.length || busy === 'in'}
            >
              {busy === 'in' && <Loader2 className="size-4 animate-spin" />} Issue gate pass and{' '}
              {route === 'PMT' ? 'delivery memo' : 'DC'}
            </Button>
            {done && (
              <div className="mt-4 rounded-md border bg-success/10 p-3 text-sm">
                <div className="font-medium">
                  {done.offline ? (
                    <>
                      Saved offline · ref {done.clientId.slice(0, 8)}{' '}
                      <StatusBadge tone="warning">waiting to sync</StatusBadge>
                    </>
                  ) : (
                    <>
                      Gate pass {done.gpId} ·{' '}
                      {done.route === 'PMT'
                        ? `DM ${done.lines.map((l) => l.dmNo).join(', ')}`
                        : `DC ${done.dcNo}`}{' '}
                      <StatusBadge tone="success">{done.status.toLowerCase()}</StatusBadge>
                    </>
                  )}
                </div>
                <div className="text-muted-foreground">
                  {done.vehicleNo} · {fmtQty(done.plannedKg / 1000)} t planned. Send the truck to
                  the weighbridge.
                </div>
                <Link
                  href="/plant/queue"
                  className="mt-2 inline-block text-primary hover:underline"
                >
                  Plant queue
                </Link>
              </div>
            )}
          </Section>
        </aside>
      </div>
      <ReasonDialog
        open={lookupOpen}
        onOpenChange={setLookupOpen}
        title={`Find ${lookupType === 'DO' ? 'DO' : 'permit'} ${lookupNo} without its QR`}
        description="Allowed when the print cannot be scanned. The reason is recorded in the audit log."
        confirmLabel="Find"
        onConfirm={lookup}
      />
    </>
  );
}
