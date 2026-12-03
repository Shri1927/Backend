import { env } from '../config/env.js';
import { generateOtpCode } from '../security/encryption.js';
import { verifySmtpConnection, sendOtpEmail } from '../integrations/email/index.js';

async function main() {
  console.log('SIFGuru SMTP Connection & Delivery Test');
  console.log('---------------------------------------');

  if (env.OTP_PROVIDER === 'mock') {
    console.error('❌ OTP_PROVIDER is set to "mock". Set OTP_PROVIDER=smtp with valid credentials to test live SMTP.');
    process.exit(1);
  }

  if (!env.SMTP_USER || !env.SMTP_PASSWORD) {
    console.error('❌ SMTP_USER and SMTP_PASSWORD must be configured in .env before running test:smtp.');
    process.exit(1);
  }

  const recipient = env.SMTP_TEST_RECIPIENT || env.SMTP_USER;
  console.log(`Host: ${env.SMTP_HOST}:${env.SMTP_PORT} (secure=${env.SMTP_SECURE})`);
  console.log('Verifying SMTP connection...');

  const conn = await verifySmtpConnection();
  if (!conn.operational) {
    console.error(`❌ SMTP connection failed (${conn.errorCategory || 'UNKNOWN'}) in ${conn.latencyMs}ms.`);
    process.exit(1);
  }
  console.log(`✅ SMTP connection verified (${conn.latencyMs}ms).`);

  const testCode = generateOtpCode(env.OTP_LENGTH);
  console.log(`Sending test OTP email to configured recipient (${recipient.replace(/(.{2}).*(@.*)/, '$1***$2')})...`);

  const res = await sendOtpEmail({
    to: recipient,
    code: testCode,
    purpose: 'REGISTRATION',
    requestId: 'smtp-smoke-test',
  });

  if (res.accepted) {
    console.log(`✅ SMTP server accepted test email (messageId: ${res.providerRequestId || 'n/a'}).`);
    process.exit(0);
  }

  console.error(`❌ SMTP server rejected test email (${res.errorCategory || 'UNKNOWN'}).`);
  process.exit(1);
}

main().catch((err) => {
  console.error('❌ Unexpected SMTP test error:', err.message);
  process.exit(1);
});
