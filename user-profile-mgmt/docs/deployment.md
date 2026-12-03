# SIFGuru — Hostinger VPS Deployment & Operations Runbook

## 1. Prerequisites
- Hostinger VPS running **Ubuntu 24.04 LTS** (recommended baseline: 2 vCPU, 8 GB RAM, 100 GB SSD).
- Docker Engine & Docker Compose v2 installed.
- Domain DNS A-records pointing to VPS IP (e.g., `admin.<domain>`, `api.<domain>`).
- Production secrets generated (never commit `.env` to Git):
  - `JWT_SIGNING_KEY` (random 64-char hex)
  - `FIELD_ENCRYPTION_KEY`, `IDENTIFIER_HMAC_KEY`, `OTP_HMAC_KEY` (32-byte hex each)
  - `FAST2SMS_API_KEY`, `FAST2SMS_ROUTE` (approved DLT route)
  - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`

## 2. Initial Server Setup
1. Clone repository and create `.env` from `.env.example`.
2. Build frontend production bundle or let Docker build `frontend/Dockerfile`.
3. Obtain TLS certificates via Certbot / Let's Encrypt and mount into `infrastructure/nginx/`.
4. Start production stack:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   ```

## 3. Database Migration & Initial Provisioning
1. Run reviewed Prisma migrations:
   ```bash
   docker compose exec backend npx prisma migrate deploy
   ```
2. Seed `SIFGURU` application, roles, and permissions:
   ```bash
   docker compose exec backend node prisma/seed.js
   ```
3. Provision the initial AIKYAM Super Admin (outputs a single-use invitation token):
   ```bash
   docker compose exec backend node prisma/provision-super-admin.js "AIKYAM Super Admin" "superadmin@aikyam.in" "+919000000000"
   ```
4. Open `/accept-invitation` in the Admin Portal, set a 12+ char passphrase, enroll TOTP MFA, and store the 8 recovery codes offline.

## 4. Backup & Restore Drill
- Daily encrypted backups run via `infrastructure/backups/backup.sh` (cron on host or backup container).
- **Restore verification**:
  1. Decrypt backup file with `gpg --decrypt` / `openssl enc -d`.
  2. Restore into a staging PostgreSQL instance with `pg_restore --clean --if-exists`.
  3. Run `npx prisma migrate status` and verify row counts and sample encrypted-field decryption.

## 5. Rollback Procedure
1. Pull/tag previous known-good Docker image SHA.
2. Restart `backend`, `worker`, and `nginx` with the previous image tag.
3. Database migrations follow expand/contract compatibility; restore from pre-deployment snapshot only if a destructive data change occurred.


## 6. Outbound SMTP & Email Deliverability
- Ensure Hostinger VPS allows outbound TCP on **465** (SSL) or **587** (STARTTLS). Do not open inbound SMTP ports.
- Configure **SPF**, **DKIM**, and **DMARC** records for the sender domain.
- Test live SMTP from the backend container with `npm run test:smtp`.
