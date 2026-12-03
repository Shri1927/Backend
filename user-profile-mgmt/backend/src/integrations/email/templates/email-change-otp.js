import { renderOtpEmailLayout } from './layout.js';

export function emailChangeOtpTemplate({ code, expiryMinutes = 5, stage = 'NEW' }) {
  const isCurrent = stage === 'CURRENT';
  const subject = isCurrent
    ? 'SIFGuru — Verify your current email address'
    : 'SIFGuru — Verify your new email address';
  const { html, text } = renderOtpEmailLayout({
    title: isCurrent ? 'Confirm your current email' : 'Verify your new email address',
    intro: isCurrent
      ? 'Use the verification code below to confirm ownership of your current email address before changing it.'
      : 'Use the verification code below to verify your new email address for SIFGuru.',
    code,
    expiryMinutes,
  });
  return { subject, html, text };
}
