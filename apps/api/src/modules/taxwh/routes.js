// /api/v1/tax-withheld (TASKS P4-05): tax withheld by customers on their BRVs (register, not the
// ledger) and where each BRV's challan stands (BR-TWH-05). /tax-challans: the income tax / sales
// tax forms — a challan against BRV entries posts a withholding-tax credit note (BR-TWH-04).
// /tax-certs: DCL's own certificates, covering all customers (BR-TWH-01). note.view / note.create
// until a tax-withheld permission is agreed (see service.js).
import {
  P,
  businessDate,
  zBrnch,
  zIsoDate,
  zPageQuery,
  zReason,
  zTaxChallan,
  zTaxExemptCert,
  zTaxWithheldCreate,
} from '@dcl/shared';
import { z } from 'zod';
import { resolveListBranches } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import * as svc from './service.js';

const tags = ['tax-withheld'];
const zN = z.string().nullable();
const zEntry = z.object({
  twId: z.number(),
  brnch: z.number(),
  customerCode: z.string(),
  customerName: zN,
  taxKind: z.enum(['IT', 'ST']),
  docType: zN,
  docNo: zN,
  date: z.string(),
  amount: z.string(),
  certReceived: z.string(),
  outstanding: z.string(),
  remarks: zN,
  createdBy: z.string(),
  createdOn: z.date(),
  reversedBy: z.number().nullable(),
  challanStatus: z.enum(['PENDING', 'PARTIAL', 'RECEIVED', 'REVERSED']),
});
const zKind = z.enum(['IT', 'ST']);
const zChallanRow = z.object({
  brnch: z.number(),
  taxKind: zKind,
  challanNo: z.string(),
  challanDate: z.string(),
  customerCode: z.string(),
  customerName: zN,
  brvs: z.number(),
  amount: z.string(),
  noteSrlNo: zN,
  remarks: zN,
  createdBy: z.string(),
  createdOn: z.date(),
});
const zChallanOne = zChallanRow.extend({
  lines: z.array(
    z.object({
      twId: z.number(),
      docType: zN,
      docNo: zN,
      date: z.string(),
      withheld: z.string(),
      amount: z.string(),
    }),
  ),
});
const zId = z.object({ twId: z.coerce.number().int().positive() });
const zChallan = z.object({
  chId: z.number(),
  challanNo: z.string(),
  challanDate: z.string(),
  amount: z.string(),
  noteSrlNo: zN,
  remarks: zN,
  createdBy: z.string(),
  createdOn: z.date(),
});
const zCert = z.object({
  certId: z.number(),
  brnch: z.number(),
  taxKind: z.enum(['IT', 'ST']),
  certNo: z.string(),
  validFrom: z.string(),
  validTo: z.string(),
  remarks: zN,
  status: z.string(),
  rowVer: z.number(),
  createdBy: z.string(),
  createdOn: z.date(),
  cancelledBy: zN,
  cancelledOn: z.date().nullable(),
  cancelReason: zN,
});

/** @param {import('fastify').FastifyInstance} app */
export default async function taxWithheldRoutes(app) {
  const actor = (request) => ({
    usrid: request.session.usrid,
    now: app.clock.now(),
    audit: request.ctx(),
  });

  app.get(
    '/tax-withheld',
    {
      config: { permission: P.note.view },
      schema: {
        tags,
        summary: 'Tax withheld entries of my branches, newest first',
        querystring: zPageQuery.extend({
          brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
          customer: z.string().max(11).optional(),
          kind: z.enum(['IT', 'ST']).optional(),
          status: z.enum(['PENDING', 'PARTIAL', 'RECEIVED', 'OPEN']).optional(),
          from: zIsoDate.optional(),
          to: zIsoDate.optional(),
        }),
        response: {
          200: z.object({
            items: z.array(zEntry),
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
          allowedBranches: await request.authz.branchesWith(P.note.view),
        },
        brnch,
      );
      return app.db.read((tx) => svc.list(tx, { branches, ...rest }), request.txOpts('taxwh.list'));
    },
  );

  app.get(
    '/tax-withheld/summary',
    {
      config: { permission: P.note.view },
      schema: {
        tags,
        summary:
          'Per customer and tax kind (my branch): withheld, certificates received, outstanding',
        querystring: z.object({ asOf: zIsoDate.optional() }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                customerCode: z.string(),
                customerName: zN,
                taxKind: z.enum(['IT', 'ST']),
                amount: z.string(),
                certReceived: z.string(),
                outstanding: z.string(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      items: await app.db.read(
        (tx) => svc.summary(tx, { brnch: request.session.brnch, asOf: request.query.asOf }),
        request.txOpts('taxwh.summary'),
      ),
    }),
  );

  app.get(
    '/tax-withheld/challan-summary',
    {
      config: { permission: P.note.view },
      schema: {
        tags,
        summary:
          'BR-TWH-05: per tax kind (my branch), how many BRVs have their tax challan and how many not',
        querystring: z.object({ from: zIsoDate.optional(), to: zIsoDate.optional() }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                taxKind: zKind,
                received: z.number(),
                partial: z.number(),
                pending: z.number(),
                withheld: z.string(),
                challans: z.string(),
                outstanding: z.string(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      items: await app.db.read(
        (tx) => svc.challanSummary(tx, { brnch: request.session.brnch, ...request.query }),
        request.txOpts('taxwh.chsummary'),
      ),
    }),
  );

  app.post(
    '/tax-withheld',
    {
      config: { permission: P.note.create },
      schema: {
        tags,
        summary: 'Record tax withheld by a customer of my branch (IT / ST)',
        body: zTaxWithheldCreate,
        response: { 201: zEntry },
      },
    },
    async (request, reply) => {
      const e = await app.db.withTx(
        (tx) => svc.create(tx, actor(request), request.session.brnch, request.body),
        request.txOpts('taxwh.create'),
      );
      return reply.status(201).send(e);
    },
  );

  app.get(
    '/tax-withheld/:twId',
    {
      config: { permission: P.note.view },
      schema: {
        tags,
        summary: 'One entry with its challans (BR-TWH-04)',
        params: zId,
        response: { 200: zEntry.extend({ challans: z.array(zChallan) }) },
      },
    },
    async (request) =>
      app.db.read(async (tx) => {
        const e = await svc.getEntry(tx, request.params.twId);
        if (!(await request.authz.permissions(e.brnch)).has(P.note.view))
          throw Errors.notFound(`Tax withheld entry ${request.params.twId}`);
        return { ...e, challans: await svc.challansOf(tx, e.twId) };
      }, request.txOpts('taxwh.get')),
  );

  /** entry of a branch where the user holds note.create, else 404 */
  const onEntry = (path, body, summary, fn, response = zEntry) =>
    app.post(
      `/tax-withheld/:twId/${path}`,
      {
        config: { permission: P.note.create },
        schema: { tags, summary, params: zId, body, response: { 200: response } },
      },
      async (request) =>
        app.db.withTx(
          async (tx) => {
            const e = await svc.getEntry(tx, request.params.twId);
            if (!(await request.authz.permissions(e.brnch)).has(P.note.create))
              throw Errors.notFound(`Tax withheld entry ${request.params.twId}`);
            return fn(tx, actor(request), request.params.twId, request.body);
          },
          request.txOpts(`taxwh.${path}`),
        ),
    );

  onEntry(
    'reverse',
    z.object({ reason: zReason }),
    'Cancel a wrong entry with a reversing entry (no challan on it yet) → the reversing entry',
    (tx, a, id, b) => svc.reverse(tx, a, id, b.reason),
  );

  // ------------------------------------- tax challans: income tax / sales tax forms (BR-TWH-04)
  app.get(
    '/tax-challans',
    {
      config: { permission: P.note.view },
      schema: {
        tags,
        summary: 'Tax challans recorded in my branches, newest first',
        querystring: zPageQuery.extend({
          brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
          kind: zKind.optional(),
          customer: z.string().max(11).optional(),
        }),
        response: {
          200: z.object({
            items: z.array(zChallanRow),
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
          allowedBranches: await request.authz.branchesWith(P.note.view),
        },
        brnch,
      );
      return app.db.read(
        (tx) => svc.listChallans(tx, { branches, ...rest }),
        request.txOpts('taxch.list'),
      );
    },
  );

  app.get(
    '/tax-challans/:brnch/:kind/:challanNo',
    {
      config: { permission: P.note.view },
      schema: {
        tags,
        summary: 'One challan with the BRV entries it covers',
        params: z.object({ brnch: zBrnch, kind: zKind, challanNo: z.string().min(1).max(60) }),
        response: { 200: zChallanOne },
      },
    },
    async (request) => {
      const { brnch, kind, challanNo } = request.params;
      return app.db.read(
        (tx) => svc.getChallan(tx, brnch, kind, challanNo),
        request.txOpts('taxch.get'),
      );
    },
  );

  app.post(
    '/tax-challans',
    {
      config: { permission: P.note.create },
      schema: {
        tags,
        summary:
          'Income tax / sales tax form: record a challan against BRV entries of a customer (my branch); posts one withholding-tax credit note (NOTE_TYPE_WHT) to the ledgers at once',
        body: zTaxChallan,
        response: { 201: zChallanOne.extend({ noteStatus: z.string() }) },
      },
    },
    async (request, reply) => {
      const ch = await app.db.withTx(
        (tx) => svc.recordChallan(tx, actor(request), request.session.brnch, request.body),
        request.txOpts('taxch.create'),
      );
      return reply.status(201).send(ch);
    },
  );

  // ---------------------------- DCL tax (exemption) certificates, all customers (BR-TWH-01)
  app.get(
    '/tax-certs/:brnch',
    {
      config: { permission: P.brv.view },
      schema: {
        tags,
        summary: "DCL's tax certificates of a branch (newest first) and those in effect on a date",
        params: z.object({ brnch: zBrnch }),
        querystring: z.object({ date: zIsoDate.optional() }),
        response: {
          200: z.object({
            items: z.array(zCert),
            inEffect: z.object({ IT: zCert.nullable(), ST: zCert.nullable() }),
          }),
        },
      },
    },
    async (request) => {
      const { brnch } = request.params;
      const date = request.query.date ?? businessDate(app.clock.now());
      return app.db.read(
        async (tx) => ({
          items: await svc.listCerts(tx, brnch),
          inEffect: await svc.certsOn(tx, brnch, date),
        }),
        request.txOpts('taxcert.list'),
      );
    },
  );

  app.post(
    '/tax-certs/:brnch',
    {
      config: { permission: P.note.create },
      schema: {
        tags,
        summary: 'Add a DCL tax certificate (periods of one kind may not overlap)',
        params: z.object({ brnch: zBrnch }),
        body: zTaxExemptCert,
        response: { 201: zCert },
      },
    },
    async (request, reply) => {
      const c = await app.db.withTx(
        (tx) => svc.createCert(tx, actor(request), request.params.brnch, request.body),
        request.txOpts('taxcert.create'),
      );
      return reply.status(201).send(c);
    },
  );

  app.post(
    '/tax-certs/:certId/cancel',
    {
      config: { permission: P.note.create },
      schema: {
        tags,
        summary: 'Cancel a wrong tax certificate (never deleted)',
        params: z.object({ certId: z.coerce.number().int().positive() }),
        body: z.object({ reason: zReason }),
        response: { 200: zCert },
      },
    },
    async (request) =>
      app.db.withTx(async (tx) => {
        const c = await svc.getCert(tx, request.params.certId);
        if (!(await request.authz.permissions(c.brnch)).has(P.note.create))
          throw Errors.notFound(`Tax certificate ${request.params.certId}`);
        return svc.cancelCert(tx, actor(request), c.certId, request.body.reason);
      }, request.txOpts('taxcert.cancel')),
  );
}
