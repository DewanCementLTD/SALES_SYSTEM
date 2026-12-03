'use client';

// The number a new SRF / BRV / permit would get if saved now (GET /numbering/next, feedback
// 4 Dec 2026). Not reserved: another user saving first takes it, so the label says "expected".
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '@/lib/api';

/**
 * @param {'SRF'|'BRV'|'PMT'} docType
 * @param {string|undefined} date ISO date of the document
 * @param {boolean} isNew only new documents ask
 * @returns {string} text for the read-only number field
 */
export function useNextNumberLabel(docType, date, isNew) {
  const q = useQuery({
    queryKey: ['numbering', 'next', docType, date],
    queryFn: () => api(`/numbering/next${qs({ docType, date })}`),
    enabled: isNew && !!date && /^\d{4}-\d{2}-\d{2}$/.test(date),
    refetchInterval: 30_000,
  });
  return q.data?.next ? `${q.data.next} (expected)` : 'Given when saved';
}
