'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, LogIn } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { ProblemAlert } from '@/components/common/page';
import { DewanLogo } from '@/components/shell/brand';
import { ThemeToggle } from '@/components/shell/theme-toggle';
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
import { qk } from '@/lib/query-keys';

const schema = z.object({
  usrid: z.string().trim().min(1, 'Enter your user id'),
  password: z.string().min(1, 'Enter your password'),
  brnch: z.string().min(1, 'Choose a branch'),
  fiscalYear: z.string().min(1, 'Choose a fiscal year'),
});

const LAST_KEY = 'dcl.login.last';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [error, setError] = useState(null);
  const options = useQuery({
    queryKey: qk.loginOptions,
    queryFn: () => api('/auth/login-options'),
  });
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { usrid: '', password: '', brnch: '1', fiscalYear: '' },
  });
  const brnch = useWatch({ control: form.control, name: 'brnch' });
  const years = options.data?.branches.find((b) => String(b.brnch) === brnch)?.fiscalYears ?? [];

  useEffect(() => {
    if (!options.data) return;
    let last = null;
    try {
      last = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null');
    } catch {
      last = null;
    }
    if (last?.usrid) form.setValue('usrid', last.usrid);
    if (last?.brnch) form.setValue('brnch', String(last.brnch));
    form.setValue('fiscalYear', String(options.data.defaultFiscalYear));
    form.setFocus(last?.usrid ? 'password' : 'usrid');
  }, [options.data, form]);

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      const me = await api('/auth/login', {
        method: 'POST',
        body: {
          usrid: v.usrid,
          password: v.password,
          brnch: Number(v.brnch),
          fiscalYear: Number(v.fiscalYear),
        },
      });
      try {
        localStorage.setItem(LAST_KEY, JSON.stringify({ usrid: v.usrid, brnch: Number(v.brnch) }));
      } catch {
        /* ignore */
      }
      qc.clear();
      qc.setQueryData(qk.me, me);
      // only same-site paths ("/x"), never "//host" or "/\host" (open redirect)
      const next = params.get('next');
      const safeNext = next && /^\/(?![/\\])/.test(next) ? next : '/';
      router.replace(me.mustChangePassword ? '/change-password' : safeNext);
    } catch (e) {
      setError(e);
      form.setValue('password', '');
      form.setFocus('password');
    }
  });

  const err = form.formState.errors;
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="usrid">User ID</Label>
        <Input
          id="usrid"
          className="h-11"
          placeholder="e.g. FAHAD"
          autoComplete="username"
          {...form.register('usrid')}
          aria-invalid={!!err.usrid}
        />
        {err.usrid && <p className="text-xs text-danger">{err.usrid.message}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          className="h-11"
          placeholder="Enter password"
          type="password"
          autoComplete="current-password"
          {...form.register('password')}
          aria-invalid={!!err.password}
        />
        {err.password && <p className="text-xs text-danger">{err.password.message}</p>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="brnch">Branch</Label>
          <Controller
            control={form.control}
            name="brnch"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="brnch" className="h-11! w-full">
                  <SelectValue placeholder="Branch" />
                </SelectTrigger>
                <SelectContent>
                  {(options.data?.branches ?? []).map((b) => (
                    <SelectItem key={b.brnch} value={String(b.brnch)}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fiscalYear">Fiscal year</Label>
          <Controller
            control={form.control}
            name="fiscalYear"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="fiscalYear" className="h-11! w-full">
                  <SelectValue placeholder="Year" />
                </SelectTrigger>
                <SelectContent>
                  {years.map((y) => (
                    <SelectItem key={y.year} value={String(y.year)}>
                      {y.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>
      </div>
      <ProblemAlert error={error} />
      <Button
        type="submit"
        className="h-12 w-full text-base"
        disabled={form.formState.isSubmitting}
      >
        {form.formState.isSubmitting ? (
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <LogIn className="size-4" aria-hidden="true" />
        )}
        Sign in
      </Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="grid min-h-screen bg-card lg:grid-cols-[minmax(0,1.15fr)_minmax(440px,0.85fr)]">
      <div className="brand-photo brand-photo--login hidden min-h-[640px] flex-col justify-between px-[6.3vw] py-14 text-white lg:flex">
        <div className="flex items-center gap-5">
          <DewanLogo className="size-[79px]" />
          <div>
            <div className="max-w-60 text-[21px] font-bold leading-tight">
              DEWAN CEMENT
              <br />
              LIMITED
            </div>
            <div className="mt-2 text-xs tracking-[0.13em] text-[#cde5f6]">
              SALES &amp; DISPATCH PORTAL
            </div>
          </div>
        </div>
        <div>
          <div className="inline-flex border-l-[3px] border-brand-orange pl-3 text-[11px] font-extrabold tracking-[0.18em]">
            SECURE OPERATIONS WORKSPACE
          </div>
          <p className="my-4 max-w-[680px] text-[clamp(32px,4vw,57px)] font-extrabold leading-[1.12] tracking-[-0.03em]">
            One connected view of every order, truck and tonne.
          </p>
          <p className="max-w-[560px] text-[15px] leading-[1.8] text-[#ecf4fc]">
            Customers, verified payments, delivery orders and plant dispatch for Karachi and Hattar,
            on the same live record.
          </p>
        </div>
        <div className="text-xs text-[#dce7f3]">
          KARACHI &amp; HATTAR OPERATIONS &nbsp;·&nbsp; DCL DIGITAL SALES SYSTEM
        </div>
      </div>
      <div className="grid place-items-center px-6 py-11 lg:px-[7vw]">
        <div className="w-full max-w-[424px]">
          <div className="mb-8 inline-flex items-center gap-3 rounded-xl bg-brand-navy px-3 py-2 lg:hidden">
            <DewanLogo className="size-10" />
            <span className="text-sm font-bold text-white">Dewan Cement Limited</span>
          </div>
          <div className="text-[11px] font-extrabold tracking-[0.18em] text-brand-blue dark:text-[#75bbff]">
            WELCOME BACK
          </div>
          <h1 className="mb-2 mt-3 text-[32px] font-bold tracking-tight text-heading">
            Sign in to your workspace
          </h1>
          <p className="mb-7 leading-relaxed text-muted-foreground">
            Enter your user ID and password, then choose the branch and fiscal year to work in.
          </p>
          <Suspense>
            <LoginForm />
          </Suspense>
          <ThemeToggle wide className="mt-3" />
          <p className="mt-8 text-center text-[11px] text-muted-foreground">
            Dewan Cement Limited · Sales &amp; Dispatch
          </p>
        </div>
      </div>
    </div>
  );
}
