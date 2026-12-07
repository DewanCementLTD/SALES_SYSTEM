'use client';

// My mail account (REQUIREMENTS_SPEC 10.4 step 4, TASKS P5-08): reports and documents a user
// e-mails go out from the user's own account, so customers see the user's name and replies reach
// the user. Set up once; the password (or app password) is stored encrypted and never shown again.
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Mail, PlugZap, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { zMailAccount } from '@dcl/shared';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';

const KEY = ['me', 'mail-account'];
const EMPTY = {
  email: '',
  smtpHost: '',
  smtpPort: 587,
  smtpUser: '',
  password: '',
  useTls: true,
};

export default function MailAccountPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api('/me/mail-account') });
  const acc = q.data?.account;
  const [error, setError] = useState(null);
  const [testing, setTesting] = useState(false);
  const form = useForm({
    // blank password = keep the stored one
    resolver: zodResolver(zMailAccount.extend({ password: z.string().max(200) })),
    defaultValues: EMPTY,
  });
  useEffect(() => {
    if (acc) form.reset({ ...acc, password: '' });
  }, [acc, form]);
  const err = form.formState.errors;

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      const body = { ...v, smtpPort: Number(v.smtpPort) };
      if (!body.password) delete body.password; // keep the stored one
      await api('/me/mail-account', { method: 'PUT', body });
      await qc.invalidateQueries({ queryKey: KEY });
      toast.success('Mail account saved');
    } catch (e) {
      setError(e);
    }
  });

  const test = async () => {
    setTesting(true);
    setError(null);
    try {
      const r = await api('/me/mail-account/test', { method: 'POST', body: {} });
      if (r.ok) toast.success(`Test mail sent to ${acc?.email}`);
      else setError(new Error(`Test failed: ${r.error}`));
    } catch (e) {
      setError(e);
    } finally {
      setTesting(false);
    }
  };

  const field = (name, label, props = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`ma-${name}`}>{label}</Label>
      <Input
        id={`ma-${name}`}
        aria-invalid={!!err[name]}
        {...form.register(name, name === 'smtpPort' ? { valueAsNumber: true } : {})}
        {...props}
      />
      {err[name] && <p className="text-xs text-danger">{err[name].message}</p>}
    </div>
  );

  return (
    <>
      <PageHeader
        icon={Mail}
        title="My mail account"
        subtitle="Reports and documents you e-mail are sent from this account."
        crumbs={[{ label: 'Profile' }, { label: 'Mail account' }]}
      />
      <Section className="max-w-2xl">
        {q.isLoading ? (
          <Loader2 className="mx-auto size-6 animate-spin" aria-label="Loading" />
        ) : (
          <form onSubmit={onSubmit} className="grid gap-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              {field('email', 'E-mail address', { type: 'email', autoComplete: 'email' })}
              {field('smtpUser', 'User name (usually the e-mail address)')}
              {field('smtpHost', 'Mail server (SMTP)', { placeholder: 'smtp.office365.com' })}
              {field('smtpPort', 'Port', { type: 'number', inputMode: 'numeric' })}
              {field('password', acc?.hasPassword ? 'New password (blank = keep)' : 'Password', {
                type: 'password',
                autoComplete: 'new-password',
              })}
              <div className="flex items-end gap-3 pb-2">
                <Controller
                  control={form.control}
                  name="useTls"
                  render={({ field: f }) => (
                    <Switch id="ma-tls" checked={f.value} onCheckedChange={f.onChange} />
                  )}
                />
                <Label htmlFor="ma-tls">Encrypted connection (TLS)</Label>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Gmail and Microsoft 365 accounts with two-step sign-in need an app password. Port 587
              (STARTTLS) or 465 (TLS) is usual.
            </p>
            <ProblemAlert error={error} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Save className="size-4" />
                )}
                Save
              </Button>
              {acc && (
                <Button type="button" variant="outline" onClick={test} disabled={testing}>
                  {testing ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <PlugZap className="size-4" />
                  )}
                  Send test mail
                </Button>
              )}
            </div>
          </form>
        )}
      </Section>
    </>
  );
}
