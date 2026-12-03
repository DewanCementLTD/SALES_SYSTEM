// GET /api/v1/numbering/next (feedback 4 Dec 2026): the number a new SRF / BRV / permit would get
// if saved now, for the "number" field of the new form. Not reserved (BR-NUM-01: the number is
// taken only by the save, inside its transaction).
import { P, fiscalYearOf, permitNoOf, zIsoDate } from '@dcl/shared';
import { z } from 'zod';
import { peekNumber } from './service.js';

const PERM = { SRF: P.srf.create, BRV: P.brv.create, PMT: P.permit.create };

/** @param {import('fastify').FastifyInstance} app */
export default async function numberingRoutes(app) {
  app.get(
    '/numbering/next',
    {
      config: { permission: Object.values(PERM) },
      schema: {
        tags: ['numbering'],
        summary: 'Next number of SRF / BRV / PMT in the current branch (preview, not reserved)',
        querystring: z.object({ docType: z.enum(['SRF', 'BRV', 'PMT']), date: zIsoDate }),
        response: {
          200: z.object({ docType: z.string(), next: z.string().nullable() }),
        },
      },
    },
    async (request) => {
      const { docType, date } = request.query;
      const brnch = request.session.brnch;
      const perms = await request.authz.permissions(brnch);
      if (!perms.has(PERM[docType])) return { docType, next: null };
      const year = fiscalYearOf(new Date(`${date}T00:00:00+05:00`));
      const n = await app.db.read(
        (tx) => peekNumber(tx, { brnch, year, docType }),
        request.txOpts('numbering.next'),
      );
      return { docType, next: n && docType === 'PMT' ? permitNoOf(n, brnch) : n };
    },
  );
}
