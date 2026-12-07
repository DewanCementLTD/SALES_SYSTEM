// Sharing (TASKS P5-08, REQUIREMENTS_SPEC 10.4, BR-NTF-04). SALES_NEW, rolled back. The mailer is
// a fake: nothing leaves the machine.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';

/** @type {Awaited<ReturnType<typeof buildTestApp>>} */
let t;
let dir;
/** @type {any[]} */
let sent;
let failNext = false;
const FAKE_PDF = Buffer.from('%PDF-1.7\n% share test\n');

const fakeMailer = (account) => ({
  async verify() {},
  async send(m) {
    if (failNext) {
      failNext = false;
      throw Object.assign(new Error('auth failed'), { code: 'EAUTH' });
    }
    sent.push({ account, m });
    return { messageId: `<test-${sent.length}@dcl>` };
  },
});

beforeEach(async () => {
  sent = [];
  t = await buildTestApp({ mailer: fakeMailer });
  dir = path.resolve(t.app.config.STORAGE_DIR, 'test-share');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'a.pdf'), FAKE_PDF);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  await t.close();
});

async function attachment({ brnch = 1, entity = 'DELIVERY_ORDER', key = '1|01|99001' } = {}) {
  return t.db.withTx(async (tx) => {
    const id = await tx.nextId('SEQ_ATTACHMENT');
    await tx.exec(
      `INSERT INTO ATTACHMENT (ATT_ID, BRNCH, ENTITY, ENTITY_KEY, FILE_NAME, MIME_TYPE, SIZE_BYTES, STORAGE_PATH, SHA256, UPLOADED_BY)
       VALUES (:id, :b, :e, :k, 'do test.pdf', 'application/pdf', :sz, 'test-share/a.pdf', 'x', 'test')`,
      { id, b: brnch, e: entity, k: key, sz: FAKE_PDF.length },
    );
    return id;
  });
}

async function as(roles, brnch = 1) {
  const u = await createUser(t.db, { roles });
  const c = new Client(t.app);
  await c.login(u.usrid, u.password, { brnch });
  return { c, u };
}

const ACCOUNT = {
  email: 'sales.user@example.com',
  smtpHost: 'smtp.example.com',
  smtpPort: 587,
  smtpUser: 'sales.user@example.com',
  password: 'app-password-1',
  useTls: true,
};

describe('share (P5-08)', () => {
  it('mail account: password required first, stored encrypted, never returned; test button', async () => {
    const { c, u } = await as({ 1: ['MARKETING'] });
    expect((await c.get('/api/v1/me/mail-account')).json().account).toBeNull();
    const { password, ...noPwd } = ACCOUNT;
    expect((await c.put('/api/v1/me/mail-account', noPwd)).statusCode).toBe(400);
    const res = await c.put('/api/v1/me/mail-account', ACCOUNT);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().account).toMatchObject({ email: ACCOUNT.email, hasPassword: true });
    expect(res.body).not.toContain(password);
    const row = await t.db.read((tx) =>
      tx.one('SELECT SMTP_PWD_ENC FROM USER_MAIL_ACCOUNT WHERE USRID = :u', { u: u.usrid }),
    );
    expect(row.SMTP_PWD_ENC).toMatch(/^v1\./);
    expect(row.SMTP_PWD_ENC).not.toContain(password);
    // update without a password keeps the stored one
    expect((await c.put('/api/v1/me/mail-account', { ...noPwd, smtpPort: 465 })).statusCode).toBe(
      200,
    );
    const test = await c.post('/api/v1/me/mail-account/test', {});
    expect(test.json()).toEqual({ ok: true, error: null });
    expect(sent[0].account).toMatchObject({ smtpPort: 465, password: 'app-password-1' });
    expect(sent[0].m.to).toEqual([ACCOUNT.email]);
  });

  it('BR-NTF-04: e-mail sends the stored PDF from the user account and logs it', async () => {
    const attId = await attachment();
    const { c, u } = await as({ 1: ['MARKETING'] });
    const noAcc = await c.post('/api/v1/share/email', {
      attId,
      to: ['dealer@example.com'],
      subject: 'x',
      body: 'y',
    });
    expect(noAcc.statusCode).toBe(422);
    expect(noAcc.json().code).toBe('mail_account_missing');
    await c.put('/api/v1/me/mail-account', ACCOUNT);

    const prep = await c.get(`/api/v1/share/prepare?attId=${attId}&customerCode=912-351`);
    expect(prep.statusCode, prep.body).toBe(200);
    expect(prep.json()).toMatchObject({
      code: 'DO',
      title: 'Delivery Order 99001',
      customer: { code: '912-351' },
      email: { from: ACCOUNT.email },
      whatsapp: { linkDays: 7 },
    });
    expect(prep.json().email.body).toContain('Delivery Order 99001');
    expect(prep.json().whatsapp.message).toContain('{LINK}');

    const res = await c.post('/api/v1/share/email', {
      attId,
      customerCode: '912-351',
      to: ['dealer@example.com'],
      cc: ['boss@example.com'],
      subject: prep.json().email.subject,
      body: prep.json().email.body,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ status: 'SENT', error: null });
    expect(sent[0].m).toMatchObject({ to: ['dealer@example.com'], cc: ['boss@example.com'] });
    expect(sent[0].m.attachments[0]).toMatchObject({ filename: 'do test.pdf' });

    failNext = true;
    const bad = await c.post('/api/v1/share/email', {
      attId,
      to: ['dealer@example.com'],
      subject: 's',
      body: 'b',
    });
    expect(bad.json()).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/refused/) });

    const reporter = (await as({ 1: ['MARKETING'] })).c;
    const log = await reporter.get('/api/v1/share/log?channel=EMAIL&user=' + u.usrid);
    expect(log.statusCode, log.body).toBe(200);
    expect(log.json().items.map((i) => i.status)).toEqual(['FAILED', 'SENT']);
    expect(log.json().items[1]).toMatchObject({
      code: 'DO',
      customerCode: '912-351',
      recipient: 'dealer@example.com',
    });
  });

  it('BR-NTF-04: WhatsApp link opens the PDF without sign-in for 7 days, then 410', async () => {
    const attId = await attachment();
    const { c } = await as({ 1: ['MARKETING'] });
    const res = await c.post('/api/v1/share/whatsapp-link', {
      attId,
      customerCode: '912-351',
      phone: '0300-1234567',
      message: 'Dear dealer, your DO: {LINK}',
    });
    expect(res.statusCode, res.body).toBe(200);
    const { link, waUrl, message } = res.json();
    expect(link).toMatch(/\/s\/[\w-]{43}$/);
    expect(message).toBe(`Dear dealer, your DO: ${link}`);
    expect(waUrl).toMatch(/^https:\/\/wa\.me\/923001234567\?text=/);

    const token = link.split('/s/')[1];
    const row = await t.db.read((tx) =>
      tx.one('SELECT LINK_TOKEN FROM SHARE_LOG WHERE LINK_TOKEN = :t', { t: token }),
    );
    expect(row).toBeNull(); // only the hash is stored

    const open = await t.app.inject({ method: 'GET', url: `/api/v1/s/${token}` });
    expect(open.statusCode, open.body).toBe(200);
    expect(open.headers['content-type']).toBe('application/pdf');
    expect(open.rawPayload.equals(FAKE_PDF)).toBe(true);

    t.clock.advance(8 * 86_400_000);
    const late = await t.app.inject({ method: 'GET', url: `/api/v1/s/${token}` });
    expect(late.statusCode).toBe(410);
    const wrong = await t.app.inject({ method: 'GET', url: `/api/v1/s/${'x'.repeat(43)}` });
    expect(wrong.statusCode).toBe(404);
  });

  it('share needs the share permission of the file and its branch; PDFs only', async () => {
    const khi = await attachment({ entity: 'SALES_INVOICE', key: '1|2027|5' });
    const hattar = await attachment({ brnch: 2, key: '2|01|5' });
    const gate = (await as({ 1: ['GATE_OPERATOR'] })).c;
    expect((await gate.get(`/api/v1/share/prepare?attId=${khi}`)).statusCode).toBe(403);
    const mkt = (await as({ 1: ['MARKETING'] })).c;
    expect((await mkt.get(`/api/v1/share/prepare?attId=${hattar}`)).statusCode).toBe(404);
    const xlsx = await t.db.withTx(async (tx) => {
      const id = await tx.nextId('SEQ_ATTACHMENT');
      await tx.exec(
        `INSERT INTO ATTACHMENT (ATT_ID, BRNCH, ENTITY, ENTITY_KEY, FILE_NAME, MIME_TYPE, SIZE_BYTES, STORAGE_PATH, SHA256, UPLOADED_BY)
         VALUES (:id, 1, 'DELIVERY_ORDER', '1|01|7', 'x.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 1, 'test-share/a.pdf', 'x', 'test')`,
        { id },
      );
      return id;
    });
    const r = await mkt.post('/api/v1/share/file', { attId: xlsx });
    expect(r.statusCode).toBe(422);
    expect(r.json().ruleId).toBe('BR-NTF-04');
    const ok = await mkt.post('/api/v1/share/file', { attId: khi });
    expect(ok.statusCode, ok.body).toBe(200);
  });
});
