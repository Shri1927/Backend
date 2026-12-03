import { describe, it, expect } from 'vitest';
import {
  updateProfileSchema,
  changePasswordSchema,
  changeMobileRequestSchema,
  changeEmailRequestSchema,
  updatePreferencesSchema,
} from '../src/modules/users/users.validation.js';
import {
  createPrivacyRequestSchema,
  createConsentSchema,
} from '../src/modules/privacy/privacy.validation.js';
import { createSupportSchema } from '../src/modules/support/support.validation.js';

describe('Phase 3 validation schemas', () => {
  it('allows only fullName on PATCH /users/me and rejects PAN/DOB/unknown fields', () => {
    expect(updateProfileSchema.safeParse({ fullName: '  Rohan  Mehta ' }).data).toEqual({
      fullName: 'Rohan Mehta',
    });
    expect(updateProfileSchema.safeParse({ fullName: 'Rohan', panNumber: 'ABCDE1234F' }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ fullName: 'Rohan', dateOfBirth: '1990-01-01' }).success).toBe(false);
  });

  it('validates password, mobile, email, and preferences schemas', () => {
    expect(
      changePasswordSchema.safeParse({
        currentPassword: 'old',
        newPassword: 'MyNewStrongPassword123!',
        confirmPassword: 'MyNewStrongPassword123!',
      }).success,
    ).toBe(true);

    const mobileRes = changeMobileRequestSchema.safeParse({
      newMobileNumber: '9876543210',
      currentPassword: 'secret',
    });
    expect(mobileRes.success).toBe(true);
    expect(mobileRes.data.newMobileNumber).toBe('+919876543210');

    const emailRes1 = changeEmailRequestSchema.safeParse({
      stage: 'CURRENT',
      currentPassword: 'secret',
    });
    expect(emailRes1.success).toBe(true);

    const emailRes2 = changeEmailRequestSchema.safeParse({
      newEmailAddress: '  New@Example.COM ',
      currentEmailProof: 'proof-token-at-least-16-chars',
    });
    expect(emailRes2.success).toBe(true);
    if (emailRes2.success && 'newEmailAddress' in emailRes2.data) {
      expect(emailRes2.data.newEmailAddress).toBe('new@example.com');
    }

    expect(
      updatePreferencesSchema.safeParse({
        language: 'hi',
        notifications: { marketUpdates: false },
      }).success,
    ).toBe(true);
  });

  it('validates privacy request, consent, and support schemas', () => {
    expect(
      createPrivacyRequestSchema.safeParse({
        requestType: 'ERASURE',
        currentPassword: 'secret',
      }).success,
    ).toBe(true);

    expect(
      createConsentSchema.safeParse({
        documentId: '11111111-1111-4111-8111-111111111111',
        purposeCode: 'PRIVACY_NOTICE',
        decision: 'ACKNOWLEDGED',
      }).success,
    ).toBe(true);

    expect(
      createSupportSchema.safeParse({
        category: 'LOGIN_ISSUE',
        description: 'Unable to receive SMS OTP on Airtel.',
      }).success,
    ).toBe(true);
  });
});

