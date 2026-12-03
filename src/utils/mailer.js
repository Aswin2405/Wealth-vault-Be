import { env } from '../config/env.js';

/** True when password-reset emails can be sent. */
export const mailEnabled = () => Boolean(env.brevoApiKey && env.mailFrom);

/**
 * Send a transactional email via Brevo's HTTP API.
 * (Free hosts like Render block SMTP ports, so we use HTTPS instead.)
 */
export async function sendMail({ to, subject, html, text }) {
  if (!mailEnabled()) throw new Error('Email is not configured');
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': env.brevoApiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: env.mailFrom, name: 'Wealth Vault' },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Email provider responded ${res.status}: ${await res.text().catch(() => '')}`);
}
