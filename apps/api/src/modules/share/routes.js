// /api/v1/share/*, /api/v1/s/{token}, /api/v1/me/mail-account (API_SPEC §16, TASKS P5-08,
// REQUIREMENTS_SPEC 10.4). The share permission is checked per file: `<doc>.share` of the stored
// file's entity in the file's branch (`report.share` for reports), see SHARE_SOURCES.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
  P,
  SHARE_CHANNELS,
  zIsoDate,
  zMailAccount,
  zPage,
  zPageQuery,
  zShareEmail,
  zShareToken,
  zShareWhatsapp,
} from '@dcl/shared';
import { z } from 'zod';
import { branchFilter } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { paginate } from '../../lib/oracle/paginate.js';
import { recordAudit } from '../audit/service.js';
import * as svc from './service.js';

const tags = ['share'];
const zAccount = z
  .object({
    email: z.string(),
    smtpHost: z.string(),
    smtpPort: z.number(),
    smtpUser: z.string(),
    useTls: z.boolean(),
    active: z.boolean(),
    hasPassword: z.boolean(),
  })
  .nullable();
const zLogRow = z.object({
  shareId: z.number(),
  brnch: z.number(),
  sentOn: z.date(),
  usrid: z.string(),
  code: z.string(),
  customerCode: z.string().nullable(),
  channel: z.string(),
  recipient: z.string(),
  fileName: z.string().nullable(),
  linkExpires: z.date().nullable(),
  status: z.string(),
  error: z.string().nullable(),
});

/** @param {import('fastify').FastifyInstance} app */
export default async function shareRoutes(app) {
  const source = (request, attId, customerCode) =>
    app.db.read(
      (tx) => svc.loadSource(tx, request.authz, attId, customerCode),
      request.txOpts('share.source'),
    );

  app.get(
    '/share/prepare',
    {
      schema: {
        tags,
        summary:
          'Defaults of the share dialog for a stored PDF: recipients from the customer, subject/body/message from the templates',
        querystring: z.object({
          attId: z.coerce.number().int().positive(),
          customerCode: z.string().max(20).optional(),
        }),
        response: {
          200: z.object({
            attId: z.number(),
            brnch: z.number(),
            code: z.string(),
            title: z.string(),
            fileName: z.string(),
            customer: z.object({ code: z.string(), name: z.string().nullable() }).nullable(),
            email: z.object({
              to: z.array(z.string()),
              subject: z.string(),
              body: z.string(),
              from: z.string().nullable(),
            }),
            whatsapp: z.object({
              phone: z.string().nullable(),
              message: z.string(),
              linkDays: z.number(),
            }),
          }),
        },
      },
    },
    async (request) => {
      const src = await source(request, request.query.attId, request.query.customerCode);
      return app.db.read(
        (tx) => svc.prepare(tx, src, { usrid: request.session.usrid, now: app.clock.now() }),
        request.txOpts('share.prepare'),
      );
    },
  );

  app.post(
    '/share/email',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags,
        summary:
          "E-mail a stored PDF from the user's own mail account (sent at once; result logged in SHARE_LOG)",
        body: zShareEmail,
        response: {
          200: z.object({
            shareId: z.number(),
            status: z.enum(['SENT', 'FAILED']),
            error: z.string().nullable(),
          }),
        },
      },
    },
    async (request) => {
      const src = await source(request, request.body.attId, request.body.customerCode);
      return svc.sendEmail(
        {
          db: app.db,
          mailer: app.mailer,
          encKey: app.config.APP_ENC_KEY,
          storageDir: app.config.STORAGE_DIR,
        },
        request.ctx(),
        src,
        request.body,
        { now: app.clock.now(), txOpts: request.txOpts('share.email') },
      );
    },
  );

  app.post(
    '/share/whatsapp-link',
    {
      schema: {
        tags,
        summary:
          'Make a 7-day download link (BR-NTF-04) and the wa.me URL that opens the chat with the message; the user presses Send',
        body: zShareWhatsapp,
        response: {
          200: z.object({
            shareId: z.number(),
            link: z.string(),
            expiresOn: z.date(),
            message: z.string(),
            waUrl: z.string(),
          }),
        },
      },
    },
    async (request) => {
      const src = await source(request, request.body.attId, request.body.customerCode);
      return app.db.withTx(
        (tx) =>
          svc.whatsappLink(tx, request.ctx(), src, request.body, {
            now: app.clock.now(),
            baseUrl: app.config.PUBLIC_BASE_URL,
          }),
        request.txOpts('share.whatsapp'),
      );
    },
  );

  app.post(
    '/share/file',
    {
      schema: {
        tags,
        summary: 'Log a PDF handed to the Windows share panel (Share PDF button)',
        body: z.object({
          attId: z.number().int().positive(),
          customerCode: z.string().max(20).optional(),
        }),
        response: { 200: z.object({ shareId: z.number() }) },
      },
    },
    async (request) => {
      const src = await source(request, request.body.attId, request.body.customerCode);
      const shareId = await app.db.withTx(
        (tx) => svc.fileShared(tx, request.ctx(), src, app.clock.now()),
        request.txOpts('share.file'),
      );
      return { shareId };
    },
  );

  app.get(
    '/share/log',
    {
      config: { permission: P.report.share },
      schema: {
        tags,
        summary: 'Share log: every e-mail, WhatsApp link and file share (newest first)',
        querystring: zPageQuery.extend({
          brnch: z.union([z.literal('all'), z.coerce.number().int()]).optional(),
          channel: z.enum(/** @type {[string, ...string[]]} */ (SHARE_CHANNELS)).optional(),
          customer: z.string().max(20).optional(),
          user: z.string().max(20).optional(),
          from: zIsoDate.optional(),
          to: zIsoDate.optional(),
        }),
        response: { 200: zPage(zLogRow) },
      },
    },
    async (request) => {
      const q = request.query;
      const mine = await request.authz.branchesWith(P.report.share);
      const branches =
        q.brnch === 'all' ? mine : mine.filter((b) => b === (q.brnch ?? request.session.brnch));
      const bf = branchFilter('BRNCH', branches);
      const binds = { ...bf.binds };
      const where = [bf.sql];
      if (q.channel) {
        where.push('CHANNEL = :ch');
        binds.ch = q.channel;
      }
      if (q.customer) {
        where.push('CUSTOMER_CODE = :cust');
        binds.cust = q.customer;
      }
      if (q.user) {
        where.push('UPPER(USRID) = UPPER(:usr)');
        binds.usr = q.user;
      }
      if (q.from) {
        where.push(`SENT_ON >= TO_DATE(:dfrom, 'YYYY-MM-DD')`);
        binds.dfrom = q.from;
      }
      if (q.to) {
        where.push(`SENT_ON < TO_DATE(:dto, 'YYYY-MM-DD') + 1`);
        binds.dto = q.to;
      }
      const res = await app.db.read(
        (tx) =>
          paginate(tx, {
            sql: `SELECT ID, BRNCH, SENT_ON, USRID, REPORT_CODE, CUSTOMER_CODE, CHANNEL, RECIPIENT,
                         FILE_NAME, LINK_EXPIRES, STATUS, ERROR_MSG
                    FROM SHARE_LOG WHERE ${where.join(' AND ')} ORDER BY SENT_ON DESC, ID DESC`,
            binds,
            page: q.page,
            pageSize: q.pageSize,
          }),
        request.txOpts('share.log'),
      );
      return {
        ...res,
        items: res.items.map((r) => ({
          shareId: Number(r.ID),
          brnch: Number(r.BRNCH),
          sentOn: r.SENT_ON,
          usrid: r.USRID,
          code: r.REPORT_CODE,
          customerCode: r.CUSTOMER_CODE,
          channel: r.CHANNEL,
          recipient: r.RECIPIENT,
          fileName: r.FILE_NAME,
          linkExpires: r.LINK_EXPIRES,
          status: r.STATUS,
          error: r.ERROR_MSG,
        })),
      };
    },
  );

  // Public download behind a share link: no sign-in, rate-limited, PDF only, audited.
  app.get(
    '/s/:token',
    {
      config: { public: true, csrf: false, rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags,
        summary: 'Shared PDF (public link, valid LINK_EXPIRY_DAYS days; 410 when expired)',
        params: z.object({ token: zShareToken }),
      },
    },
    async (request, reply) => {
      const now = app.clock.now();
      const link = await app.db.read(
        (tx) => svc.openLink(tx, request.params.token, now),
        request.txOpts('share.open'),
      );
      const abs = svc.storedFile(app.config.STORAGE_DIR, link.storagePath);
      const info = await stat(abs).catch(() => null);
      if (!info) throw Errors.notFound('File');
      await app.db.withTx(
        (tx) =>
          recordAudit(tx, request.ctx(), {
            entity: 'SHARE_LOG',
            key: String(link.id),
            action: 'DOWNLOAD',
            brnch: link.brnch,
          }),
        request.txOpts('share.download'),
      );
      reply
        .header('content-type', 'application/pdf')
        .header('content-length', info.size)
        .header('cache-control', 'private, no-store')
        .header('x-robots-tag', 'noindex')
        .header(
          'content-disposition',
          `inline; filename="${String(link.fileName ?? 'document.pdf').replace(/[^\w.-]/g, '_')}"`,
        );
      return reply.send(createReadStream(abs));
    },
  );

  app.get(
    '/me/mail-account',
    {
      schema: {
        tags,
        summary: 'My mail account for sharing (password never returned)',
        response: { 200: z.object({ account: zAccount }) },
      },
    },
    async (request) => ({
      account: await app.db.read(
        (tx) => svc.getMailAccount(tx, request.session.usrid),
        request.txOpts('me.mail'),
      ),
    }),
  );

  app.put(
    '/me/mail-account',
    {
      schema: {
        tags,
        summary:
          'Save my mail account (address, SMTP server, user, password or app password — stored encrypted)',
        body: zMailAccount,
        response: { 200: z.object({ account: zAccount }) },
      },
    },
    async (request) => ({
      account: await app.db.withTx(
        (tx) => svc.saveMailAccount(tx, request.ctx(), request.body, app.config.APP_ENC_KEY),
        request.txOpts('me.mail.save'),
      ),
    }),
  );

  app.post(
    '/me/mail-account/test',
    {
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: {
        tags,
        summary: 'Test my mail account: sign in to the server and send a test mail to myself',
        response: { 200: z.object({ ok: z.boolean(), error: z.string().nullable() }) },
      },
    },
    async (request) =>
      svc.testMailAccount(
        { db: app.db, mailer: app.mailer, encKey: app.config.APP_ENC_KEY },
        request.ctx(),
        request.txOpts('me.mail.test'),
      ),
  );
}
