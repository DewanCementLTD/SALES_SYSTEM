// /api/v1/reports (API_SPEC §16, TASKS P5-01): report list, on-screen JSON, PDF / Excel render
// jobs, job status. Permission per report: report.<code> in every branch read; several branches
// at once ("all") also needs report.merge_branches; render needs report.export.
import { randomUUID } from 'node:crypto';
import { P, REPORTS, REPORT_CODES, reportPermission, zRenderRequest } from '@dcl/shared';
import { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { enqueue } from '../outbox/service.js';
import * as svc from './service.js';

const tags = ['reports'];
const zCode = z.object({ code: z.enum(/** @type {[string, ...string[]]} */ (REPORT_CODES)) });
const zColumn = z.object({
  key: z.string(),
  header: z.string(),
  kind: z.string(),
  width: z.number().optional(),
});
const zDoc = z.object({
  code: z.string(),
  title: z.string(),
  legacyCode: z.string().nullable(),
  params: z.record(z.string(), z.unknown()),
  paramText: z.string(),
  branches: z.array(z.number()),
  generatedAt: z.string(),
  columns: z.array(zColumn),
  groups: z.array(
    z.object({
      title: z.string(),
      columns: z.array(zColumn).optional(),
      opening: z.record(z.string(), z.unknown()).optional(),
      rows: z.array(z.record(z.string(), z.unknown())),
      totals: z.record(z.string(), z.unknown()).nullable().optional(),
      closing: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  totals: z.record(z.string(), z.unknown()).nullable(),
});

/** @param {import('fastify').FastifyInstance} app */
export default async function reportRoutes(app) {
  /** Validated params + the branches the user may read for this report (403 otherwise). */
  async function resolve(request, code, raw, { exporting = false } = {}) {
    const def = REPORTS[code];
    if (!svc.builtReports().includes(code))
      throw Errors.invalidState(`${code.toUpperCase()} ${def.title} is not built yet`);
    const parsed = def.params.safeParse(raw ?? {});
    if (!parsed.success)
      throw Errors.validation(
        'Report parameters are not valid',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    const p = parsed.data;
    const need = [reportPermission(code), ...(exporting ? [P.report.export] : [])];
    const allowed = await request.authz.allowedBranches();
    let branches;
    if (p.brnch === 'all') {
      const perms = await request.authz.permissions(request.session.brnch);
      if (!perms.has(P.report.merge_branches))
        throw Errors.forbidden('You need report.merge_branches to run a report for all branches');
      branches = [];
      for (const b of allowed)
        if (
          need.every((k) => perms.has(k)) &&
          (await request.authz.permissions(b)).has(reportPermission(code))
        )
          branches.push(b);
    } else {
      const b = p.brnch ?? request.session.brnch;
      if (!allowed.includes(b)) throw Errors.branchForbidden(b);
      const perms = await request.authz.permissions(b);
      const missing = need.find((k) => !perms.has(k));
      if (missing) throw Errors.forbidden(`You need ${missing} for this report`);
      branches = [b];
    }
    if (!branches.length) throw Errors.forbidden(`You need ${reportPermission(code)}`);
    return { params: p, branches };
  }

  app.get(
    '/reports',
    {
      schema: {
        tags,
        summary: 'Reports R1–R13 with whether they are built and whether I may run / export them',
        response: {
          200: z.object({
            items: z.array(
              z.object({
                code: z.string(),
                title: z.string(),
                legacyCode: z.string().nullable(),
                groupBy: z.string(),
                form: z.array(z.string()),
                built: z.boolean(),
                allowed: z.boolean(),
                canExport: z.boolean(),
              }),
            ),
            canMerge: z.boolean(),
          }),
        },
      },
    },
    async (request) => {
      const perms = await request.authz.permissions(request.session.brnch);
      const built = svc.builtReports();
      return {
        items: REPORT_CODES.map((c) => ({
          code: c,
          title: REPORTS[c].title,
          legacyCode: REPORTS[c].legacyCode ?? null,
          groupBy: REPORTS[c].groupBy,
          form: REPORTS[c].form,
          built: built.includes(c),
          allowed: perms.has(reportPermission(c)),
          canExport: perms.has(reportPermission(c)) && perms.has(P.report.export),
        })),
        canMerge: perms.has(P.report.merge_branches),
      };
    },
  );

  app.get(
    '/reports/:code',
    {
      schema: {
        tags,
        summary:
          'Run a report for the screen (report.<code>; brnch=all needs report.merge_branches)',
        params: zCode,
        querystring: z.record(z.string(), z.string()),
        response: { 200: zDoc },
      },
    },
    async (request) => {
      const { code } = request.params;
      const { params, branches } = await resolve(request, code, request.query);
      return app.db.read(
        (tx) => svc.buildReport(tx, code, params, { branches, now: app.clock.now() }),
        request.txOpts(`reports.${code}`),
      );
    },
  );

  app.post(
    '/reports/:code/render',
    {
      schema: {
        tags,
        summary:
          'Queue a PDF (letterhead) or Excel file of the report (report.<code> + report.export) → jobId',
        params: zCode,
        body: zRenderRequest,
        response: { 202: z.object({ jobId: z.string() }) },
      },
    },
    async (request, reply) => {
      const { code } = request.params;
      const { params, branches } = await resolve(request, code, request.body.params, {
        exporting: true,
      });
      const jobId = randomUUID();
      const now = app.clock.now();
      const { format } = request.body;
      await app.db.withTx(
        (tx) =>
          enqueue(tx, {
            brnch: request.session.brnch,
            eventType: format === 'pdf' ? 'PDF_REPORT' : 'EXCEL_REPORT',
            aggregateType: 'REPORT_JOB',
            aggregateKey: `${request.session.usrid}|${jobId}`,
            channel: 'JOB',
            dedupKey: `REPORT|${jobId}`,
            payload: {
              report: { code, params, branches, format },
              entity: 'REPORT',
              entityKey: `job|${jobId}`,
              fileName: `${code.toUpperCase()}-${params.from ?? params.asOf ?? ''}-${params.to ?? ''}.${format}`,
              requestedBy: request.session.usrid,
            },
            now,
          }),
        request.txOpts('reports.render'),
      );
      return reply.status(202).send({ jobId });
    },
  );

  app.get(
    '/jobs/:jobId',
    {
      schema: {
        tags,
        summary: 'Status of my render job → attId of the file once ready (open via /files/{attId})',
        params: z.object({ jobId: z.string().uuid() }),
        response: {
          200: z.object({
            status: z.enum(['PENDING', 'PROCESSING', 'DONE', 'FAILED']),
            attId: z.number().nullable(),
            error: z.string().nullable(),
          }),
        },
      },
    },
    async (request) => {
      const { jobId } = request.params;
      return app.db.read(async (tx) => {
        const job = await tx.one(
          `SELECT STATUS, LAST_ERROR FROM NOTIFICATION_OUTBOX
            WHERE AGGREGATE_TYPE = 'REPORT_JOB' AND AGGREGATE_KEY = :k`,
          { k: `${request.session.usrid}|${jobId}` },
        );
        if (!job) throw Errors.notFound('Job'); // someone else's job is not found either
        const att = await tx.one(
          `SELECT MAX(ATT_ID) AS ID FROM ATTACHMENT WHERE ENTITY = 'REPORT' AND ENTITY_KEY = :k`,
          { k: `job|${jobId}` },
        );
        const attId = att?.ID ? Number(att.ID) : null;
        const status = attId
          ? 'DONE'
          : job.STATUS === 'FAILED' || job.STATUS === 'DEAD'
            ? 'FAILED'
            : job.STATUS === 'PROCESSING'
              ? 'PROCESSING'
              : 'PENDING';
        return { status, attId, error: status === 'FAILED' ? (job.LAST_ERROR ?? null) : null };
      }, request.txOpts('reports.job'));
    },
  );
}
