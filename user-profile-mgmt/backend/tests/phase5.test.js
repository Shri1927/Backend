import { describe, it, expect } from 'vitest';
import { generateSync } from 'otplib';
import {
  generateTotpSecret,
  buildOtpAuthUri,
  generateQrDataUrl,
  verifyTotpCode,
  generateRecoveryCodes,
} from '../src/security/totp.js';
import {
  adminLoginSchema,
  mfaVerifySchema,
  acceptInvitationSchema,
} from '../src/modules/adminAuth/adminAuth.validation.js';
import {
  createVbAdminSchema,
  replacePermissionsSchema,
} from '../src/modules/superAdmin/superAdmin.validation.js';

describe('TOTP MFA utilities', () => {
  it('generates secret, otpauth URI, QR data URL, and verifies current code', async () => {
    const secret = generateTotpSecret();
    const uri = buildOtpAuthUri(secret, 'admin@sifguru.in');
    expect(uri.startsWith('otpauth://totp/')).toBe(true);

    const qr = await generateQrDataUrl(uri);
    expect(qr.startsWith('data:image/png;base64,')).toBe(true);

    const code = generateSync({ secret });
    const res = verifyTotpCode(secret, code);
    expect(res.valid).toBe(true);
    expect(typeof res.timeStep).toBe('number');

    expect(verifyTotpCode(secret, '000000').valid).toBe(false);
  });

  it('generates unique formatted recovery codes', () => {
    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) {
      expect(c).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    }
  });
});

describe('Phase 5 validation schemas', () => {
  it('validates admin login, MFA verify, and invitation acceptance', () => {
    expect(
      adminLoginSchema.safeParse({
        emailAddress: '  Admin@Sifguru.IN ',
        password: 'some-password',
      }).data.emailAddress,
    ).toBe('admin@sifguru.in');

    expect(
      mfaVerifySchema.safeParse({
        challengeId: '11111111-1111-4111-8111-111111111111',
        totpCode: '123456',
      }).success,
    ).toBe(true);

    expect(
      acceptInvitationSchema.safeParse({
        invitationToken: 'token-at-least-16-chars',
        password: 'StrongAdminPassphrase123!',
        confirmPassword: 'StrongAdminPassphrase123!',
      }).success,
    ).toBe(true);
  });

  it('validates VB admin creation and permission override replacement', () => {
    const vb = createVbAdminSchema.safeParse({
      fullName: 'VB Admin One',
      emailAddress: 'vb1@example.com',
      mobileNumber: '9876543210',
    });
    expect(vb.success).toBe(true);
    expect(vb.data.mobileNumber).toBe('+919876543210');

    expect(
      replacePermissionsSchema.safeParse({
        permissions: [{ code: 'users.contact.view', allowed: true }],
        reason: 'Approved by stakeholder',
      }).success,
    ).toBe(true);
  });
});

