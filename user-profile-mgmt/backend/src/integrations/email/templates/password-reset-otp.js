import { renderOtpEmailLayout } from './layout.js';

export function passwordResetOtpTemplate({ code, expiryMinutes = 5 }) {
  const subject = 'SIFGuru — Password reset verification code';
  const { html, text } = renderOtpEmailLayout({
    title: 'Reset your SIFGuru password',
    intro: 'Use the verification code below to reset your account password.',
    code,
    expiryMinutes,
  });
  return { subject, html, text };
}
