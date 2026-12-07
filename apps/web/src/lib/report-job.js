// Queue a report PDF / Excel file and open it when the worker has stored it (API_SPEC §16:
// POST /reports/{code}/render → jobId, GET /jobs/{jobId} → attId). `renderReportFile` returns the
// file id without opening it (share buttons, P5-08).
import { toast } from 'sonner';
import { api } from '@/lib/api';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {string} code @param {'pdf'|'xlsx'} format @param {Record<string, unknown>} params
 * @returns {Promise<number|null>}
 */
export async function renderReportFile(code, format, params) {
  const { jobId } = await api(`/reports/${code}/render`, {
    method: 'POST',
    body: { format, params },
  });
  toast.info(`Preparing the ${format === 'pdf' ? 'PDF' : 'Excel file'}…`);
  for (let i = 0; i < 60; i += 1) {
    await sleep(1500);
    const j = await api(`/jobs/${jobId}`);
    if (j.status === 'DONE' && j.attId) return j.attId;
    if (j.status === 'FAILED') throw new Error(j.error ?? 'The file could not be prepared');
  }
  toast.warning('The file is still being prepared. Try again in a minute.');
  return null;
}

/** @param {string} code @param {'pdf'|'xlsx'} format @param {Record<string, unknown>} params */
export async function renderReport(code, format, params) {
  const attId = await renderReportFile(code, format, params);
  if (attId) window.open(`/api/v1/files/${attId}`, '_blank', 'noopener');
  return Boolean(attId);
}
