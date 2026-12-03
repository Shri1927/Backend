import { describe, it, expect, beforeAll } from 'vitest';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/test';
  process.env.REDIS_URL = 'redis://localhost:6379';
  process.env.JWT_SIGNING_KEY = 'test-signing-key-at-least-32-chars-long';
  process.env.JWT_ISSUER = 'sifguru';
  process.env.JWT_ADMIN_AUDIENCE = 'sifguru-admin';
  process.env.JWT_CLIENT_AUDIENCE = 'sifguru-mobile';
  process.env.FIELD_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  process.env.IDENTIFIER_HMAC_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
  process.env.OTP_HMAC_KEY = '1111111111111111111111111111111111111111111111111111111111111111';
  process.env.FAST2SMS_API_KEY = 'mock';
  process.env.FAST2SMS_ROUTE = 'mock';
  process.env.ADMIN_ORIGIN = 'http://localhost:5173';
  process.env.PUBLIC_API_URL = 'http://localhost:4000';
});

describe('encryption & security utilities', () => {
  it('encrypts and decrypts AES-256-GCM payloads with unique IVs', async () => {
    const { encrypt, decrypt } = await import('../src/security/encryption.js');
    const c1 = encrypt('ABCDE1234F');
    const c2 = encrypt('ABCDE1234F');
    expect(Buffer.isBuffer(c1)).toBe(true);
    expect(c1.equals(c2)).toBe(false);
    expect(decrypt(c1)).toBe('ABCDE1234F');
    expect(decrypt(c2)).toBe('ABCDE1234F');
  });

  it('detects tampered ciphertext', async () => {
    const { encrypt, decrypt } = await import('../src/security/encryption.js');
    const cipher = encrypt('1990-08-15');
    cipher[cipher.length - 1] ^= 0xff;
    expect(() => decrypt(cipher)).toThrow();
  });

  it('produces 32-byte deterministic HMACs and verifies constant-time', async () => {
    const { hmac, verifyHmac } = await import('../src/security/encryption.js');
    const digest = hmac('ABCDE1234F');
    expect(digest.length).toBe(32);
    expect(verifyHmac('ABCDE1234F', digest)).toBe(true);
    expect(verifyHmac('ABCDE1234G', digest)).toBe(false);
  });

  it('generates 6-digit OTPs and binds hash to challengeId, purpose, and destination', async () => {
    const { generateOtpCode, hashOtp, verifyOtp } = await import('../src/security/encryption.js');
    const code = generateOtpCode();
    expect(code).toMatch(/^\d{6}$/);

    const hash = hashOtp(code, 'chal-1', 'REGISTRATION', '+919876543210');
    expect(verifyOtp(code, hash, 'chal-1', 'REGISTRATION', '+919876543210')).toBe(true);
    expect(verifyOtp(code, hash, 'chal-2', 'REGISTRATION', '+919876543210')).toBe(false);
    expect(verifyOtp(code, hash, 'chal-1', 'FORGOT_PASSWORD', '+919876543210')).toBe(false);
    expect(verifyOtp(code, hash, 'chal-1', 'REGISTRATION', '+919876543211')).toBe(false);
  });

  it('masks PAN, mobile, and email safely', async () => {
    const { maskPan, maskMobile, maskEmail } = await import('../src/security/encryption.js');
    expect(maskPan('ABCDE1234F')).toBe('XXXXX1234F');
    expect(maskMobile('+919876543210')).toBe('*********3210');
    expect(maskEmail('investor@example.com')).toBe('in***@example.com');
  });
});

describe('password & JWT utilities', () => {
  it('hashes and verifies Argon2id passwords', async () => {
    const { hashPassword, verifyPassword, isCommonPassword } = await import('../src/security/password.js');
    const hash = await hashPassword('CorrectHorseBatteryStaple!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'CorrectHorseBatteryStaple!')).toBe(true);
    expect(await verifyPassword(hash, 'wrong-password')).toBe(false);
    expect(isCommonPassword('password1234')).toBe(true);
  });

  it('signs and verifies audience-scoped JWTs', async () => {
    const { signAccessToken, verifyAccessToken } = await import('../src/security/jwt.js');
    const token = signAccessToken(
      { sub: 'user-1', sid: 'sess-1', role: 'CLIENT', appId: 'app-1' },
      'sifguru-mobile',
    );
    const decoded = verifyAccessToken(token, 'sifguru-mobile');
    expect(decoded.sub).toBe('user-1');
    expect(decoded.sid).toBe('sess-1');
    expect(() => verifyAccessToken(token, 'sifguru-admin')).toThrow();
  });
});

