// /api/v1/collection-incentives (BR-INC-04): collection (deal) incentive runs — the collections
// of a period per dealer, DRAFT run, commit → DRAFT credit notes, cancel. Permissions as the
// incentive schemes: incentive.view / run / commit.
import { P, zBrnch, zCollectionIncRun, zIsoDate, zPageQuery, zReason } from '@dcl/shared';
import { z } from 'zod';
import { resolveListBranches } from '../../lib/branch-scope.js';
import { etag, ifMatch } from '../../lib/http.js';
import * as svc from './service.js';

const tags = ['collection-incentives'];
const zN = z.string().nullable();
const zParams = z.object({ brnch: zBrnch, runNo: z.string().regex(/^\d{1,10}$/) });
const zRunRow = z.object({
  brnch: z.number(),
  runNo: z.string(),
  dateFrom: z.string(),
  dateTo: z.string(),
  remarks: zN,
  status: z.string(),
  rowVer: z.number(),
  lines: z.number(),
  total: z.string(),
  qty: z.string(),
  createdBy: z.string(),
  createdOn: z.date(),
  committedBy: zN,
  committedOn: z.date().nullable(),
  cancelReason: zN,
});
const zRun = zRunRow.omit({ lines: true }).extend({
  lines: z.array(
    z.object({
      lineNo: z.number(),
      customerCode: z.string(),
      customerName: zN,
      collection: z.string(),
      returns: z.string(),
      adjustment: z.string(),
      net: z.string(),
      bookingRate: z.string(),
      qty: z.string(),
      ratePerTon: z.string(),
      amount: z.string(),
      noteSrlNo: zN,
      noteStatus: zN,
      remarks: zN,
    }),
  ),
});

/** @param {import('fastify').FastifyInstance} app */
export default async function collectionIncentiveRoutes(app) {
  const actor = (request) => ({
    usrid: request.session.usrid,
    now: app.clock.now(),
    audit: request.ctx(),
  });

  app.get(
    '/collection-incentives',
    {
      config: { permission: P.incentive.view },
      schema: {
        tags,
        summary: 'Collection incentive runs of my branches, newest period first',
        querystring: zPageQuery.extend({
          brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
        }),
        response: {
          200: z.object({
            items: z.array(zRunRow),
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
        (tx) => svc.listRuns(tx, { branches, ...rest }),
        request.txOpts('collinc.list'),
      );
    },
  );

  app.get(
    '/collection-incentives/collections',
    {
      config: { permission: P.incentive.run },
      schema: {
        tags,
        summary:
          'Collection and cheque returns per dealer in a period (my branch) with the booking rate of the latest OC',
        querystring: z
          .object({ dateFrom: zIsoDate, dateTo: zIsoDate })
          .refine((q) => q.dateTo >= q.dateFrom, { message: 'To must be on or after from' }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                customerCode: z.string(),
                customerName: zN,
                collection: z.string(),
                returns: z.string(),
                bookingRate: zN,
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      items: await app.db.read(
        (tx) => svc.collections(tx, request.session.brnch, request.query),
        request.txOpts('collinc.collections'),
      ),
    }),
  );

  app.post(
    '/collection-incentives',
    {
      config: { permission: P.incentive.run },
      schema: {
        tags,
        summary: 'DRAFT collection incentive run of my branch (collection from the BRVs)',
        body: zCollectionIncRun,
        response: { 201: zRun },
      },
    },
    async (request, reply) => {
      const run = await app.db.withTx(
        (tx) => svc.createRun(tx, actor(request), request.session.brnch, request.body),
        request.txOpts('collinc.create'),
      );
      reply.header('etag', etag(run.rowVer));
      return reply.status(201).send(run);
    },
  );

  app.get(
    '/collection-incentives/:brnch/:runNo',
    {
      config: { permission: P.incentive.view },
      schema: {
        tags,
        summary: 'One run with its lines (ETag)',
        params: zParams,
        response: { 200: zRun },
      },
    },
    async (request, reply) => {
      const { brnch, runNo } = request.params;
      const run = await app.db.read(
        (tx) => svc.getRun(tx, brnch, runNo),
        request.txOpts('collinc.get'),
      );
      reply.header('etag', etag(run.rowVer));
      return run;
    },
  );

  app.post(
    '/collection-incentives/:brnch/:runNo/commit',
    {
      config: { permission: P.incentive.commit },
      schema: {
        tags,
        summary:
          'Commit (If-Match): one DRAFT credit note per dealer (NOTE_TYPE_COLLECTION_INC); BR-INC-03 guard',
        params: zParams,
        response: { 200: zRun },
      },
    },
    async (request, reply) => {
      const { brnch, runNo } = request.params;
      const run = await app.db.withTx(
        (tx) => svc.commitRun(tx, actor(request), brnch, runNo, ifMatch(request)),
        request.txOpts('collinc.commit'),
      );
      reply.header('etag', etag(run.rowVer));
      return run;
    },
  );

  app.post(
    '/collection-incentives/:brnch/:runNo/cancel',
    {
      config: { permission: P.incentive.run },
      schema: {
        tags,
        summary: 'Cancel a DRAFT run (If-Match)',
        params: zParams,
        body: z.object({ reason: zReason }),
        response: { 200: zRun },
      },
    },
    async (request, reply) => {
      const { brnch, runNo } = request.params;
      const run = await app.db.withTx(
        (tx) =>
          svc.cancelRun(tx, actor(request), brnch, runNo, ifMatch(request), request.body.reason),
        request.txOpts('collinc.cancel'),
      );
      reply.header('etag', etag(run.rowVer));
      return run;
    },
  );
}
