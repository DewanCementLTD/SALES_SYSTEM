// Sharing (REQUIREMENTS_SPEC 10.4, TASKS P5-08, BR-NTF-04, BR-AUD-01). The source is always a
// stored PDF (ATTACHMENT: a document print or a rendered report), so what is sent is exactly the
// file on screen. E-mail goes out at once through the user's own SMTP account; WhatsApp gets a
// click-to-chat link with a public 7-day download link (the user presses Send in WhatsApp).
// Every share writes SHARE_LOG + AUDIT_LOG. Only the SHA-256 of a link token is stored.
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import {
  DEFAULT_SHARE_TEMPLATES,
  SHARE_SOURCES,
  displayDate,
  periodText,
  shareTemplateCode,
  shareTitle,
} from '@dcl/shared';
import { AppError, Errors } from '../../lib/errors.js';
import { decryptSecret, encryptSecret } from '../../lib/crypto.js';
import { mailError } from '../../lib/mailer.js';
import { userDisplayName } from '../../lib/user-name.js';
import { recordAudit } from '../audit/service.js';
import { renderTemplate, templates } from '../notifications/dealer.js';
import { SettingsReader } from '../settings/service.js';

export const hashToken = (token) => createHash('sha256').update(token).digest('base64url');
const iso = (v) => (v ? displayDate(`${v}T00:00:00+05:00`) : null);
const safeName = (s) => String(s).replace(/[^\w.-]+/g, '_');

/**
 * The stored PDF to share, checked: allowed branch, share permission of its entity, PDF only.
 * @param {import('../../lib/oracle/db.js').Tx} tx
 * @param {{ allowedBranches: () => Promise<number[]>, permissions: (b: number) => Promise<Set<string>> }} authz
 * @param {number} attId
 * @param {string|undefined} customerCode
 */
export async function loadSource(tx, authz, attId, customerCode) {
  const att = await tx.one(
    `SELECT ATT_ID, BRNCH, ENTITY, ENTITY_KEY, FILE_NAME, MIME_TYPE, STORAGE_PATH
       FROM ATTACHMENT WHERE ATT_ID = :id`,
    { id: attId },
  );
  if (!att || !(await authz.allowedBranches()).includes(att.BRNCH)) throw Errors.notFound('File');
  const src = SHARE_SOURCES[att.ENTITY];
  if (!src) throw Errors.rule('BR-NTF-04', 'This file cannot be shared');
  if (!(await authz.permissions(att.BRNCH)).has(src.perm)) {
    throw Errors.forbidden(`You need ${src.perm} to share this file`, { permission: [src.perm] });
  }
  if (att.MIME_TYPE !== 'application/pdf') {
    throw Errors.rule('BR-NTF-04', 'Only PDF files can be shared');
  }

  let reportCode = null;
  /** @type {Record<string, any>} */
  let params = {};
  if (att.ENTITY === 'REPORT') {
    // the render job's own payload says which report and filters the file holds
    const jobId = String(att.ENTITY_KEY).replace(/^job\|/, '');
    const job = await tx.one(
      `SELECT PAYLOAD FROM NOTIFICATION_OUTBOX
        WHERE AGGREGATE_TYPE = 'REPORT_JOB' AND AGGREGATE_KEY LIKE '%|' || :j`,
      { j: jobId },
    );
    const payload = job?.PAYLOAD ? JSON.parse(job.PAYLOAD) : {};
    reportCode = payload.report?.code ?? null;
    params = payload.report?.params ?? {};
  }
  const docPart = String(att.ENTITY_KEY).split('|').pop();
  const docNo = att.ENTITY === 'REPORT' || /^BATCH-/.test(docPart ?? '') ? null : docPart;
  const code = att.ENTITY === 'REPORT' ? String(reportCode ?? 'REPORT').toUpperCase() : src.code;

  const custCode = customerCode ?? params.customer ?? null;
  let customer = null;
  if (custCode) {
    const c = await tx.one(
      `SELECT CUSTOMER_CODE, CUSTOMER_NAME, EMAIL, EMAIL2, WHATSAPP_NO, MOBILE_NO
         FROM CUSTOMER_INFO WHERE BRNCH = :b AND CUSTOMER_CODE = :c`,
      { b: att.BRNCH, c: custCode },
    );
    if (!c) throw Errors.notFound('Customer');
    customer = {
      code: c.CUSTOMER_CODE,
      name: c.CUSTOMER_NAME,
      emails: [c.EMAIL, c.EMAIL2].map((e) => (e ?? '').trim()).filter(Boolean),
      whatsapp: c.WHATSAPP_NO ?? c.MOBILE_NO ?? null,
    };
  }
  const title = shareTitle(att.ENTITY, { reportCode, docNo });
  // spec 10.4: Ledger_499-248_2026-10-01_2026-10-19.pdf for reports, the print's name otherwise
  const fileName =
    att.ENTITY === 'REPORT'
      ? `${safeName([code, customer?.code, params.from ?? params.asOf, params.to].filter(Boolean).join('_'))}.pdf`
      : att.FILE_NAME;
  return {
    attId: Number(att.ATT_ID),
    brnch: Number(att.BRNCH),
    entity: att.ENTITY,
    entityKey: att.ENTITY_KEY,
    storagePath: att.STORAGE_PATH,
    code,
    reportCode,
    params,
    title,
    fileName,
    customer,
    templateCode: shareTemplateCode(att.ENTITY, reportCode),
  };
}

/** Absolute path of a stored file (path-traversal guard). */
export function storedFile(storageDir, rel) {
  const root = path.resolve(storageDir);
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(root + path.sep)) throw Errors.notFound('File');
  return abs;
}

/** Template texts of a source: SHARE_<code> (branch row wins) → SHARE_DEFAULT → built-in. */
async function shareTemplates(tx, brnch, code) {
  const own = await templates(tx, brnch, code);
  const def = await templates(tx, brnch, 'SHARE_DEFAULT');
  const pick = (ch) => own[ch] ?? def[ch] ?? DEFAULT_SHARE_TEMPLATES[ch];
  return { EMAIL: pick('EMAIL'), WA: pick('WA') };
}

async function linkDays(tx, brnch) {
  const v = Number(await new SettingsReader(tx).get(brnch, 'LINK_EXPIRY_DAYS'));
  return Number.isFinite(v) && v > 0 ? v : 7; // BR-NTF-04 default 7 days
}

function varsOf(src, userName, extra = {}) {
  const p = src.params;
  return {
    CUSTOMER_NAME: src.customer?.name ?? 'Sir / Madam',
    CUSTOMER_CODE: src.customer?.code ?? '',
    DOCUMENT: src.title,
    FROM: iso(p.from) ?? '',
    TO: iso(p.to) ?? '',
    PERIOD: periodText(iso(p.from), iso(p.to), iso(p.asOf)),
    USER_NAME: userName ?? '',
    ...extra,
  };
}

async function mailAccountRow(tx, usrid) {
  return tx.one(
    `SELECT EMAIL, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PWD_ENC, USE_TLS, ACTIVE
       FROM USER_MAIL_ACCOUNT WHERE USRID = :u`,
    { u: usrid },
  );
}

/**
 * Dialog defaults: recipients from the customer master, subject/body/message from the templates.
 * The WhatsApp message keeps `{LINK}`: the link is made only when the user opens WhatsApp.
 */
export async function prepare(tx, src, { usrid, now }) {
  const userName = await userDisplayName(tx, src.brnch, usrid);
  const days = await linkDays(tx, src.brnch);
  const expires = displayDate(new Date(now.getTime() + days * 86_400_000));
  const tpl = await shareTemplates(tx, src.brnch, src.templateCode);
  const vars = varsOf(src, userName, { EXPIRES: expires });
  const acc = await mailAccountRow(tx, usrid);
  return {
    attId: src.attId,
    brnch: src.brnch,
    code: src.code,
    title: src.title,
    fileName: src.fileName,
    customer: src.customer ? { code: src.customer.code, name: src.customer.name } : null,
    email: {
      to: src.customer?.emails ?? [],
      subject: renderTemplate(tpl.EMAIL.subject ?? src.title, vars),
      body: renderTemplate(tpl.EMAIL.body, vars),
      from: acc && acc.ACTIVE === 'Y' ? acc.EMAIL : null,
    },
    whatsapp: {
      phone: src.customer?.whatsapp ?? null,
      message: renderTemplate(tpl.WA.body, vars), // {LINK} stays for the link step
      linkDays: days,
    },
  };
}

async function writeLog(tx, ctx, src, row, now) {
  const id = await tx.nextId('SEQ_SHARE_LOG');
  await tx.exec(
    `INSERT INTO SHARE_LOG (ID, BRNCH, USRID, REPORT_CODE, CUSTOMER_CODE, CHANNEL, RECIPIENT,
        FILE_NAME, LINK_TOKEN, LINK_EXPIRES, STATUS, ERROR_MSG, SENT_ON, COMPC, FILE_PATH, FILTERS)
     VALUES (:id, :b, :u, :code, :cust, :ch, :rcpt, :fname, :tok, :exp, :st, :err, :sent, 1, :fpath, :filters)`,
    {
      id,
      b: src.brnch,
      u: ctx.usrid,
      code: src.code.slice(0, 30),
      cust: src.customer?.code ?? null,
      ch: row.channel,
      rcpt: String(row.recipient).slice(0, 200),
      fname: src.fileName.slice(0, 200),
      tok: row.tokenHash ?? null,
      exp: row.expires ?? null,
      st: row.status,
      err: row.error ? String(row.error).slice(0, 1000) : null,
      sent: now,
      fpath: src.storagePath,
      filters: JSON.stringify({
        attId: src.attId,
        entity: src.entity,
        entityKey: src.entityKey,
        params: src.params,
        ...row.filters,
      }).slice(0, 4000),
    },
  );
  await recordAudit(tx, ctx, {
    entity: 'SHARE_LOG',
    key: String(id),
    action: 'SHARE',
    brnch: src.brnch,
    newValues: {
      channel: row.channel,
      code: src.code,
      attId: src.attId,
      customerCode: src.customer?.code ?? null,
      recipient: row.channel === 'EMAIL' ? row.recipient : row.recipient && '(number)',
      status: row.status,
    },
  });
  return id;
}

/** WhatsApp: new download link (BR-NTF-04) + wa.me click-to-chat URL. */
export async function whatsappLink(tx, ctx, src, body, { now, baseUrl }) {
  const token = randomBytes(32).toString('base64url');
  const days = await linkDays(tx, src.brnch);
  const expires = new Date(now.getTime() + days * 86_400_000);
  const link = `${baseUrl.replace(/\/$/, '')}/s/${token}`;
  const message = body.message.includes('{LINK}')
    ? body.message.replaceAll('{LINK}', link)
    : `${body.message}\n${link}`;
  const shareId = await writeLog(
    tx,
    ctx,
    src,
    {
      channel: 'WA',
      recipient: body.phone,
      tokenHash: hashToken(token),
      expires,
      status: 'LINK',
    },
    now,
  );
  return {
    shareId,
    link,
    expiresOn: expires,
    message,
    waUrl: `https://wa.me/${body.phone}?text=${encodeURIComponent(message)}`,
  };
}

/** PDF handed to the Windows share panel (logged like the other channels). */
export async function fileShared(tx, ctx, src, now) {
  return writeLog(tx, ctx, src, { channel: 'FILE', recipient: 'Share panel', status: 'SENT' }, now);
}

/**
 * E-mail through the user's own account. The mail is sent first, then the result is logged in one
 * transaction (a failed send is logged as FAILED with the server's message).
 * @param {{ db: any, mailer: import('../../lib/mailer.js').Mailer, encKey: string, storageDir: string }} deps
 */
export async function sendEmail(deps, ctx, src, body, { now, txOpts }) {
  const account = await deps.db.read(async (tx) => {
    const acc = await mailAccountRow(tx, ctx.usrid);
    const name = await userDisplayName(tx, src.brnch, ctx.usrid);
    return acc ? { acc, name } : null;
  }, txOpts);
  if (!account || account.acc.ACTIVE !== 'Y') {
    throw new AppError(
      'mail_account_missing',
      422,
      'Set up your mail account first (your profile › Mail account)',
    );
  }
  const a = account.acc;
  const mailer = deps.mailer({
    email: a.EMAIL,
    smtpHost: a.SMTP_HOST,
    smtpPort: Number(a.SMTP_PORT),
    smtpUser: a.SMTP_USER,
    password: decryptSecret(a.SMTP_PWD_ENC, deps.encKey),
    useTls: a.USE_TLS === 'Y',
    fromName: account.name,
  });
  let status = 'SENT';
  let error = null;
  let messageId = null;
  try {
    ({ messageId } = await mailer.send({
      to: body.to,
      cc: body.cc,
      bcc: body.bcc,
      subject: body.subject,
      text: body.body,
      attachments: [
        {
          filename: src.fileName,
          path: storedFile(deps.storageDir, src.storagePath),
          contentType: 'application/pdf',
        },
      ],
    }));
  } catch (err) {
    status = 'FAILED';
    error = mailError(err);
  }
  const shareId = await deps.db.withTx(
    (tx) =>
      writeLog(
        tx,
        ctx,
        src,
        {
          channel: 'EMAIL',
          recipient: body.to.join(', '),
          status,
          error,
          filters: { cc: body.cc, bcc: body.bcc, subject: body.subject, messageId },
        },
        now,
      ),
    txOpts,
  );
  return { shareId, status, error };
}

/**
 * Public download (BR-NTF-04): token → the shared PDF while the link is valid.
 * @returns {Promise<{ id: number, brnch: number, fileName: string, storagePath: string }>}
 */
export async function openLink(tx, token, now) {
  const r = await tx.one(
    `SELECT ID, BRNCH, FILE_NAME, FILE_PATH, LINK_EXPIRES, STATUS FROM SHARE_LOG
      WHERE LINK_TOKEN = :h`,
    { h: hashToken(token) },
  );
  if (!r || !r.FILE_PATH || r.STATUS === 'REVOKED') throw Errors.notFound('Link');
  if (!r.LINK_EXPIRES || r.LINK_EXPIRES.getTime() < now.getTime()) {
    throw new AppError(
      'link_expired',
      410,
      'This link has expired. Ask Dewan Cement for a new one.',
      {
        ruleId: 'BR-NTF-04',
      },
    );
  }
  return {
    id: Number(r.ID),
    brnch: Number(r.BRNCH),
    fileName: r.FILE_NAME,
    storagePath: r.FILE_PATH,
  };
}

// ── user mail account (spec 10.4 step 4) ─────────────────────────────────────

const accountOut = (r) =>
  r
    ? {
        email: r.EMAIL,
        smtpHost: r.SMTP_HOST,
        smtpPort: Number(r.SMTP_PORT),
        smtpUser: r.SMTP_USER,
        useTls: r.USE_TLS === 'Y',
        active: r.ACTIVE === 'Y',
        hasPassword: Boolean(r.SMTP_PWD_ENC),
      }
    : null;

export async function getMailAccount(tx, usrid) {
  return accountOut(await mailAccountRow(tx, usrid));
}

/** Save (insert or update) the user's own account; the password is stored encrypted. */
export async function saveMailAccount(tx, ctx, body, encKey) {
  const cur = await mailAccountRow(tx, ctx.usrid);
  if (!cur && !body.password) {
    throw Errors.validation('Enter the password (or app password) of the mail account', [
      { path: 'body.password', message: 'Required' },
    ]);
  }
  const binds = {
    u: ctx.usrid,
    email: body.email,
    host: body.smtpHost,
    port: body.smtpPort,
    usr: body.smtpUser,
    tls: body.useTls ? 'Y' : 'N',
    b: ctx.brnch ?? null,
  };
  if (cur) {
    await tx.exec(
      `UPDATE USER_MAIL_ACCOUNT SET EMAIL = :email, SMTP_HOST = :host, SMTP_PORT = :port,
          SMTP_USER = :usr, USE_TLS = :tls, ACTIVE = 'Y', BRNCH = :b
          ${body.password ? ', SMTP_PWD_ENC = :pwd' : ''}
        WHERE USRID = :u`,
      body.password ? { ...binds, pwd: encryptSecret(body.password, encKey) } : binds,
    );
  } else {
    await tx.exec(
      `INSERT INTO USER_MAIL_ACCOUNT (USRID, EMAIL, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PWD_ENC, USE_TLS, ACTIVE, BRNCH, COMPC)
       VALUES (:u, :email, :host, :port, :usr, :pwd, :tls, 'Y', :b, 1)`,
      { ...binds, pwd: encryptSecret(/** @type {string} */ (body.password), encKey) },
    );
  }
  await recordAudit(tx, ctx, {
    entity: 'USER_MAIL_ACCOUNT',
    key: ctx.usrid,
    action: cur ? 'UPDATE' : 'INSERT',
    oldValues: cur ? accountOut(cur) : null,
    newValues: {
      email: body.email,
      smtpHost: body.smtpHost,
      smtpPort: body.smtpPort,
      smtpUser: body.smtpUser,
      useTls: body.useTls,
      passwordChanged: Boolean(body.password), // never the password itself (rule 13)
    },
  });
  return getMailAccount(tx, ctx.usrid);
}

/** Test button: log in to the mail server and send a test mail to the user's own address. */
export async function testMailAccount(deps, ctx, txOpts) {
  const r = await deps.db.read(async (tx) => {
    const acc = await mailAccountRow(tx, ctx.usrid);
    const name = acc ? await userDisplayName(tx, ctx.brnch ?? 1, ctx.usrid) : null;
    return acc ? { acc, name } : null;
  }, txOpts);
  if (!r) throw Errors.notFound('Mail account');
  const a = r.acc;
  const mailer = deps.mailer({
    email: a.EMAIL,
    smtpHost: a.SMTP_HOST,
    smtpPort: Number(a.SMTP_PORT),
    smtpUser: a.SMTP_USER,
    password: decryptSecret(a.SMTP_PWD_ENC, deps.encKey),
    useTls: a.USE_TLS === 'Y',
    fromName: r.name,
  });
  try {
    await mailer.verify();
    await mailer.send({
      to: [a.EMAIL],
      subject: 'DCL Sales: mail account test',
      text: 'Your mail account works. Reports and documents you share will be sent from this address.',
    });
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: mailError(err) };
  }
}
