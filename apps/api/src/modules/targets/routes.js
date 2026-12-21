// /api/v1/targets (API_SPEC §14, TASKS P4-04): monthly targets, achievement, incentive slab sheets.
import {
  P,
  zBrnch,
  zIsoDate,
  zPageQuery,
  zSlabSheet,
  zTargetCreate,
  zTargetMonth,
  zTargetUpdate,
} from '@dcl/shared';
import { z } from 'zod';
import { resolveListBranches } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { etag } from '../../lib/http.js';
import * as svc from './service.js';

const tags = ['targets'];
const zN = z.string().nullable();
const zParams = z.object({ brnch: zBrnch, serno: z.string().regex(/^\d{1,8}$/) });
const zHeader = z.object({
  brnch: z.number(),
  serno: z.string(),
  date: zN,
  month: zN,
  customerCode: zN,
  customerName: zN,
  remarks: zN,
  qty: zN,
  workDays: z.number().nullable(),
  active: z.boolean(),
  status: z.string(),
  rowVer: z.number(),
  lineCount: z.number(),
  createdBy: zN,
  createdOn: z.date().nullable(),
  incentiveStatus: z.enum(['POSTED', 'NONE', 'FAILED']).nullable(),
  incentiveRunOn: zN,
  incentiveError: zN,
});
const zQtys = { qty: z.string(), additionQty: zN, specialQty: zN };
const zPaid = {
  incentivePaid: zN,
  incentiveNoteSrlNo: zN,
};
const zIncentive = z.object({
  tiers: z.array(
    z.object({
      tier: z.string(),
      qty: z.string(),
      slabPct: z.string(),
      rate: z.string(),
      amount: z.string(),
    }),
  ),
  amount: z.string(),
});
const zTarget = zHeader.extend({
  lines: z.array(
    z.object({
      lineId: z.number(),
      customerCode: z.string(),
      customerName: zN,
      ...zQtys,
      ...zPaid,
      areas: z.array(z.object({ lnkno: z.number(), areaCd: z.number(), cityName: zN, ...zQtys })),
    }),
  ),
});
const zPctN = z.string().nullable();
const zAchievement = z.object({
  serno: z.string(),
  month: z.string(),
  from: z.string(),
  to: z.string(),
  basis: z.enum(['DO', 'INVOICE']),
  qty: z.string(),
  achievedTon: z.string(),
  pct: zPctN,
  slabSheet: zN,
  incentive: z.string(),
  incentiveStatus: zHeader.shape.incentiveStatus,
  incentiveRunOn: zN,
  incentiveError: zN,
  lines: z.array(
    z.object({
      customerCode: z.string(),
      customerName: zN,
      ...zQtys,
      achievedTon: z.string(),
      pct: zPctN,
      pctAddition: zPctN,
      pctSpecial: zPctN,
      ...zPaid,
      incentive: zIncentive,
      areas: z.array(
        z.object({
          areaCd: z.number(),
          cityName: zN,
          qty: z.string(),
          achievedTon: z.string(),
          pct: zPctN,
        }),
      ),
    }),
  ),
});
const zSheet = z.object({
  percId: z.string(),
  date: zN,
  month: zN,
  remarks: zN,
  slabs: z.array(z.object({ kind: z.string(), pct: zN, amount: zN })),
});

/** @param {import('fastify').FastifyInstance} app */
export default async function targetRoutes(app) {
  const actor = (request) => ({
    usrid: request.session.usrid,
    now: app.clock.now(),
    audit: request.ctx(),
  });

  app.get(
    '/targets',
    {
      config: { permission: P.target.view },
      schema: {
        tags,
        summary: 'Targets of my branches, newest month first',
        querystring: zPageQuery.extend({
          brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
          month: zTargetMonth.optional(),
        }),
        response: {
          200: z.object({
            items: z.array(zHeader),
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
          allowedBranches: await request.authz.branchesWith(P.target.view),
        },
        brnch,
      );
      return app.db.read(
        (tx) => svc.listTargets(tx, { branches, ...rest }),
        request.txOpts('targets.list'),
      );
    },
  );

  app.get(
    '/targets/slabs',
    {
      config: { permission: P.target.view },
      schema: {
        tags,
        summary:
          'Incentive slab sheets of my branch (achievement % → Rs per ton per target kind, BR-INC-06)',
        response: { 200: z.object({ items: z.array(zSheet) }) },
      },
    },
    async (request) => ({
      items: await app.db.read(
        (tx) => svc.listSlabSheets(tx, request.session.brnch),
        request.txOpts('targets.slabs'),
      ),
    }),
  );

  app.post(
    '/targets/slabs',
    {
      config: { permission: P.target.update },
      schema: {
        tags,
        summary:
          'New incentive slab sheet for a target month (my branch); the latest one of a month counts (BR-INC-06)',
        body: zSlabSheet,
        response: { 201: zSheet.extend({ warning: z.string().nullable() }) },
      },
    },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          await app.db.withTx(
            (tx) => svc.createSlabSheet(tx, actor(request), request.session.brnch, request.body),
            request.txOpts('targets.slab-create'),
          ),
        ),
  );

  app.get(
    '/targets/:brnch/:serno',
    {
      config: { permission: P.target.view },
      schema: {
        tags,
        summary: 'One target with customer and city lines',
        params: zParams,
        response: { 200: zTarget },
      },
    },
    async (request, reply) => {
      const t = await app.db.read(
        (tx) => svc.getTarget(tx, request.params.brnch, request.params.serno),
        request.txOpts('targets.get'),
      );
      reply.header('etag', etag(t.rowVer));
      return t;
    },
  );

  app.post(
    '/targets',
    {
      config: { permission: P.target.update },
      schema: {
        tags,
        summary: 'New monthly target of my branch with customer (and city) lines (BR-INC-02)',
        body: zTargetCreate,
        response: { 201: zTarget },
      },
    },
    async (request, reply) => {
      const t = await app.db.withTx(
        (tx) => svc.createTarget(tx, actor(request), request.session.brnch, request.body),
        request.txOpts('targets.create'),
      );
      reply.header('etag', etag(t.rowVer));
      return reply.status(201).send(t);
    },
  );

  app.put(
    '/targets/:brnch/:serno',
    {
      config: { permission: P.target.update },
      schema: {
        tags,
        summary:
          'Change a target: header and lines (update or add; lines are never deleted, set qty 0)',
        params: zParams,
        body: zTargetUpdate,
        response: { 200: zTarget },
      },
    },
    async (request) =>
      app.db.withTx(
        (tx) =>
          svc.updateTarget(
            tx,
            actor(request),
            request.params.brnch,
            request.params.serno,
            request.body,
          ),
        request.txOpts('targets.update'),
      ),
  );

  app.get(
    '/targets/:brnch/:serno/achievement',
    {
      config: { permission: P.target.view },
      schema: {
        tags,
        summary:
          'Tons of the month (DOs issued, or invoiced — setting TARGET_ACHIEVEMENT_BASIS) vs target / addition / special per customer and city (BR-INC-02)',
        params: zParams,
        response: {
          200: zAchievement,
        },
      },
    },
    async (request) =>
      app.db.read(
        (tx) => svc.achievement(tx, request.params.brnch, request.params.serno),
        request.txOpts('targets.achievement'),
      ),
  );

  app.post(
    '/targets/:brnch/:serno/incentive',
    {
      config: { permission: P.incentive.commit },
      schema: {
        tags,
        summary:
          'BR-INC-06: work out the target incentive now (the worker does it after the month ends; use this after a FAILED run) — posts one credit note per customer that earned one → the achievement',
        params: zParams,
        response: { 200: zAchievement },
      },
    },
    async (request) =>
      app.db.withTx(
        (tx) => svc.runIncentive(tx, actor(request), request.params.brnch, request.params.serno),
        request.txOpts('targets.incentive'),
      ),
  );

  const zIncRow = z.object({
    brnch: z.number(),
    serno: z.string(),
    month: z.string(),
    monthOver: z.boolean(),
    slabSheet: zN,
    customerCode: z.string(),
    customerName: zN,
    qty: z.string(),
    achievedTon: z.string(),
    pct: zN,
    amount: z.string(),
    noteSrlNo: zN,
  });

  app.get(
    '/targets/incentives',
    {
      config: { permission: P.incentive.view },
      schema: {
        tags,
        summary:
          'BR-INC-06: every customer with a monthly target whose month falls in the date range, with the incentive earned / paid',
        querystring: z.object({
          dateFrom: zIsoDate,
          dateTo: zIsoDate,
          brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
        }),
        response: { 200: z.object({ items: z.array(zIncRow) }) },
      },
    },
    async (request) => {
      const branches = resolveListBranches(
        {
          brnch: request.session.brnch,
          allowedBranches: await request.authz.branchesWith(P.incentive.view),
        },
        request.query.brnch,
      );
      return app.db.read(
        (tx) =>
          svc.incentiveList(tx, {
            branches,
            dateFrom: request.query.dateFrom,
            dateTo: request.query.dateTo,
            now: app.clock.now(),
          }),
        request.txOpts('targets.incentives'),
      );
    },
  );

  app.post(
    '/targets/incentives/pay',
    {
      config: { permission: P.incentive.commit },
      schema: {
        tags,
        summary:
          'BR-INC-06: post the target incentive of the selected customers — one credit note each, straight to the ledgers',
        body: z.object({
          items: z
            .array(
              z.object({
                brnch: zBrnch,
                serno: z.string().regex(/^\d{1,8}$/),
                customerCode: z.string().trim().min(1).max(11),
              }),
            )
            .min(1)
            .max(1000),
        }),
        response: { 200: z.object({ notes: z.number() }) },
      },
    },
    async (request) => {
      const ok = await request.authz.branchesWith(P.incentive.commit);
      const bad = request.body.items.find((x) => !ok.includes(x.brnch));
      if (bad) throw Errors.forbidden(`No incentive.commit permission in branch ${bad.brnch}`);
      return app.db.withTx(
        (tx) => svc.payIncentives(tx, actor(request), request.body.items),
        request.txOpts('targets.incentives-pay'),
      );
    },
  );
}
