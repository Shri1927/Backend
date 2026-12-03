const jsonBody = (schema, example) => ({
  required: true,
  content: {
    'application/json': {
      schema,
      ...(example && { example }),
    },
  },
});

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'SIFGuru User Profile Management API',
    version: '1.0.0',
    description:
      'Centralized identity, authentication, RBAC, analytics, reporting, privacy, and support API for SIFGuru.',
  },
  servers: [{ url: '/api/v1', description: 'API v1' }],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Mobile client JWT (audience: sifguru-mobile)',
      },
      AdminCookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'sg_admin_access',
        description: 'Admin HttpOnly cookie (audience: sifguru-admin, MFA required)',
      },
      CsrfHeader: {
        type: 'apiKey',
        in: 'header',
        name: 'X-CSRF-Token',
      },
    },
  },
  paths: {
    '/health/live': {
      get: { summary: 'Liveness probe', responses: { 200: { description: 'Alive' } } },
    },
    '/health/ready': {
      get: {
        summary: 'Readiness probe (DB & Redis)',
        responses: { 200: { description: 'Ready' }, 503: { description: 'Unavailable' } },
      },
    },
    '/legal/documents': {
      get: { summary: 'List published legal documents', responses: { 200: { description: 'OK' } } },
    },
    '/auth/register/request-otp': {
      post: {
        summary: 'Request registration email OTP (SMTP)',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['emailAddress'],
            properties: {
              emailAddress: { type: 'string', format: 'email' },
              fullName: { type: 'string' },
              dateOfBirth: { type: 'string', format: 'date' },
              panNumber: { type: 'string' },
              mobileNumber: { type: 'string' },
            },
          },
          { emailAddress: 'investor@example.com' },
        ),
        responses: { 202: { description: 'Accepted' }, 422: { description: 'Validation error' } },
      },
    },
    '/auth/register/verify-otp': {
      post: {
        summary: 'Verify registration email OTP',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['challengeId', 'otp'],
            properties: {
              challengeId: { type: 'string', format: 'uuid' },
              otp: { type: 'string', pattern: '^[0-9]{6}$' },
            },
          },
          { challengeId: '00000000-0000-4000-8000-000000000000', otp: '123456' },
        ),
        responses: { 200: { description: 'Verified' } },
      },
    },
    '/auth/register/resend-otp': {
      post: {
        summary: 'Resend registration email OTP',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['challengeId'],
            properties: { challengeId: { type: 'string', format: 'uuid' } },
          },
          { challengeId: '00000000-0000-4000-8000-000000000000' },
        ),
        responses: { 202: { description: 'Accepted' } },
      },
    },
    '/auth/register/complete': {
      post: {
        summary: 'Complete 7-field client registration',
        requestBody: jsonBody(
          {
            type: 'object',
            required: [
              'fullName',
              'dateOfBirth',
              'panNumber',
              'mobileNumber',
              'emailAddress',
              'password',
              'confirmPassword',
              'verificationToken',
              'legalAcknowledgments',
            ],
            properties: {
              fullName: { type: 'string' },
              dateOfBirth: { type: 'string', format: 'date' },
              panNumber: { type: 'string' },
              mobileNumber: { type: 'string' },
              emailAddress: { type: 'string', format: 'email' },
              password: { type: 'string', minLength: 12 },
              confirmPassword: { type: 'string', minLength: 12 },
              verificationToken: { type: 'string' },
              legalAcknowledgments: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['documentId', 'decision'],
                  properties: {
                    documentId: { type: 'string', format: 'uuid' },
                    decision: { type: 'string', enum: ['ACKNOWLEDGED', 'ACCEPTED'] },
                  },
                },
              },
            },
          },
          {
            fullName: 'Example Investor',
            dateOfBirth: '1992-05-15',
            panNumber: 'ABCDE1234F',
            mobileNumber: '+919876543210',
            emailAddress: 'investor@example.com',
            password: 'StrongPassphrase123!',
            confirmPassword: 'StrongPassphrase123!',
            verificationToken: '<verificationToken-from-verify-otp>',
            legalAcknowledgments: [
              { documentId: '00000000-0000-4000-8000-000000000001', decision: 'ACCEPTED' },
            ],
          },
        ),
        responses: { 201: { description: 'Created' }, 422: { description: 'Validation error' } },
      },
    },
    '/auth/login': {
      post: {
        summary: 'Client login (PAN or mobile + password)',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['identifier', 'password'],
            properties: {
              identifier: { type: 'string' },
              password: { type: 'string' },
            },
          },
          { identifier: 'ABCDE1234F', password: 'StrongPassphrase123!' },
        ),
        responses: { 200: { description: 'OK' }, 401: { description: 'Invalid credentials' } },
      },
    },
    '/auth/refresh': {
      post: {
        summary: 'Rotate client refresh token',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['refreshToken'],
            properties: { refreshToken: { type: 'string' } },
          },
          { refreshToken: '<refreshToken>' },
        ),
        responses: { 200: { description: 'Rotated' } },
      },
    },
    '/auth/logout': {
      post: {
        summary: 'Logout client session',
        security: [{ BearerAuth: [] }],
        responses: { 204: { description: 'No Content' } },
      },
    },
    '/auth/password/forgot': {
      post: {
        summary: 'Initiate password recovery (sends OTP to verified email)',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['identifier'],
            properties: { identifier: { type: 'string' } },
          },
          { identifier: 'ABCDE1234F' },
        ),
        responses: { 202: { description: 'Accepted' } },
      },
    },
    '/auth/password/verify-otp': {
      post: {
        summary: 'Verify password recovery email OTP',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['challengeId', 'otp'],
            properties: {
              challengeId: { type: 'string', format: 'uuid' },
              otp: { type: 'string' },
            },
          },
          { challengeId: '00000000-0000-4000-8000-000000000000', otp: '123456' },
        ),
        responses: { 200: { description: 'OK' } },
      },
    },
    '/auth/password/resend-otp': {
      post: {
        summary: 'Resend password recovery email OTP',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['challengeId'],
            properties: { challengeId: { type: 'string', format: 'uuid' } },
          },
          { challengeId: '00000000-0000-4000-8000-000000000000' },
        ),
        responses: { 202: { description: 'Accepted' } },
      },
    },
    '/auth/password/reset': {
      post: {
        summary: 'Reset password with single-use proof token',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['resetToken', 'password', 'confirmPassword'],
            properties: {
              resetToken: { type: 'string' },
              password: { type: 'string', minLength: 12 },
              confirmPassword: { type: 'string', minLength: 12 },
            },
          },
          {
            resetToken: '<resetToken-from-verify-otp>',
            password: 'NewStrongPassphrase123!',
            confirmPassword: 'NewStrongPassphrase123!',
          },
        ),
        responses: { 204: { description: 'No Content' } },
      },
    },
    '/users/me': {
      get: {
        summary: 'Get own profile',
        security: [{ BearerAuth: [] }],
        responses: { 200: { description: 'OK' } },
      },
      patch: {
        summary: 'Update own fullName',
        security: [{ BearerAuth: [] }],
        requestBody: jsonBody(
          { type: 'object', required: ['fullName'], properties: { fullName: { type: 'string' } } },
          { fullName: 'Updated Name' },
        ),
        responses: { 200: { description: 'OK' } },
      },
    },
    '/users/me/mobile/request-otp': {
      post: {
        summary: 'Request email OTP to authorize mobile change',
        security: [{ BearerAuth: [] }],
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['newMobileNumber', 'currentPassword'],
            properties: {
              newMobileNumber: { type: 'string' },
              currentPassword: { type: 'string' },
            },
          },
          { newMobileNumber: '+919876543211', currentPassword: 'StrongPassphrase123!' },
        ),
        responses: { 202: { description: 'Accepted' } },
      },
    },
    '/users/me/mobile/verify-otp': {
      post: {
        summary: 'Verify email OTP and update mobile number',
        security: [{ BearerAuth: [] }],
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['challengeId', 'otp'],
            properties: { challengeId: { type: 'string', format: 'uuid' }, otp: { type: 'string' } },
          },
          { challengeId: '00000000-0000-4000-8000-000000000000', otp: '123456' },
        ),
        responses: { 200: { description: 'Updated' } },
      },
    },
    '/users/me/email/request-verification': {
      post: {
        summary: 'Two-stage email change OTP request (CURRENT or NEW)',
        security: [{ BearerAuth: [] }],
        requestBody: jsonBody(
          {
            type: 'object',
            properties: {
              stage: { type: 'string', enum: ['CURRENT', 'NEW'] },
              currentPassword: { type: 'string' },
              newEmailAddress: { type: 'string', format: 'email' },
              currentEmailProof: { type: 'string' },
            },
          },
          { stage: 'CURRENT', currentPassword: 'StrongPassphrase123!' },
        ),
        responses: { 202: { description: 'Accepted' } },
      },
    },
    '/users/me/email/verify': {
      post: {
        summary: 'Verify current or new email OTP',
        security: [{ BearerAuth: [] }],
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['challengeId', 'otp'],
            properties: {
              challengeId: { type: 'string', format: 'uuid' },
              otp: { type: 'string' },
              currentEmailProof: { type: 'string' },
            },
          },
          { challengeId: '00000000-0000-4000-8000-000000000000', otp: '123456' },
        ),
        responses: { 200: { description: 'Verified' } },
      },
    },
    '/users/me/sessions': {
      get: {
        summary: 'List own sessions',
        security: [{ BearerAuth: [] }],
        responses: { 200: { description: 'OK' } },
      },
      delete: {
        summary: 'Revoke all own sessions',
        security: [{ BearerAuth: [] }],
        responses: { 204: { description: 'No Content' } },
      },
    },
    '/users/me/privacy/requests': {
      get: {
        summary: 'List own privacy requests',
        security: [{ BearerAuth: [] }],
        responses: { 200: { description: 'OK' } },
      },
      post: {
        summary: 'Create privacy request',
        security: [{ BearerAuth: [] }],
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['requestType', 'currentPassword'],
            properties: {
              requestType: { type: 'string', enum: ['ACCESS', 'CORRECTION', 'ERASURE', 'WITHDRAWAL'] },
              details: { type: 'string' },
              currentPassword: { type: 'string' },
            },
          },
          { requestType: 'ACCESS', currentPassword: 'StrongPassphrase123!' },
        ),
        responses: { 201: { description: 'Created' } },
      },
    },
    '/analytics/events': {
      post: {
        summary: 'Ingest single analytics event',
        security: [{ BearerAuth: [] }],
        responses: { 202: { description: 'Accepted' } },
      },
    },
    '/analytics/events/batch': {
      post: {
        summary: 'Ingest batch analytics events (1–100)',
        security: [{ BearerAuth: [] }],
        responses: { 202: { description: 'Accepted' } },
      },
    },
    '/admin-auth/login': {
      post: {
        summary: 'Admin login (pre-MFA)',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['emailAddress', 'password'],
            properties: {
              emailAddress: { type: 'string', format: 'email' },
              password: { type: 'string' },
            },
          },
          { emailAddress: 'superadmin@aikyam.in', password: '<password>' },
        ),
        responses: { 200: { description: 'MFA challenge' } },
      },
    },
    '/admin-auth/mfa/setup': {
      post: {
        summary: 'Initialize TOTP MFA setup',
        requestBody: jsonBody(
          { type: 'object', required: ['challengeId'], properties: { challengeId: { type: 'string', format: 'uuid' } } },
          { challengeId: '00000000-0000-4000-8000-000000000000' },
        ),
        responses: { 200: { description: 'QR & URI' } },
      },
    },
    '/admin-auth/mfa/verify': {
      post: {
        summary: 'Verify TOTP and issue session cookies',
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['challengeId', 'totpCode'],
            properties: { challengeId: { type: 'string', format: 'uuid' }, totpCode: { type: 'string' } },
          },
          { challengeId: '00000000-0000-4000-8000-000000000000', totpCode: '123456' },
        ),
        responses: { 200: { description: 'Authenticated' } },
      },
    },
    '/admin-auth/me': {
      get: {
        summary: 'Get own admin profile & permissions',
        security: [{ AdminCookieAuth: [] }],
        responses: { 200: { description: 'OK' } },
      },
    },
    '/admin/users': {
      get: {
        summary: 'VB Admin user directory',
        security: [{ AdminCookieAuth: [] }],
        responses: { 200: { description: 'OK' } },
      },
    },
    '/admin/users/search': {
      post: {
        summary: 'VB Admin exact PAN/contact search',
        security: [{ AdminCookieAuth: [], CsrfHeader: [] }],
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['field', 'value'],
            properties: { field: { type: 'string', enum: ['pan', 'mobile', 'email'] }, value: { type: 'string' } },
          },
          { field: 'pan', value: 'ABCDE1234F' },
        ),
        responses: { 200: { description: 'OK' } },
      },
    },
    '/admin/reports/generate': {
      post: {
        summary: 'Generate scoped CSV/XLSX/PDF report',
        security: [{ AdminCookieAuth: [], CsrfHeader: [] }],
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['reportType', 'format'],
            properties: {
              reportType: { type: 'string', enum: ['directory', 'registrations', 'growth', 'usage', 'platform', 'features'] },
              format: { type: 'string', enum: ['CSV', 'XLSX', 'PDF'] },
            },
          },
          { reportType: 'registrations', format: 'CSV' },
        ),
        responses: { 202: { description: 'Accepted' } },
      },
    },
    '/super-admin/admins': {
      get: {
        summary: 'List VB Admins',
        security: [{ AdminCookieAuth: [] }],
        responses: { 200: { description: 'OK' } },
      },
      post: {
        summary: 'Provision VB Admin via invitation',
        security: [{ AdminCookieAuth: [], CsrfHeader: [] }],
        requestBody: jsonBody(
          {
            type: 'object',
            required: ['fullName', 'emailAddress', 'mobileNumber'],
            properties: {
              fullName: { type: 'string' },
              emailAddress: { type: 'string', format: 'email' },
              mobileNumber: { type: 'string' },
            },
          },
          { fullName: 'VB Admin', emailAddress: 'vb@sifguru.in', mobileNumber: '+919876543210' },
        ),
        responses: { 201: { description: 'Created' } },
      },
    },
    '/super-admin/system/health': {
      get: {
        summary: 'System health telemetry (API, Postgres, Redis, SMTP)',
        security: [{ AdminCookieAuth: [] }],
        responses: { 200: { description: 'OK' } },
      },
    },
    '/super-admin/system/email': {
      get: {
        summary: 'SMTP email OTP delivery & health metrics',
        security: [{ AdminCookieAuth: [] }],
        responses: { 200: { description: 'OK' } },
      },
    },
    '/super-admin/audit-logs': {
      get: {
        summary: 'Filtered audit logs',
        security: [{ AdminCookieAuth: [] }],
        responses: { 200: { description: 'OK' } },
      },
    },
  },
};
