// /api/v1/deal-incentives (BR-INC-07): deal collection incentive sheets — valid from – to, per product,
// booking rate and collection slabs (Rs per bag) for all customers; preview of what each customer
// earns; worked out by the worker after the valid-to date (or here after a failed run); cancel.
// Permissions as the incentive schemes: incentive.view / run / commit.
import { P, zBrnch, zDealSheet, zPageQuery, zReason, zTargetMonth } from '@dcl/shared';
import { z } from 'zod';
import { resolveListBranches } from '../../lib/branch-scope.js';
import { etag, ifMatch } from '../../lib/http.js';
import * as svc from './service.js';

const tags = ['deal-incentives'];
const zN = z.string().nullable();
const zParams = z.object({ brnch: zBrnch, sheetNo: z.string().regex(/^\d{1,10}$/) });
const zRow = z.object({
  brnch: z.number(),
  sheetNo: z.string(),
  month: z.string(),
  validFrom: z.string(),
  validTo: z.string(),
  remarks: zN,
  status: z.enum(['ACTIVE', 'CANCELLED']),
  incentiveStatus: z.enum(['POSTED', 'NONE', 'FAILED']).nullable(),
  incentiveRunOn: zN,
  incentiveError: zN,
  rowVer: z.number(),
  productCount: z.number(),
  paid: zN,
  createdBy: z.string(),
  createdOn: z.date(),
  cancelledBy: zN,
  cancelledOn: z.date().nullable(),
  cancelReason: zN,
});
const zLine = z.object({
  customerCode: z.string(),
  customerName: zN,
  productCode: z.string(),
  collection: z.string(),
  returns: z.string(),
  net: z.string(),
  bookingRate: z.string(),
  qty: z.string(),
  bags: z.string(),
  minCollection: z.string(),
  ratePerBag: z.string(),
  amount: z.string(),
  noteSrlNo: zN,
});
const zSheet = zRow.omit({ productCount: true }).extend({
  products: z.array(
    z.object({
      productCode: z.string(),
      productName: zN,
      bookingRate: zN, // only on sheets entered before the rates came from the OCs
      slabs: z.array(z.object({ minCollection: z.string(), ratePerBag: z.string() })),
    }),
  ),
  lines: z.array(zLine),
});

/** @param {import('fastify').FastifyInstance} app */
export default async function dealIncentiveRoutes(app) {
  const actor = (request) => ({
    usrid: request.session.usrid,
    now: app.clock.now(),
    audit: request.ctx(),
  });

  app.get(
    '/deal-incentives',
    {
      config: { permission: P.incentive.view },
      schema: {
        tags,
        summary: 'Deal incentive sheets of my branches, newest first',
        querystring: zPageQuery.extend({
          brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
          month: zTargetMonth.optional(),
        }),
        response: {
          200: z.object({
            items: z.array(zRow),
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
        request.txOpts('dealinc.list'),
      );
    },
  );

  app.post(
    '/deal-incentives',
    {
      config: { permission: P.incentive.run },
      schema: {
        tags,
        summary:
          'Enter a deal sheet for my branch valid from – to (per product: collection slabs in Rs per bag); active sheets must not overlap',
        body: zDealSheet,
        response: { 201: zSheet },
      },
    },
    async (request, reply) => {
      const s = await app.db.withTx(
        (tx) => svc.createSheet(tx, actor(request), request.session.brnch, request.body),
        request.txOpts('dealinc.create'),
      );
      return reply.status(201).header('etag', etag(s.rowVer)).send(s);
    },
  );

  app.get(
    '/deal-incentives/:brnch/:sheetNo',
    {
      config: { permission: P.incentive.view },
      schema: {
        tags,
        summary:
          'A deal sheet; `preview` = what each customer earns so far (until worked out), `lines` = what was paid',
        params: zParams,
        response: {
          200: zSheet.extend({
            preview: z
              .object({ bagKg: z.number(), total: z.string(), lines: z.array(zLine) })
              .nullable(),
          }),
        },
      },
    },
    async (request, reply) => {
      const s = await app.db.read(async (tx) => {
        const sheet = await svc.getSheet(tx, request.params.brnch, request.params.sheetNo);
        const open =
          sheet.status === 'ACTIVE' &&
          sheet.incentiveStatus !== 'POSTED' &&
          sheet.incentiveStatus !== 'NONE';
        return { ...sheet, preview: open ? await svc.preview(tx, sheet) : null };
      }, request.txOpts('dealinc.get'));
      reply.header('etag', etag(s.rowVer));
      return s;
    },
  );

  app.post(
    '/deal-incentives/:brnch/:sheetNo/run',
    {
      config: { permission: P.incentive.commit },
      schema: {
        tags,
        summary:
          'Work the deal incentive out now (the worker does it after the valid-to date; use after a FAILED run) — one credit note per customer, posted',
        params: zParams,
        response: { 200: zSheet },
      },
    },
    async (request) => {
      return app.db.withTx(
        (tx) => svc.runSheet(tx, actor(request), request.params.brnch, request.params.sheetNo),
        request.txOpts('dealinc.run'),
      );
    },
  );

  app.post(
    '/deal-incentives/:brnch/:sheetNo/cancel',
    {
      config: { permission: P.incentive.run },
      schema: {
        tags,
        summary: 'Cancel a deal sheet not worked out yet (If-Match: rowVer)',
        params: zParams,
        body: z.object({ reason: zReason }),
        response: { 200: zSheet },
      },
    },
    async (request) => {
      return app.db.withTx(
        (tx) =>
          svc.cancelSheet(
            tx,
            actor(request),
            request.params.brnch,
            request.params.sheetNo,
            ifMatch(request),
            request.body.reason,
          ),
        request.txOpts('dealinc.cancel'),
      );
    },
  );
}
