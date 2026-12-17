'use client';

// Accounts › Targets › New (TASKS P4-04).
import { Target } from 'lucide-react';
import { TargetForm } from '@/components/accounts/target-form';
import { PageHeader } from '@/components/common/page';

export default function NewTargetPage() {
  return (
    <>
      <PageHeader
        icon={Target}
        title="New monthly target"
        subtitle="Target tons and incentive (Rs per ton) per customer for one month; achievement comes from the DOs issued in that month."
        crumbs={[
          { label: 'Accounts' },
          { label: 'Targets', href: '/accounts/targets' },
          { label: 'New' },
        ]}
      />
      <TargetForm />
    </>
  );
}
