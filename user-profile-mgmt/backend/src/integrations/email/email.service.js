import { env } from '../../config/env.js';
import { sendSmtpMail, verifySmtpConnection } from './smtp.service.js';
import { registrationOtpTemplate } from './templates/registration-otp.js';
import { passwordResetOtpTemplate } from './templates/password-reset-otp.js';
import { mobileChangeOtpTemplate } from './templates/mobile-change-otp.js';
import { emailChangeOtpTemplate } from './templates/email-change-otp.js';
import { securityNotificationTemplate } from './templates/security-notification.js';

function getOtpTemplate(purpose, code, expiryMinutes) {
  switch (purpose) {
    case 'REGISTRATION':
      return registrationOtpTemplate({ code, expiryMinutes });
    case 'FORGOT_PASSWORD':
      return passwordResetOtpTemplate({ code, expiryMinutes });
    case 'CHANGE_MOBILE':
      return mobileChangeOtpTemplate({ code, expiryMinutes });
    case 'CHANGE_EMAIL_CURRENT':
      return emailChangeOtpTemplate({ code, expiryMinutes, stage: 'CURRENT' });
    case 'CHANGE_EMAIL_NEW':
    case 'CHANGE_EMAIL':
    case 'VERIFY_EMAIL':
    default:
      return emailChangeOtpTemplate({ code, expiryMinutes, stage: 'NEW' });
  }
}

/**
 * Send a purpose-specific 6-digit OTP email via SMTP.
 */
export async function sendOtpEmail({ to, code, purpose, requestId }) {
  const expiryMinutes = Math.max(1, Math.round(env.OTP_TTL_SECONDS / 60));
  const { subject, html, text } = getOtpTemplate(purpose, code, expiryMinutes);
  return sendSmtpMail({ to, subject, html, text, purpose, requestId });
}

/**
 * Send a security notification email (e.g., mobile changed, email changed, password reset).
 */
export async function sendSecurityNotification({ to, eventTitle, message, requestId }) {
  const { subject, html, text } = securityNotificationTemplate({ eventTitle, message });
  return sendSmtpMail({
    to,
    subject,
    html,
    text,
    purpose: 'SECURITY_NOTIFICATION',
    requestId,
  });
}

/**
 * General transactional email (admin invitations, recovery assistance, etc.).
 */
export async function sendEmail({ to, subject, html, text, purpose = 'GENERAL', requestId }) {
  return sendSmtpMail({ to, subject, html, text, purpose, requestId });
}

export { verifySmtpConnection };
