// Weekly collection incentive (BR-INC-09): slab sheets (/collection-slabs) and weeks
// (/collection-periods) — what each customer earns in a date range, and paying the selected customers with
// posted credit notes. Permissions as the incentive schemes: incentive.view / run / commit.
import { P, zBrnch, zCollSlabSheet, zIsoDate, zPageQuery, zReason } from '@dcl/shared';
import { z } from 'zod';
import { resolveListBranches } from '../../lib/branch-scope.js';
import { etag, ifMatch } from '../../lib/http.js';
import * as svc from './service.js';

const tags = ['collection-incentives'];
const zN = z.string().nullable();
const zSlab = z.object({ from: z.string(), to: zN, amount: z.string() });
const zSheet = z.object({
  brnch: z.number(),
  sheetNo: z.string(),
  validFrom: z.string(),
  remarks: zN,
  status: z.enum(['ACTIVE', 'CANCELLED']),
  rowVer: z.number(),
  paidCount: z.number(),
  createdBy: z.string(),
  createdOn: z.date(),
  cancelledBy: zN,
  cancelledOn: z.date().nullable(),
  cancelReason: zN,
  slabs: z.array(zSlab),
});
const zWeek = z.object({
  brnch: z.number(),
  dateFrom: z.string(),
  dateTo: z.string(),
  over: z.boolean(),
  sheet: zSheet.nullable(),
  total: z.string(),
  lines: z.array(
    zSlab.extend({
      customerCode: z.string(),
      customerName: zN,
      collection: z.string(),
      returns: z.string(),
      net: z.string(),
      noteSrlNo: zN,
      paidBy: zN,
      paidOn: z.date().nullable(),
    }),
  ),
});
const zSheetParams = z.object({ brnch: zBrnch, sheetNo: z.string().regex(/^\d{1,10}$/) });
const zWeekParams = z.object({ brnch: zBrnch });
const zRange = z.object({ dateFrom: zIsoDate, dateTo: zIsoDate });

/** @param {import('fastify').FastifyInstance} app */
export default async function weeklyCollectionRoutes(app) {
  const actor = (request) => ({
    usrid: request.session.usrid,
    now: app.clock.now(),
    audit: request.ctx(),
  });

  app.get(
    '/collection-slabs',
    {
      config: { permission: P.incentive.view },
      schema: {
        tags,
        summary: 'Weekly collection incentive slab sheets of my branches, newest first',
        querystring: zPageQuery.extend({
          brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
        }),
        response: {
          200: z.object({
            items: z.array(zSheet),
            page: z.number(),
            pageSize: z.number(),
            total: z.number(),
          }),
        },
      },
    },
    async (request) => {
      const { brnch, ...rest } = request.query;
      const branches = resolveListBranches(
        {
          brnch: request.session.brnch,
          allowedBranches: await request.authz.branchesWith(P.incentive.view),
        },
        brnch,
      );
      return app.db.read(
        (tx) => svc.listSheets(tx, { branches, ...rest }),
        request.txOpts('collweek.sheets'),
      );
    },
  );

  app.post(
    '/collection-slabs',
    {
      config: { permission: P.incentive.run },
      schema: {
        tags,
        summary:
          'Enter a slab sheet for my branch: collection ranges (from – to) → fixed incentive; in force from validFrom until a later sheet',
        body: zCollSlabSheet,
        response: { 201: zSheet },
      },
    },
    async (request, reply) => {
      const s = await app.db.withTx(
        (tx) => svc.createSheet(tx, actor(request), request.session.brnch, request.body),
        request.txOpts('collweek.create'),
      );
      return reply.status(201).header('etag', etag(s.rowVer)).send(s);
    },
  );

  app.post(
    '/collection-slabs/:brnch/:sheetNo/cancel',
    {
      config: { permission: P.incentive.run },
      schema: {
        tags,
        summary: 'Cancel a slab sheet nobody was paid on (If-Match: rowVer)',
        params: zSheetParams,
        body: z.object({ reason: zReason }),
        response: { 200: zSheet },
      },
    },
    async (request) =>
      app.db.withTx(
        (tx) =>
          svc.cancelSheet(
            tx,
            actor(request),
            request.params.brnch,
            request.params.sheetNo,
            ifMatch(request),
            request.body.reason,
          ),
        request.txOpts('collweek.cancel'),
      ),
  );

  app.get(
    '/collection-periods/:brnch',
    {
      config: { permission: P.incentive.view },
      schema: {
        tags,
        summary:
          'A date range: the slab sheet in force at its end and what each customer earns (paid ones with their credit note)',
        params: zWeekParams,
        querystring: zRange,
        response: { 200: zWeek },
      },
    },
    async (request) =>
      app.db.read(
        (tx) =>
          svc.periodView(
            tx,
            request.params.brnch,
            request.query.dateFrom,
            request.query.dateTo,
            app.clock.now(),
          ),
        request.txOpts('collweek.week'),
      ),
  );

  app.post(
    '/collection-periods/:brnch/pay',
    {
      config: { permission: P.incentive.commit },
      schema: {
        tags,
        summary:
          'Pay the selected customers of a date range that is over: one posted credit note each (a customer is never paid twice for a day)',
        params: zWeekParams,
        body: zRange.extend({
          customers: z.array(z.string().trim().min(1).max(11)).min(1).max(500),
        }),
        response: { 200: zWeek },
      },
    },
    async (request) =>
      app.db.withTx(
        (tx) =>
          svc.payPeriod(
            tx,
            actor(request),
            request.params.brnch,
            request.body.dateFrom,
            request.body.dateTo,
            [...new Set(request.body.customers)],
          ),
        request.txOpts('collweek.pay'),
      ),
  );
}
