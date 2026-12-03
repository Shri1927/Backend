import { renderOtpEmailLayout } from './layout.js';

export function registrationOtpTemplate({ code, expiryMinutes = 5 }) {
  const subject = 'SIFGuru — Verify your email address';
  const { html, text } = renderOtpEmailLayout({
    title: 'Verify your email address',
    intro: 'Use the verification code below to complete your SIFGuru registration.',
    code,
    expiryMinutes,
  });
  return { subject, html, text };
}
