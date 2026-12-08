// /api/v1/data-quality (TASKS P6-05, BR-DQ-*): read-only cut-over checks. Permission audit.view
// (system / branch admin, finance manager, CFO, plant manager, auditor).
import { DQ_CHECK_IDS, P } from '@dcl/shared';
import { z } from 'zod';
import { resolveListBranches } from '../../lib/branch-scope.js';
import * as svc from './service.js';

const tags = ['data-quality'];
const zBranchQuery = z.object({
  brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
});
const zCheck = z.object({
  id: z.string(),
  group: z.string(),
  title: z.string(),
  rule: z.string(),
  fix: z.string(),
});
const zRow = z.object({
  brnch: z.number(),
  key: z.string(),
  name: z.string(),
  field: z.string(),
  value: z.string().nullable(),
  problem: z.string(),
  link: z.string().nullable(),
});

/** @param {import('fastify').FastifyInstance} app */
export default async function dataQualityRoutes(app) {
  const branchesFor = async (request) =>
    resolveListBranches(
      {
        brnch: request.session.brnch,
        allowedBranches: await request.authz.branchesWith(P.audit.view),
      },
      request.query.brnch,
    );

  app.get(
    '/data-quality',
    {
      config: { permission: P.audit.view },
      schema: {
        tags,
        summary: 'Cut-over data quality checks with counts per branch (BR-DQ-01/02/03)',
        querystring: zBranchQuery,
        response: {
          200: z.object({
            asOf: z.date(),
            branches: z.array(z.number()),
            checks: z.array(
              zCheck.extend({
                count: z.number(),
                byBranch: z.array(z.object({ brnch: z.number(), count: z.number() })),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const branches = await branchesFor(request);
      return app.db.read(
        (tx) => svc.summary(tx, { branches, now: app.clock.now() }),
        request.txOpts('dq.summary'),
      );
    },
  );

  app.get(
    '/data-quality/:check',
    {
      config: { permission: P.audit.view },
      schema: {
        tags,
        summary: 'Rows failing one check (page; pageSize up to 10,000 for CSV)',
        params: z.object({ check: z.enum(/** @type {[string, ...string[]]} */ (DQ_CHECK_IDS)) }),
        querystring: zBranchQuery.extend({
          page: z.coerce.number().int().min(1).default(1),
          pageSize: z.coerce.number().int().min(1).max(10000).default(50),
        }),
        response: {
          200: z.object({
            check: zCheck,
            items: z.array(zRow),
            page: z.number(),
            pageSize: z.number(),
            total: z.number(),
          }),
        },
      },
    },
    async (request) => {
      const branches = await branchesFor(request);
      const { page, pageSize } = request.query;
      return app.db.read(
        (tx) =>
          svc.detail(tx, request.params.check, { branches, now: app.clock.now(), page, pageSize }),
        request.txOpts('dq.detail'),
      );
    },
  );
}
