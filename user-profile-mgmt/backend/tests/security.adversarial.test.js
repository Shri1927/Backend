import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { signAccessToken } from '../src/security/jwt.js';

describe('Adversarial & security HTTP boundary tests', () => {
  it('GET /api/v1/health/live returns 200 without leaking secrets', async () => {
    const res = await request(app).get('/api/v1/health/live');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('alive');
    expect(res.body.requestId).toBeTruthy();
  });

  it('rejects unauthenticated requests to protected client and admin endpoints with 401', async () => {
    const clientRes = await request(app).get('/api/v1/users/me');
    expect(clientRes.status).toBe(401);
    expect(clientRes.body.success).toBe(false);
    expect(clientRes.body.error.code).toBe('UNAUTHENTICATED');

    const adminRes = await request(app).get('/api/v1/admin/users');
    expect(adminRes.status).toBe(401);

    const saRes = await request(app).get('/api/v1/super-admin/admins');
    expect(saRes.status).toBe(401);
  });

  it('enforces audience isolation: mobile client JWT is rejected on admin & super-admin routes', async () => {
    const clientToken = signAccessToken(
      { sub: '11111111-1111-4111-8111-111111111111', sid: '22222222-2222-4222-8222-222222222222', role: 'CLIENT', appId: '33333333-3333-4333-8333-333333333333' },
      'sifguru-mobile',
    );

    const res1 = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(res1.status).toBe(401);

    const res2 = await request(app)
      .get('/api/v1/super-admin/admins')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(res2.status).toBe(401);
  });

  it('enforces audience isolation: admin JWT is rejected on mobile client routes', async () => {
    const adminToken = signAccessToken(
      { sub: '11111111-1111-4111-8111-111111111111', sid: '22222222-2222-4222-8222-222222222222', role: 'SUPER_ADMIN', appId: '33333333-3333-4333-8333-333333333333' },
      'sifguru-admin',
    );

    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(401);
  });

  it('rejects mass assignment / role escalation on public registration', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register/complete')
      .send({
        fullName: 'Attacker',
        dateOfBirth: '1990-01-01',
        panNumber: 'ABCDE1234F',
        mobileNumber: '+919876543210',
        emailAddress: 'attacker@example.com',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
        verificationToken: 'opaque-proof-token-at-least-16-chars',
        legalAcknowledgments: [
          { documentId: '11111111-1111-4111-8111-111111111111', decision: 'ACCEPTED' },
        ],
        role: 'SUPER_ADMIN',
      });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 JSON envelope on unknown routes', async () => {
    const res = await request(app).get('/api/v1/nonexistent-route');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });
});

