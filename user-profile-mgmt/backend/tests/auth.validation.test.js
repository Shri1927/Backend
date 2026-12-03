import { describe, it, expect } from 'vitest';
import {
  normalizeName,
  normalizePan,
  normalizeMobile,
  normalizeEmail,
  classifyLoginIdentifier,
} from '../src/utils/normalizers.js';
import {
  registerCompleteSchema,
  loginSchema,
} from '../src/modules/auth/auth.validation.js';

describe('normalizers', () => {
  it('normalizes names, PAN, mobile, and email', () => {
    expect(normalizeName('  Rahul   Kumar  Sharma  ')).toBe('Rahul Kumar Sharma');
    expect(normalizePan('  abcde1234f ')).toBe('ABCDE1234F');
    expect(normalizeMobile('9876543210')).toBe('+919876543210');
    expect(normalizeMobile('09876543210')).toBe('+919876543210');
    expect(normalizeMobile('+91 98765-43210')).toBe('+919876543210');
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
  });

  it('classifies PAN and mobile login identifiers', () => {
    expect(classifyLoginIdentifier('abcde1234f')).toEqual({
      type: 'PAN',
      normalized: 'ABCDE1234F',
    });
    expect(classifyLoginIdentifier('9876543210')).toEqual({
      type: 'MOBILE',
      normalized: '+919876543210',
    });
    expect(classifyLoginIdentifier('invalid')).toBeNull();
  });
});

describe('auth validation schemas', () => {
  const validPayload = {
    fullName: 'Example User',
    dateOfBirth: '1990-08-15',
    panNumber: 'abcde1234f',
    mobileNumber: '9876543210',
    emailAddress: 'USER@Example.com',
    password: 'MySecurePassphrase123!',
    confirmPassword: 'MySecurePassphrase123!',
    verificationToken: 'opaque-proof-token-at-least-16-chars',
    legalAcknowledgments: [
      { documentId: '11111111-1111-4111-8111-111111111111', decision: 'ACCEPTED' },
    ],
  };

  it('accepts and normalizes valid 7-field registration', () => {
    const res = registerCompleteSchema.safeParse(validPayload);
    expect(res.success).toBe(true);
    expect(res.data.panNumber).toBe('ABCDE1234F');
    expect(res.data.mobileNumber).toBe('+919876543210');
    expect(res.data.emailAddress).toBe('user@example.com');
  });

  it('rejects future DOB, invalid PAN, mismatched passwords, and unknown fields', () => {
    expect(
      registerCompleteSchema.safeParse({ ...validPayload, dateOfBirth: '2099-01-01' }).success,
    ).toBe(false);
    expect(
      registerCompleteSchema.safeParse({ ...validPayload, panNumber: '12345ABCDE' }).success,
    ).toBe(false);
    expect(
      registerCompleteSchema.safeParse({ ...validPayload, confirmPassword: 'different-password' }).success,
    ).toBe(false);
    expect(
      registerCompleteSchema.safeParse({ ...validPayload, role: 'SUPER_ADMIN' }).success,
    ).toBe(false);
  });

  it('validates login payload', () => {
    expect(loginSchema.safeParse({ identifier: 'ABCDE1234F', password: 'secret' }).success).toBe(true);
    expect(loginSchema.safeParse({ identifier: 'ABCDE1234F', password: 'secret', extra: 1 }).success).toBe(false);
  });
});

