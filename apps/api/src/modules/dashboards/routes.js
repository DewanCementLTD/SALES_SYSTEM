// /api/v1/dashboards/{sales|plant|management} (API_SPEC §16, PRD 4.17, TASKS P5-09). Read-only
// KPIs; the web refreshes every 30 s and on the dashboard.* SSE events (plugins/sse.js).
import { P } from '@dcl/shared';
import { z } from 'zod';
import { resolveListBranches } from '../../lib/branch-scope.js';
import * as svc from './service.js';

const tags = ['dashboards'];
const zN = z.string().nullable();
const zPct = z.number().nullable();
const zBranchQuery = z.object({
  brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
});
const zAge = z.array(z.object({ key: z.string(), label: z.string(), count: z.number() }));
const zDay = z.array(z.object({ day: z.string(), value: z.string() }));

const zSales = z.object({
  asOf: z.date(),
  today: z.string(),
  srfPending: z.object({ count: z.number(), byAge: zAge }),
  ocPending: z.object({
    count: z.number(),
    byStatus: z.array(z.object({ status: z.string(), count: z.number(), value: z.string() })),
    byAge: zAge,
  }),
  ocShort: z.object({
    count: z.number(),
    shortfall: z.string(),
    customers: z.array(
      z.object({
        brnch: z.number(),
        customerCode: z.string(),
        customerName: zN,
        ocCount: z.number(),
        value: z.string(),
        available: z.string(),
        shortfall: z.string(),
      }),
    ),
  }),
  brvUnverified: z.object({
    count: z.number(),
    amount: z.string(),
    oldestDays: z.number().nullable(),
  }),
  permitsPendingCfo: z.object({ count: z.number(), value: z.string() }),
});

const zPlant = z.object({
  asOf: z.date(),
  today: z.string(),
  brnch: z.number(),
  trucksInside: z.object({
    count: z.number(),
    stages: z.array(
      z.object({
        status: z.string(),
        count: z.number(),
        maxWaitMin: z.number().nullable(),
        avgWaitMin: z.number().nullable(),
      }),
    ),
    longest: z.array(
      z.object({
        gpId: z.number(),
        vehicleNo: z.string(),
        status: z.string(),
        customerName: zN,
        waitMin: z.number(),
      }),
    ),
  }),
  dispatchToday: z.object({
    tons: z.string(),
    invoices: z.number(),
    target: z.string(),
    pct: zPct,
    byProduct: z.array(
      z.object({ productCode: z.string(), tons: z.string(), invoices: z.number() }),
    ),
  }),
  exitedToday: z.number(),
  overridesToday: z.object({
    count: z.number(),
    items: z.array(
      z.object({
        gpId: z.number(),
        vehicleNo: z.string(),
        varianceKg: z.number().nullable(),
        variancePct: zN,
        status: z.string(),
      }),
    ),
  }),
  manualWeightsToday: z.number(),
  fbr: z.object({
    pending: z.number(),
    rejected: z.number(),
    rejectedItems: z.array(
      z.object({
        invoiceNo: z.string(),
        invoiceYear: z.number(),
        invoiceDate: z.date(),
        customerCode: z.string(),
        customerName: zN,
      }),
    ),
  }),
  notificationsFailed: z.number(),
});

const zManagement = z.object({
  asOf: z.date(),
  today: z.string(),
  month: z.object({ from: z.string(), to: z.string(), day: z.number(), days: z.number() }),
  dispatch: z.object({
    tons: z.string(),
    monthTarget: z.string(),
    targetToDate: z.string(),
    pct: zPct,
    pctOfMonth: zPct,
    daily: zDay,
    byProduct: z.array(z.object({ productCode: z.string(), tons: z.string(), value: z.string() })),
    byZone: z.array(
      z.object({
        zoneCode: zN,
        zoneName: zN,
        tons: z.string(),
        target: zN,
        pct: zPct,
      }),
    ),
  }),
  collection: z.object({ amount: z.string(), receipts: z.number(), daily: zDay }),
  balances: z.object({
    receivables: z.string(),
    receivableCustomers: z.number(),
    advances: z.string(),
    advanceCustomers: z.number(),
  }),
  ledgerRecon: z.array(
    z.object({
      brnch: z.number(),
      runId: z.number().nullable(),
      status: zN,
      runDate: zN,
      diffCount: z.number(),
      diffTotal: z.string(),
    }),
  ),
  topCustomers: z.array(
    z.object({
      brnch: z.number(),
      customerCode: z.string(),
      customerName: zN,
      tons: z.string(),
      value: z.string(),
    }),
  ),
});

/** @param {import('fastify').FastifyInstance} app */
export default async function dashboardRoutes(app) {
  const branchesFor = async (request, perm, brnch) =>
    resolveListBranches(
      {
        brnch: request.session.brnch,
        allowedBranches: await request.authz.branchesWith(perm),
      },
      brnch,
    );

  app.get(
    '/dashboards/sales',
    {
      config: { permission: P.dashboard.sales },
      schema: {
        tags,
        summary: 'Pending SRF/OC by age, OCs short of balance, BRVs to verify, permits at CFO',
        querystring: zBranchQuery,
        response: { 200: zSales },
      },
    },
    async (request) => {
      const branches = await branchesFor(request, P.dashboard.sales, request.query.brnch);
      return app.db.read(
        (tx) => svc.sales(tx, { branches, now: app.clock.now() }),
        request.txOpts('dashboard.sales'),
      );
    },
  );

  app.get(
    '/dashboards/plant',
    {
      config: { permission: P.dashboard.plant },
      schema: {
        tags,
        summary: "Trucks inside by stage, today's dispatch vs target, overrides, FBR (one branch)",
        querystring: z.object({ brnch: z.coerce.number().int().optional() }),
        response: { 200: zPlant },
      },
    },
    async (request) => {
      const [brnch] = await branchesFor(request, P.dashboard.plant, request.query.brnch);
      return app.db.read(
        (tx) => svc.plant(tx, { brnch, now: app.clock.now() }),
        request.txOpts('dashboard.plant'),
      );
    },
  );

  app.get(
    '/dashboards/management',
    {
      config: { permission: P.dashboard.management },
      schema: {
        tags,
        summary: 'Dispatch MTD vs target, collection MTD, receivables/advances, top customers',
        querystring: zBranchQuery,
        response: { 200: zManagement },
      },
    },
    async (request) => {
      const branches = await branchesFor(request, P.dashboard.management, request.query.brnch);
      return app.db.read(
        (tx) => svc.management(tx, { branches, now: app.clock.now() }),
        request.txOpts('dashboard.management'),
      );
    },
  );
}
