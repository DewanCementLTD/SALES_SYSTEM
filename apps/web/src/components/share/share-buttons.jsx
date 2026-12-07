'use client';

// Email · WhatsApp · Share PDF buttons (REQUIREMENTS_SPEC 10.4, TASKS P5-08). `getFile` returns the
// id of the stored PDF to share (a fresh print, or the report rendered with the filters on screen),
// so what goes out is exactly what the user sees. Email is sent by the API from the user's own
// mail account; WhatsApp opens the customer's chat with the message and a 7-day link already
// typed in (the user presses Send); Share PDF hands the file to the Windows share panel.
import { Loader2, Mail, MessageCircle, Share2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { ProblemAlert } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';

const list = (s) =>
  String(s ?? '')
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * @param {{ getFile: () => Promise<number|null>, customerCode?: string|null,
 *   disabled?: boolean, size?: string, className?: string }} props
 */
export function ShareButtons({ getFile, customerCode, disabled, className }) {
  const [busy, setBusy] = useState(null);
  const [mode, setMode] = useState(null); // 'email' | 'wa'
  const [prep, setPrep] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({});

  const start = async (m) => {
    setBusy(m);
    setError(null);
    try {
      const attId = await getFile();
      if (!attId) return;
      if (m === 'file') {
        await shareFile(attId);
        return;
      }
      const p = await api(
        `/share/prepare?attId=${attId}${customerCode ? `&customerCode=${encodeURIComponent(customerCode)}` : ''}`,
      );
      setPrep(p);
      setForm(
        m === 'email'
          ? {
              to: p.email.to.join(', '),
              cc: '',
              bcc: '',
              subject: p.email.subject,
              body: p.email.body,
            }
          : { phone: p.whatsapp.phone ?? '', message: p.whatsapp.message },
      );
      setMode(m);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const shareFile = async (attId) => {
    const res = await fetch(`/api/v1/files/${attId}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('The PDF could not be loaded');
    const name =
      /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
      'document.pdf';
    const file = new File([await res.blob()], name, { type: 'application/pdf' });
    if (!navigator.canShare?.({ files: [file] })) {
      toast.warning('This browser cannot open the share panel. Use Email or WhatsApp instead.');
      return;
    }
    try {
      await navigator.share({ files: [file], title: name });
    } catch (e) {
      if (e?.name === 'AbortError') return; // closed without choosing an app
      throw e;
    }
    await api('/share/file', {
      method: 'POST',
      body: { attId, ...(customerCode ? { customerCode } : {}) },
    });
  };

  const sendEmail = async () => {
    setBusy('send');
    setError(null);
    try {
      const r = await api('/share/email', {
        method: 'POST',
        body: {
          attId: prep.attId,
          ...(prep.customer ? { customerCode: prep.customer.code } : {}),
          to: list(form.to),
          cc: list(form.cc),
          bcc: list(form.bcc),
          subject: form.subject,
          body: form.body,
        },
      });
      if (r.status === 'SENT') {
        toast.success(`E-mail sent to ${list(form.to).join(', ')}`);
        setMode(null);
      } else {
        setError(new Error(`Not sent: ${r.error}`));
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const openWhatsapp = async () => {
    setBusy('send');
    setError(null);
    // open the window in the click (pop-up blockers), point it at wa.me once the link exists
    const w = window.open('about:blank', '_blank');
    try {
      const r = await api('/share/whatsapp-link', {
        method: 'POST',
        body: {
          attId: prep.attId,
          ...(prep.customer ? { customerCode: prep.customer.code } : {}),
          phone: form.phone,
          message: form.message,
        },
      });
      if (w) {
        w.opener = null;
        w.location.href = r.waUrl;
      } else window.open(r.waUrl, '_blank', 'noopener');
      toast.success('WhatsApp opened with the message. Press Send there.');
      setMode(null);
    } catch (e) {
      w?.close();
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const spin = (m, Icon) =>
    busy === m ? <Loader2 className="size-4 animate-spin" /> : <Icon className="size-4" />;

  return (
    <>
      <div className={className ?? 'flex flex-wrap gap-2'}>
        <Button variant="outline" disabled={disabled || !!busy} onClick={() => start('email')}>
          {spin('email', Mail)} Email
        </Button>
        <Button variant="outline" disabled={disabled || !!busy} onClick={() => start('wa')}>
          {spin('wa', MessageCircle)} WhatsApp
        </Button>
        <Button variant="outline" disabled={disabled || !!busy} onClick={() => start('file')}>
          {spin('file', Share2)} Share PDF
        </Button>
      </div>

      <Dialog open={mode === 'email'} onOpenChange={(o) => !o && setMode(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Email {prep?.title}</DialogTitle>
            <DialogDescription>
              {prep?.email.from ? (
                <>
                  Sent from your mail account <b>{prep.email.from}</b> with <b>{prep?.fileName}</b>{' '}
                  attached.
                </>
              ) : (
                <>
                  Your mail account is not set up yet.{' '}
                  <Link className="underline" href="/profile/mail-account">
                    Set it up
                  </Link>{' '}
                  first.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sh-to">To</Label>
              <Input id="sh-to" value={form.to ?? ''} onChange={set('to')} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sh-cc">CC</Label>
                <Input id="sh-cc" value={form.cc ?? ''} onChange={set('cc')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sh-bcc">BCC</Label>
                <Input id="sh-bcc" value={form.bcc ?? ''} onChange={set('bcc')} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sh-subject">Subject</Label>
              <Input id="sh-subject" value={form.subject ?? ''} onChange={set('subject')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sh-body">Message</Label>
              <Textarea id="sh-body" rows={7} value={form.body ?? ''} onChange={set('body')} />
            </div>
            <ProblemAlert error={error} />
          </div>
          <DialogFooter>
            <Button
              onClick={sendEmail}
              disabled={!!busy || !prep?.email.from || list(form.to).length === 0}
            >
              {spin('send', Mail)} Send e-mail
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={mode === 'wa'} onOpenChange={(o) => !o && setMode(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>WhatsApp {prep?.title}</DialogTitle>
            <DialogDescription>
              WhatsApp opens in the customer&apos;s chat with this message. {'{LINK}'} becomes a
              download link valid for {prep?.whatsapp.linkDays} days. Nothing is sent until you
              press Send in WhatsApp.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sh-phone">WhatsApp number</Label>
              <Input
                id="sh-phone"
                inputMode="tel"
                placeholder="03XXXXXXXXX"
                value={form.phone ?? ''}
                onChange={set('phone')}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sh-msg">Message</Label>
              <Textarea id="sh-msg" rows={5} value={form.message ?? ''} onChange={set('message')} />
            </div>
            <ProblemAlert error={error} />
          </div>
          <DialogFooter>
            <Button onClick={openWhatsapp} disabled={!!busy || !form.phone}>
              {spin('send', MessageCircle)} Open WhatsApp
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
