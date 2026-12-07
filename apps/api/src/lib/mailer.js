// User mail accounts for sharing (REQUIREMENTS_SPEC 10.4, TASKS P5-08): mails go out through the
// signed-in user's own SMTP account, so the customer sees the user's name and replies reach the
// user. Injected into the app (`app.mailer`) so tests use a fake that never opens a connection.
import nodemailer from 'nodemailer';

/**
 * @typedef {{ email: string, smtpHost: string, smtpPort: number, smtpUser: string,
 *   password: string, useTls: boolean, fromName?: string|null }} MailAccount
 * @typedef {{ to: string[], cc?: string[], bcc?: string[], subject: string, text: string,
 *   attachments?: { filename: string, path: string, contentType?: string }[] }} MailMessage
 * @typedef {(account: MailAccount) => { verify(): Promise<void>, send(m: MailMessage): Promise<{ messageId: string|null }> }} Mailer
 */

/** @type {Mailer} */
export function smtpMailer(account) {
  const transport = nodemailer.createTransport({
    host: account.smtpHost,
    port: account.smtpPort,
    secure: account.smtpPort === 465, // 465 = TLS from the start; 587/25 upgrade with STARTTLS
    requireTLS: account.useTls && account.smtpPort !== 465,
    auth: { user: account.smtpUser, pass: account.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  const from = account.fromName
    ? { name: account.fromName, address: account.email }
    : account.email;
  return {
    async verify() {
      await transport.verify();
    },
    async send(m) {
      const info = await transport.sendMail({ from, ...m });
      return { messageId: info.messageId ?? null };
    },
  };
}

/** Short, password-free text of a mail error for the user and SHARE_LOG.ERROR_MSG. */
export function mailError(err) {
  const e = /** @type {any} */ (err);
  if (e?.code === 'EAUTH') return 'The mail server refused the user name or password';
  if (e?.code === 'ECONNECTION' || e?.code === 'ETIMEDOUT' || e?.code === 'ESOCKET')
    return `Could not reach the mail server (${e.code})`;
  return String(e?.response ?? e?.message ?? e).slice(0, 900);
}
