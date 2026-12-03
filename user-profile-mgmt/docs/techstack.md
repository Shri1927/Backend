# SIFGuru — Technology Stack Specification

**Version:** 1.0  
**Date:** 25 November 2026  
**Companion documents:** `prd.md`, `dbschema.md`  
**Architecture:** Modular monolith, independently deployable from the financial research backend.

## 1. Scope and fixed decisions

The system serves one AIKYAM technical Super Admin, four individual VB Admin accounts and Android/iOS clients. Both administrator roles share a single React web portal. Clients use the existing Flutter mobile application only. Registration is self-service, with mobile OTP verification and direct access after successful registration. Sign-in uses PAN or mobile number plus password. No subscriptions, payments, account-status dashboard, approval/rejection or manual client activation are included. Security lockouts, OTP delivery outcomes and session revocation are internal technical mechanisms, not business account statuses.

The following technology decisions supersede earlier Python/FastAPI, SQLAlchemy, Alembic and Next.js references in companion documents. Existing PostgreSQL logical schema and business requirements remain applicable; reconcile migrations and field constraints before implementation.

## 2. Final technology stack

| Layer | Selected technology | Responsibility |
|---|---|---|
| Admin frontend | React + TypeScript | Shared role-based admin SPA |
| Build tooling | Vite | Development and static production build |
| Styling | Tailwind CSS | Responsive interface and design tokens |
| UI components | shadcn/ui (recommended) | Accessible reusable components |
| Backend runtime | Node.js 24 LTS (proposed baseline) | JavaScript execution |
| Backend language | JavaScript ES modules | All API, service, worker and test source code in `.js` |
| API framework | Express.js | Versioned REST/JSON APIs |
| Database | PostgreSQL 17 (proposed baseline) | Authoritative identity and business data |
| ORM/migrations | Prisma + Prisma Migrate | Data access and versioned migrations |
| Cache | Redis | Distributed rate limits, short-lived challenges and cache |
| Authentication | JWT + Argon2id + TOTP | Tokens, password hashing, administrator MFA |
| SMS OTP | Fast2SMS | Delivery of backend-generated OTPs |
| Encryption | Node.js crypto, AES-256-GCM, HMAC-SHA256 | Protected fields and deterministic lookup |
| Mobile | Existing Flutter/Dart app | Android and iOS client integration |
| Deployment | Hostinger VPS, Ubuntu 24.04 LTS | Linux production host |
| Containers | Docker + Docker Compose | Reproducible services |
| Reverse proxy | Nginx | Static frontend, TLS and API proxy |
| TLS | Let's Encrypt / Certbot | Certificate issuance and renewal |
| Source control / CI | GitHub / GitHub Actions | Review, build, test and deploy |
| API contracts | OpenAPI | Shared mobile and admin integration contract |

Use supported releases, pin dependencies and container image versions, and commit lockfiles. Exact package versions must be resolved and tested together during implementation. Do not use floating `latest` production image tags. No TypeScript backend application source is required; Prisma schema and any tooling-specific configuration formats are exceptions, not a change of backend language.

## 3. System architecture

```mermaid
flowchart TD
 A[React admin portal] --> N[Nginx HTTPS]
 M[Flutter mobile app] --> N
 N -->|Static assets| F[React Vite dist]
 N -->|REST API| B[Node.js Express modular monolith]
 B --> P[(PostgreSQL)]
 B --> R[(Redis)]
 B --> S[Fast2SMS]
 B --> E[SMTP email provider]
 W[Dedicated Node.js worker] --> P
 W --> R
 P --> O[Encrypted off-site backups]
```

Keep financial research data in its existing backend/database. Integrate by stable UUID and narrowly scoped access tokens; do not expose identity database credentials to mobile clients or unrelated services. Future applications must have distinct application identifiers and scoped role assignments. Sharing an identity does not authorize sharing all personal data.

## 4. Frontend libraries and implementation

| Library | Purpose |
|---|---|
| `react`, `react-dom`, `typescript` | UI and type safety |
| `vite`, `tailwindcss` | Build and styles |
| `react-router-dom` | Navigation and protected routes |
| `@tanstack/react-query` | Server-state fetching, caching and invalidation |
| `@tanstack/react-table` | Server-paginated user directory |
| `react-hook-form`, `zod` | Form handling and validation |
| `axios` or native fetch | Central API client; choose one |
| `recharts` | Registration and usage charts |
| `lucide-react`, `sonner` | Icons and feedback |
| `zustand` | Optional lightweight local UI state |

Use TypeScript strict mode, accessible controls, keyboard navigation, clear loading/empty/error states, and responsive layouts. Use a common layout with role-specific navigation. Never rely on frontend route guards for actual authorization. Do not persist personal data or tokens in localStorage. Clear cached user-specific data on logout. Use generated API types from OpenAPI where practical.

## 5. Backend libraries and implementation

| Package / runtime feature | Purpose |
|---|---|
| `express` | HTTP routes and middleware |
| `prisma`, `@prisma/client` | ORM and migrations; use the selected release's PostgreSQL adapter if required |
| `jsonwebtoken` or `jose` | Signed JWT handling; choose one |
| `argon2` | Argon2id password hashing |
| `otplib`, `qrcode` | TOTP and enrollment QR |
| `ioredis` | Redis client |
| Native `node:crypto` | Secure randomness, encryption, HMAC |
| Native fetch or `axios` | Fast2SMS integration |
| `zod` | Request and environment validation |
| `helmet`, `cors`, `cookie-parser` | HTTP headers, origins and cookies |
| `express-rate-limit`, `rate-limit-redis` | Shared abuse limits |
| `nodemailer` | Optional transactional email verification |
| `pino`, `pino-http` | Structured, redacted logs |
| `exceljs`, `pdfkit` | Authorized report exports |
| `node-cron` | Dedicated maintenance worker scheduling |
| `swagger-ui-express` | Protected API documentation interface |
| `vitest`, `supertest` | Unit and API integration tests |
| `eslint`, `prettier` | Code standards |

Use `"type": "module"` in backend package.json. Separate route, controller, service, repository and validation responsibilities. Controllers handle HTTP; services implement business rules; repositories encapsulate data access. Validate every request server-side, use parameterized queries, and centralize error handling. Run scheduled jobs in a dedicated worker, with a distributed lock or equivalent singleton guarantee and idempotent job logic. Do not start duplicate schedulers in API replicas.

## 6. Authentication and security

### 6.1 Client registration and sign-in

Registration fields: full name as per PAN, DOB, PAN number, mobile number, email address, password and confirm password. Confirm password is validation-only. Normalize identifiers, verify mobile ownership, enforce database uniqueness atomically, hash password and create the CLIENT role/membership in a transaction. PAN format validation is not ownership verification or KYC. On successful registration issue a session without administrator approval.

Sign-in accepts either normalized PAN or mobile plus password. Both resolve the same UUID. Return generic invalid-credential errors; prevent enumeration and brute force. Never accept roles from public signup payloads. Email verification is supported; its mandatory timing remains a policy decision.

### 6.2 Passwords and sessions

- Argon2id with unique salts and workload-calibrated parameters; start at an established security baseline and benchmark on the VPS. Support rehashing as parameters evolve.
- Short-lived JWT access tokens (proposed 10–15 minutes); validate issuer, audience, signature algorithm, expiration and subject. Use separate audiences for admin and mobile access.
- Rotate opaque high-entropy refresh tokens on use; store only hashes and detect reuse. Suggested refresh lifetime: 30 days, configurable; stricter admin policy recommended.
- Revoke sessions on password reset, compromise or logout. Enforce permission changes promptly through backend checks or a token-version/revocation strategy.
- Admin portal uses Secure, HttpOnly, appropriately SameSite cookies; protect state-changing requests from CSRF. Prefer same-origin admin `/api/` routing.
- Mobile stores tokens with OS-backed secure storage. Never log secrets, passwords, tokens or authorization headers.
- Mandatory TOTP for all five admin accounts. Encrypt TOTP seeds; provide single-use hashed recovery codes. Prevent replay of a previously accepted TOTP timestep and rate-limit enrollment/recovery. No shared admin login.

### 6.3 PAN and personal data protection

Use AES-256-GCM authenticated encryption, unique random nonce for each encryption, and versioned key identifiers. Use separate HMAC-SHA256 keys for normalized PAN/mobile/email lookups and OTP hashing. Keep keys outside PostgreSQL, maintain rotation and recovery procedures, and back up key material securely. Mask PAN and restrict DOB/contact details through field-level authorization. No raw PAN, DOB or secrets in audit payloads, telemetry or standard exports. Use encrypted backups and least-privilege database roles.

Establish and document a legitimate business need for collecting PAN and DOB for a research-only app, applicable privacy notices, retention periods, age policy and secure correction/deletion processes before release. Do not claim KYC completion merely from PAN syntax or mobile OTP.

## 7. Fast2SMS OTP implementation

Provider: Fast2SMS. Backend owns OTP generation and verification; the provider is used only for SMS delivery via an approved route that supports externally generated codes. Confirm route, template, sender, DLT/KYC and pricing requirements before production. No Firebase Authentication dependency.

Workflow:

1. Validate normalized Indian mobile number and purpose (`REGISTRATION`, `FORGOT_PASSWORD`, `CHANGE_MOBILE`). Apply per-number, IP, installation and global budget limits.
2. Generate six digits using `crypto.randomInt(0, 1000000)` and zero-pad. Store keyed hash tied to challenge ID, purpose and destination; do not store plaintext OTP.
3. Send OTP through a backend-only Fast2SMS provider adapter over TLS. Apply timeouts and carefully handle ambiguous delivery failures without uncontrolled retries.
4. Verify using constant-time comparison and atomic attempt/expiry checks. Bind proof to the intended action and verified number; consume it exactly once during the relevant account operation.
5. Record sanitized delivery metadata, provider request identifier and verification timestamps. Never equate API acceptance with confirmed delivery.

| Parameter | Proposed initial value |
|---|---|
| OTP length | 6 digits |
| Validity | 5 minutes |
| Resend cooldown | 60 seconds |
| Verification attempts | 5 per challenge, with aggregate limits |
| Sends per number | 5/hour, plus daily/global limits |
| Resend | Invalidate previous challenge; preserve abuse counters |
| Verification proof | Short-lived, purpose-bound, single-use |

Use PostgreSQL as the authoritative OTP challenge/consumption record per `dbschema.md`; Redis supplies rate limits, cooldowns and optional cache. Do not implement conflicting verification state in both systems. Include a mock SMS adapter strictly for local/test environments; production startup must refuse mock mode. Add wallet balance and failure-rate monitoring where supported.

## 8. PostgreSQL and Redis

Retain the proposed 25-table database blueprint, including the MFA recovery code table. Logical schemas: `identity`, `auth`, `rbac`, `analytics`, `audit`, `privacy`, `support`, `platform`. Map Prisma models to existing schemas and table names. Use reviewed SQL migrations for PostgreSQL constraints/indexes not expressible in Prisma, and preserve them across future migrations.

- UUID primary identities; normalized keyed lookup indexes; database-enforced unique identities.
- Application-scoped RBAC; deny by default; enforce ownership and permissions on every protected operation.
- Transactions for signup, verified contact changes, password reset and permission updates.
- Use `TIMESTAMPTZ` for event times and UTC storage; display/report in Asia/Kolkata where appropriate.
- Paginate user directory server-side. Aggregate usage without unnecessary personal tracking. Monthly unique users must be counted distinctly.
- Redis is not the authoritative identity store. Keep private network access, authentication as appropriate, bounded memory and explicit TTLs. Fail closed for security-sensitive rate-limit/verification dependencies where safe operation cannot be assured.

Development: `prisma migrate dev` against disposable development databases. Production: reviewed migrations via `prisma migrate deploy` after backup; never `migrate reset`, destructive `db push` or unreviewed schema changes. Seed roles idempotently; securely provision initial administrator using an operator-controlled setup, not hardcoded passwords.

## 9. API standards and mobile integration

Base path: `/api/v1`. REST JSON, OpenAPI contract, stable error codes and request IDs. Use conventional HTTP status codes and bounded pagination. Never return internal stack traces or sensitive values. Validate authentication and RBAC for every protected request.

| API group | Representative endpoints |
|---|---|
| Client auth | POST `/auth/register`, `/auth/otp/request`, `/auth/otp/verify`, `/auth/login`, `/auth/refresh`, `/auth/logout` |
| Recovery | POST `/auth/forgot-password`, `/auth/reset-password` |
| Own profile | GET/PATCH `/users/me`, POST `/users/me/change-mobile`, `/users/me/change-email`, `/users/me/change-password` |
| Sessions/privacy | GET `/users/me/devices`, session revocation and verified deletion endpoints |
| Admin auth | Dedicated admin login, MFA challenge, refresh and logout routes |
| VB administration | GET `/admin/users`, `/admin/users/:id`, `/admin/analytics`, `/admin/reports` |
| Technical admin | `/super-admin/admins`, permission management, audit and system health |
| Analytics | POST `/analytics/events` with allowlisted fields |

These are representative contracts; finalize request/response schemas, verification completion endpoints, permissions and errors in a separate API specification. Preserve existing Flutter packages where equivalent. Recommended integrations: Dio, existing navigation/state management, flutter_secure_storage, pinput, device_info_plus and package_info_plus. Use environment-specific HTTPS base URLs, safe token refresh, timeouts and non-duplicating retries. FCM is optional and independent of OTP.

## 10. Repository structure

```text
sifguru-user-management/
  frontend/
    src/
      components/ layouts/ pages/ routes/ features/
      hooks/ services/ types/ utils/
      App.tsx
      main.tsx
    package.json
    vite.config.ts
    Dockerfile
  backend/
    src/
      config/ database/ middleware/ security/ utils/
      modules/
        auth/ users/ profiles/ admins/ otp/ rbac/
        sessions/ devices/ analytics/ reports/ audit/
        privacy/ support/ applications/
      integrations/fast2sms/ email/
      workers/
      app.js
      server.js
    prisma/schema.prisma
    prisma/migrations/
    prisma/seed.js
    tests/
    package.json
    Dockerfile
  infrastructure/nginx/
  infrastructure/backups/
  infrastructure/monitoring/
  .github/workflows/
  docs/prd.md
  docs/dbschema.md
  docs/techstack.md
  docs/api-specification.md
  docs/deployment.md
  docker-compose.yml
  docker-compose.prod.yml
  .env.example
  .gitignore
  README.md
```

Typical module: `auth.routes.js`, `auth.controller.js`, `auth.service.js`, `auth.repository.js`, `auth.validation.js`, `auth.test.js`. Keep the existing Flutter app in its own repository unless the team decides otherwise.

## 11. Hostinger VPS deployment

Recommended initial dedicated VPS: KVM 2 class (2 vCPU, 8 GB RAM, 100 GB storage, subject to actual plan specifications). This is a sizing proposal, not a verified capacity guarantee or hosting quotation. If existing research ingestion or other workloads share the server, inspect current CPU/RAM/disk and port usage before selecting resources. Ubuntu 24.04 LTS is the proposed host OS.

| Docker service | Internal port | Purpose |
|---|---|---|
| nginx | 80/443 | Public ingress and compiled React SPA |
| backend | 4000 | Express API |
| postgres | 5432 | Identity database |
| redis | 6379 | Private cache and rate limiting |
| worker | None | Scheduled aggregation and cleanup |

Only ingress ports 80/443 should be public for the application; restrict administrative SSH to trusted access. If the VPS already has a reverse proxy, integrate with that single ingress instead of binding conflicting ports. Keep backend, PostgreSQL and Redis private. Use persistent named volumes, health checks, restart policies, bounded logs and non-root application containers. Build React in a multi-stage Docker image and serve static files via Nginx with SPA fallback; proxy `/api/` separately. Configure request limits, upstream timeouts, correct trusted proxy handling and automated TLS renewal. Do not cache authentication or personal-data API responses at the proxy/CDN.

Example hostnames (placeholders, not registered domains): `admin.example.com`, `api.example.com`. Staging uses distinct hostnames, databases, credentials, token signing keys and volumes. Do not deploy staging alongside production without checking resource headroom. No real customer data in staging unless properly authorized and protected.

### Environment configuration

| Variable | Purpose |
|---|---|
| `NODE_ENV`, `PORT` | Runtime configuration |
| `DATABASE_URL`, `REDIS_URL` | Private connection settings |
| `JWT_ISSUER`, `JWT_ADMIN_AUDIENCE`, `JWT_CLIENT_AUDIENCE` | Token validation |
| `JWT_SIGNING_KEY` / key reference | Protected signing material |
| `FIELD_ENCRYPTION_KEY` / key reference | Versioned field encryption |
| `IDENTIFIER_HMAC_KEY`, `OTP_HMAC_KEY` | Separate cryptographic lookup/OTP keys |
| `FAST2SMS_API_KEY`, `FAST2SMS_ROUTE` | SMS provider settings |
| `FAST2SMS_TEMPLATE_ID`, `FAST2SMS_SENDER_ID` | Where required by chosen route |
| `OTP_TTL_SECONDS`, `OTP_RESEND_SECONDS` | OTP policy |
| `ADMIN_ORIGIN`, `PUBLIC_API_URL` | Allowed origins and external URLs |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Optional email service |
| `LOG_LEVEL` | Logging configuration |
| `VITE_API_BASE_URL` | Public frontend build setting; never a secret |

Variable names are proposed conventions, not provider API field names. Validate required settings at startup. Commit only `.env.example` with placeholders. Production secrets belong in restricted secret files or an appropriate secret manager, never Git or browser builds.

## 12. CI/CD and operational workflow

1. Pull request: install locked dependencies, lint, type-check frontend, run tests, validate Prisma migrations and OpenAPI.
2. Build immutable frontend/backend images tagged with commit SHA. Scan dependencies and images. Test against disposable PostgreSQL/Redis.
3. Deploy to staging, run migrations and smoke tests with controlled SMS usage.
4. Before production: verify backup, review migrations, approve deployment operationally, deploy pinned image versions, apply migrations once and check health.
5. Roll back application image if needed; use compatible expand/contract database migrations and a separate recovery plan for data changes.

Use restricted GitHub Actions secrets and deployment credentials. Never expose secrets in CI output. Keep a reproducible deployment runbook, including server reboot, rollback and disaster recovery.

### Monitoring and backup

Use Pino structured logs with redaction, Uptime Kuma or equivalent external uptime checks, readiness/liveness endpoints, CPU/memory/disk monitoring, database connection and query metrics, authentication failure/OTP abuse alerts and certificate expiry monitoring. Monitoring interfaces must not be publicly exposed without access controls.

Schedule encrypted PostgreSQL backups and transfer them to independent off-site storage. Hostinger snapshots are supplementary, not the only backup. Propose daily backups and a 24-hour RPO / 4-hour RTO initially; validate these targets with stakeholders and restore drills. Use point-in-time recovery if tighter RPO is required. Define retention and secure key recovery. Test restores before production and periodically thereafter.

## 13. Testing and release gates

| Test area | Required checks |
|---|---|
| Unit tests | Normalization, validation, OTP hashing/expiry, password verification, RBAC |
| API tests | Signup, duplicate races, PAN/mobile login, recovery, refresh rotation, logout |
| Security tests | OTP replay/resend abuse, enumeration, CSRF, IDOR, privilege escalation, MFA recovery |
| Database tests | Migrations, constraints, transactions, indexes, backup restore |
| Frontend tests | Forms, error states, accessibility, protected navigation; Vitest/Testing Library |
| E2E | Playwright admin workflows; Flutter integration tests for both mobile platforms |
| SMS tests | Real-number staging tests on representative networks; provider timeout and wallet failure |
| Operational tests | Reboot recovery, health checks, HTTPS, secret redaction, worker singleton behavior |
| Performance | Load test login and directory; tune Argon2 memory/concurrency and database pools |

Production gate: no known critical/high security defects, approved data handling policy, working real SMS route, successfully restored backup, tested migration and role isolation, and tested Android/iOS integration. Do not claim readiness solely from passing build checks.

## 14. Implementation assumptions and open decisions

- Express, Prisma, Vite, shadcn/ui, selected libraries and runtime versions are recommended implementation choices beyond the user's explicitly selected technologies.
- Actual Hostinger plan, domain, current workloads, concurrent user targets and available server resources have not been confirmed.
- Fast2SMS account and approved delivery route, DLT/template requirements and actual delivery have not been tested.
- Email verification timing, data retention, PAN/DOB collection justification and field-level admin permissions require business confirmation.
- Review `prd.md` and `dbschema.md` for any old Python references or migration mismatches. This document does not modify those files.
- Existing SIFGuru source code has not been inspected; compatibility must be established during integration.
- This is a technology specification, not an executed deployment or audited implementation.


---

## Update: SMTP Email OTP Stack
Fast2SMS has been replaced by **Nodemailer + SMTP** (`docs/smtp.md`). See `.env.example` for `SMTP_*` and `OTP_*` variables.
