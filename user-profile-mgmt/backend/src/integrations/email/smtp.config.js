import { env } from '../../config/env.js';

export function getSmtpConfig() {
  return {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth:
      env.SMTP_USER && env.SMTP_PASSWORD
        ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }
        : undefined,
    connectionTimeout: env.SMTP_CONNECTION_TIMEOUT_MS,
    socketTimeout: env.SMTP_SOCKET_TIMEOUT_MS,
    fromEmail: env.SMTP_FROM_EMAIL || env.SMTP_USER || 'no-reply@sifguru.in',
    fromName: env.SMTP_FROM_NAME || 'SIFGuru',
  };
}
