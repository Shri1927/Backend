import nodemailer from 'nodemailer';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { getSmtpConfig } from './smtp.config.js';

let cachedTransporter = null;

function classifySmtpError(err) {
  const code = err?.code || '';
  const responseCode = err?.responseCode;
  if (code === 'EAUTH' || responseCode === 535) return 'SMTP_AUTH_FAILED';
  if (code === 'ETIMEDOUT' || code === 'ESOCKET') return 'SMTP_TIMEOUT';
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND') return 'SMTP_UNAVAILABLE';
  return 'SMTP_DELIVERY_FAILED';
}

export function getTransporter() {
  if (cachedTransporter) return cachedTransporter;
  const cfg = getSmtpConfig();
  if (!cfg.host || !cfg.auth) return null;

  cachedTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.auth,
    connectionTimeout: cfg.connectionTimeout,
    socketTimeout: cfg.socketTimeout,
  });
  return cachedTransporter;
}

/**
 * Reset cached transporter (useful for tests or config reload).
 */
export function resetTransporter() {
  cachedTransporter = null;
}

/**
 * Verify SMTP server connectivity without leaking credentials.
 */
export async function verifySmtpConnection() {
  const start = Date.now();
  if (env.OTP_PROVIDER === 'mock') {
    return { operational: true, latencyMs: 0, errorCategory: null, mode: 'mock' };
  }

  const transporter = getTransporter();
  if (!transporter) {
    return {
      operational: false,
      latencyMs: Date.now() - start,
      errorCategory: 'SMTP_NOT_CONFIGURED',
    };
  }

  try {
    await transporter.verify();
    return {
      operational: true,
      latencyMs: Date.now() - start,
      errorCategory: null,
    };
  } catch (err) {
    const errorCategory = classifySmtpError(err);
    logger.warn({ errorCategory }, 'SMTP connection verification failed');
    return {
      operational: false,
      latencyMs: Date.now() - start,
      errorCategory,
    };
  }
}

/**
 * Send an email via Nodemailer SMTP (or mock adapter in non-production).
 * Never logs OTPs, SMTP passwords, or raw email addresses.
 *
 * @param {{ to: string, subject: string, html: string, text: string, purpose?: string, requestId?: string }} params
 * @returns {Promise<{ accepted: boolean, providerRequestId: string|null, errorCategory: string|null }>}
 */
export async function sendSmtpMail({
  to,
  subject,
  html,
  text,
  purpose = 'GENERAL',
  requestId,
}) {
  const isMockMode =
    env.OTP_PROVIDER === 'mock' ||
    (env.NODE_ENV !== 'production' && (!env.SMTP_USER || !env.SMTP_PASSWORD));

  if (env.OTP_PROVIDER === 'mock' && env.NODE_ENV === 'production') {
    throw new Error('Mock OTP/email provider is strictly prohibited in production.');
  }

  if (isMockMode) {
    logger.info({ purpose, requestId, mode: 'mock' }, 'Mock SMTP email dispatched');
    return {
      accepted: true,
      providerRequestId: `mock-smtp-${Date.now()}`,
      errorCategory: null,
    };
  }

  const transporter = getTransporter();
  if (!transporter) {
    return {
      accepted: false,
      providerRequestId: null,
      errorCategory: 'SMTP_NOT_CONFIGURED',
    };
  }

  const cfg = getSmtpConfig();

  try {
    const info = await transporter.sendMail({
      from: `"${cfg.fromName}" <${cfg.fromEmail}>`,
      to,
      subject,
      text,
      html,
    });

    const accepted = Array.isArray(info.accepted) ? info.accepted.length > 0 : Boolean(info.messageId);
    return {
      accepted,
      providerRequestId: info.messageId || null,
      errorCategory: accepted ? null : 'SMTP_REJECTED',
    };
  } catch (err) {
    const errorCategory = classifySmtpError(err);
    logger.error({ errorCategory, purpose, requestId }, 'SMTP email delivery failed');
    return {
      accepted: false,
      providerRequestId: null,
      errorCategory,
    };
  }
}
