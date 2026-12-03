import { renderOtpEmailLayout } from './layout.js';

export function mobileChangeOtpTemplate({ code, expiryMinutes = 5 }) {
  const subject = 'SIFGuru — Authorize mobile number change';
  const { html, text } = renderOtpEmailLayout({
    title: 'Authorize mobile number change',
    intro: 'Use the verification code below to authorize updating the mobile number on your SIFGuru account.',
    code,
    expiryMinutes,
  });
  return { subject, html, text };
}
