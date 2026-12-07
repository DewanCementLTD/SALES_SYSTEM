// Queue a document print and open the PDF once the worker has stored it (GET /files lists the
// files of an entity; the new attachment is the one that was not there before). `printFile`
// returns the stored file's id without opening it (used by the share buttons, P5-08).
import { toast } from 'sonner';
import { api } from '@/lib/api';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const openFile = (attId) => window.open(`/api/v1/files/${attId}`, '_blank', 'noopener');

/**
 * @param {{ path: string, entity: string, entityKey: string, label: string }} p
 * @returns {Promise<number|null>} attId, null when not ready in time
 */
export async function printFile({ path, entity, entityKey, label }) {
  const filesOf = () =>
    api(`/files?entity=${entity}&key=${encodeURIComponent(entityKey)}`).then((r) => r.items);
  const before = new Set((await filesOf()).map((x) => x.attId));
  await api(path, { method: 'POST', body: {} });
  toast.info(`Preparing the ${label} print…`);
  for (let i = 0; i < 20; i += 1) {
    await sleep(1500);
    const f = (await filesOf()).find((x) => !before.has(x.attId));
    if (f) return f.attId;
  }
  toast.warning('The print is still being prepared. Try again in a minute.');
  return null;
}

/**
 * @param {{ path: string, entity: string, entityKey: string, label: string }} p
 *   path = the print command (e.g. `/oc/2/227000758/print`)
 */
export async function printAndOpen(p) {
  const attId = await printFile(p);
  if (attId) openFile(attId);
  return Boolean(attId);
}

/**
 * Queue a print whose file key is only known from the response (e.g. several DOs in one PDF)
 * and open the PDF once stored.
 * @param {{ path: string, body: any, entity: string, label: string }} p
 */
export async function printNewAndOpen({ path, body, entity, label }) {
  const { entityKey } = await api(path, { method: 'POST', body });
  toast.info(`Preparing the ${label} print…`);
  for (let i = 0; i < 30; i += 1) {
    await sleep(1500);
    const [f] = (await api(`/files?entity=${entity}&key=${encodeURIComponent(entityKey)}`)).items;
    if (f) {
      openFile(f.attId);
      return true;
    }
  }
  toast.warning('The print is still being prepared. Try again in a minute.');
  return false;
}
