// /api/v1/tax-withheld (TASKS P4-05): tax withheld by customers and the challans received
// (BR-TWH-04). note.view / note.create until a tax-withheld permission is agreed (see service.js).
// /customers/{brnch}/{code}/tax-certs: the customer's tax certificates (BR-TWH-01).
import {
  P,
  businessDate,
  zBrnch,
  zCustomerTaxCert,
  zIsoDate,
  zPageQuery,
  zReason,
  zTaxCertificate,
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
  customerCode: z.string(),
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
const zCustParams = z.object({ brnch: zBrnch, code: z.string().min(1).max(11) });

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
    'certificate',
    zTaxCertificate,
    'Record a tax challan received against the entry (total never above the amount withheld); writes a DRAFT withholding-tax credit note (NOTE_TYPE_WHT, BR-TWH-04)',
    (tx, a, id, b) => svc.addCertificate(tx, a, id, b),
    zEntry.extend({ noteSrlNo: z.string() }),
  );
  onEntry(
    'reverse',
    z.object({ reason: zReason }),
    'Cancel a wrong entry with a reversing entry (no certificate on it yet) → the reversing entry',
    (tx, a, id, b) => svc.reverse(tx, a, id, b.reason),
  );

  // ------------------------------------------------ customer tax certificates (BR-TWH-01)
  app.get(
    '/customers/:brnch/:code/tax-certs',
    {
      config: { permission: P.customer.view },
      schema: {
        tags,
        summary: 'Tax certificates of a customer (newest first) and those in effect today',
        params: zCustParams,
        response: {
          200: z.object({
            items: z.array(zCert),
            inEffect: z.object({ IT: zCert.nullable(), ST: zCert.nullable() }),
          }),
        },
      },
    },
    async (request) => {
      const { brnch, code } = request.params;
      return app.db.read(async (tx) => {
        const today = businessDate(app.clock.now());
        return {
          items: await svc.listCerts(tx, brnch, code),
          inEffect: await svc.certsOn(tx, brnch, code, today),
        };
      }, request.txOpts('taxcert.list'));
    },
  );

  app.post(
    '/customers/:brnch/:code/tax-certs',
    {
      config: { permission: P.customer.update },
      schema: {
        tags,
        summary: 'Add a tax certificate (periods of one kind may not overlap)',
        params: zCustParams,
        body: zCustomerTaxCert,
        response: { 201: zCert },
      },
    },
    async (request, reply) => {
      const { brnch, code } = request.params;
      const c = await app.db.withTx(
        (tx) => svc.createCert(tx, actor(request), brnch, code, request.body),
        request.txOpts('taxcert.create'),
      );
      return reply.status(201).send(c);
    },
  );

  app.post(
    '/tax-certs/:certId/cancel',
    {
      config: { permission: P.customer.update },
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
        if (!(await request.authz.permissions(c.brnch)).has(P.customer.update))
          throw Errors.notFound(`Tax certificate ${request.params.certId}`);
        return svc.cancelCert(tx, actor(request), c.certId, request.body.reason);
      }, request.txOpts('taxcert.cancel')),
  );
}
