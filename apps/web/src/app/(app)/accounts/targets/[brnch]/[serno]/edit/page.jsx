'use client';

// Accounts › Targets › Change (TASKS P4-04).
import { useQuery } from '@tanstack/react-query';
import { Target } from 'lucide-react';
import { useParams } from 'next/navigation';
import { TargetForm } from '@/components/accounts/target-form';
import { PageHeader, ProblemAlert } from '@/components/common/page';
import { api } from '@/lib/api';

export default function EditTargetPage() {
  const { brnch, serno } = useParams();
  const q = useQuery({
    queryKey: ['targets', 'detail', Number(brnch), serno],
    queryFn: () => api(`/targets/${brnch}/${serno}`),
  });
  return (
    <>
      <PageHeader
        icon={Target}
        title={`Change target ${serno}`}
        subtitle={q.data ? `Month ${q.data.month}` : ''}
        crumbs={[
          { label: 'Accounts' },
          { label: 'Targets', href: '/accounts/targets' },
          { label: serno, href: `/accounts/targets/${brnch}/${serno}` },
          { label: 'Change' },
        ]}
      />
      <ProblemAlert error={q.error} className="mb-3" />
      {q.data && <TargetForm target={q.data} />}
    </>
  );
}
