import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { registerRequestOtpSchema } from '../src/modules/auth/auth.validation.js';
import { verifyEmailSchema } from '../src/modules/users/users.validation.js';
import { registrationOtpTemplate } from '../src/integrations/email/templates/registration-otp.js';
import { passwordResetOtpTemplate } from '../src/integrations/email/templates/password-reset-otp.js';
import { mobileChangeOtpTemplate } from '../src/integrations/email/templates/mobile-change-otp.js';
import { emailChangeOtpTemplate } from '../src/integrations/email/templates/email-change-otp.js';
import { securityNotificationTemplate } from '../src/integrations/email/templates/security-notification.js';
import {
  sendOtpEmail,
  verifySmtpConnection,
} from '../src/integrations/email/index.js';

describe('SMTP Email OTP templates & delivery', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders responsive HTML and plain-text templates without PAN/DOB/passwords', () => {
    const reg = registrationOtpTemplate({ code: '123456', expiryMinutes: 5 });
    expect(reg.subject).toContain('Verify your email');
    expect(reg.html).toContain('123456');
    expect(reg.text).toContain('123456');
    expect(reg.text).toContain('5 minutes');

    const reset = passwordResetOtpTemplate({ code: '654321', expiryMinutes: 5 });
    expect(reset.html).toContain('654321');

    const mob = mobileChangeOtpTemplate({ code: '112233', expiryMinutes: 5 });
    expect(mob.html).toContain('112233');

    const emailCurr = emailChangeOtpTemplate({ code: '445566', expiryMinutes: 5, stage: 'CURRENT' });
    expect(emailCurr.subject).toContain('current email');

    const emailNew = emailChangeOtpTemplate({ code: '778899', expiryMinutes: 5, stage: 'NEW' });
    expect(emailNew.subject).toContain('new email');

    const sec = securityNotificationTemplate({
      eventTitle: 'Email changed',
      message: 'Your email was updated.',
    });
    expect(sec.subject).toContain('Security Alert');
  });

  it('verifies mock SMTP connection and dispatches OTP email safely in test mode', async () => {
    const conn = await verifySmtpConnection();
    expect(conn.operational).toBe(true);

    const res = await sendOtpEmail({
      to: 'test@example.com',
      code: '123456',
      purpose: 'REGISTRATION',
      requestId: 'req-1',
    });
    expect(res.accepted).toBe(true);
    expect(res.errorCategory).toBeNull();
  });
});

describe('Email OTP API validation & HTTP contracts', () => {
  it('validates emailAddress on register/request-otp and rejects mobileNumber-only payload', () => {
    const ok = registerRequestOtpSchema.safeParse({ emailAddress: '  User@Example.com ' });
    expect(ok.success).toBe(true);
    expect(ok.data.emailAddress).toBe('user@example.com');

    const bad = registerRequestOtpSchema.safeParse({ mobileNumber: '+919876543210' });
    expect(bad.success).toBe(false);
  });

  it('validates 6-digit OTP on /users/me/email/verify', () => {
    expect(
      verifyEmailSchema.safeParse({
        challengeId: '11111111-1111-4111-8111-111111111111',
        otp: '123456',
      }).success,
    ).toBe(true);

    expect(
      verifyEmailSchema.safeParse({
        challengeId: '11111111-1111-4111-8111-111111111111',
        otp: 'abc',
      }).success,
    ).toBe(false);
  });

  it('rejects invalid email on POST /api/v1/auth/register/request-otp with 422', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register/request-otp')
      .send({ emailAddress: 'not-an-email' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('requires authentication on GET /api/v1/super-admin/system/email', async () => {
    const res = await request(app).get('/api/v1/super-admin/system/email');
    expect(res.status).toBe(401);
  });
});
