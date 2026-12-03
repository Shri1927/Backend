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

describe('RBAC effective permissions & ceiling', () => {
  it('merges role permissions and overrides with explicit deny winning', async () => {
    const { computeEffectivePermissions, hasPermission } = await import(
      '../src/modules/rbac/rbac.service.js'
    );

    const effective = computeEffectivePermissions(
      'VB_ADMIN',
      ['users.view', 'users.edit', 'analytics.view'],
      [
        { code: 'users.edit', isAllowed: false },
        { code: 'users.contact.view', isAllowed: true },
      ],
    );

    expect(hasPermission(effective, 'users.view')).toBe(true);
    expect(hasPermission(effective, 'users.edit')).toBe(false);
    expect(hasPermission(effective, 'users.contact.view')).toBe(true);
  });

  it('enforces role ceiling: VB_ADMIN cannot be granted SUPER_ADMIN-only permissions', async () => {
    const { computeEffectivePermissions, hasPermission } = await import(
      '../src/modules/rbac/rbac.service.js'
    );

    const effective = computeEffectivePermissions(
      'VB_ADMIN',
      ['users.view', 'admins.manage'],
      [
        { code: 'permissions.manage', isAllowed: true },
        { code: 'system.monitor', isAllowed: true },
      ],
    );

    expect(hasPermission(effective, 'users.view')).toBe(true);
    expect(hasPermission(effective, 'admins.manage')).toBe(false);
    expect(hasPermission(effective, 'permissions.manage')).toBe(false);
    expect(hasPermission(effective, 'system.monitor')).toBe(false);
  });

  it('allows SUPER_ADMIN-only permissions for SUPER_ADMIN role', async () => {
    const { computeEffectivePermissions, hasPermission } = await import(
      '../src/modules/rbac/rbac.service.js'
    );

    const effective = computeEffectivePermissions('SUPER_ADMIN', [
      'admins.manage',
      'permissions.manage',
      'system.monitor',
    ]);

    expect(hasPermission(effective, 'admins.manage')).toBe(true);
    expect(hasPermission(effective, 'permissions.manage')).toBe(true);
    expect(hasPermission(effective, 'system.monitor')).toBe(true);
  });
});

describe('RBAC field-level masking', () => {
  it('masks PAN, DOB, mobile, and email by default and reveals DOB/contact only with permission', async () => {
    const { encrypt } = await import('../src/security/encryption.js');
    const { formatAdminUserDetail } = await import(
      '../src/modules/rbac/fieldFilter.js'
    );

    const mockUser = {
      id: 'user-1',
      userCode: 'SIF-1234',
      mobileEncrypted: encrypt('+919876543210'),
      emailEncrypted: encrypt('client@example.com'),
      mobileVerifiedAt: new Date(),
      emailVerifiedAt: null,
      createdAt: new Date(),
      lastLoginAt: null,
      profile: {
        fullName: 'Example User',
        dobEncrypted: encrypt('1990-08-15'),
        panEncrypted: encrypt('ABCDE1234F'),
        panLastFour: '234F',
      },
    };

    const restricted = formatAdminUserDetail(mockUser, [
      { code: 'users.view', allowed: true },
    ]);
    expect(restricted.panNumberMasked).toBe('XXXXX1234F');
    expect(restricted.dateOfBirth).toBeNull();
    expect(restricted.mobileNumber).toBe('*********3210');
    expect(restricted.emailAddress).toBe('cl***@example.com');

    const authorized = formatAdminUserDetail(mockUser, [
      { code: 'users.view', allowed: true },
      { code: 'users.contact.view', allowed: true },
      { code: 'users.dob.view', allowed: true },
    ]);
    expect(authorized.panNumberMasked).toBe('XXXXX1234F'); // Full PAN still masked
    expect(authorized.dateOfBirth).toBe('1990-08-15');
    expect(authorized.mobileNumber).toBe('+919876543210');
    expect(authorized.emailAddress).toBe('client@example.com');
  });
});

