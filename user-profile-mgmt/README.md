# SIFGuru User Profile Management System

Centralized user identity and profile management system for the SIFGuru mobile research application. Manages authentication, personal information, administrator permissions, user analytics, technical support, security and privacy — independently from the financial research backend.

## Architecture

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

### Key Components

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Admin Frontend | React + TypeScript + Vite | Role-based admin SPA for Super Admin & VB Admins |
| Backend API | Node.js 24 + Express.js | Versioned REST/JSON APIs (`/api/v1`) |
| Database | PostgreSQL 17 | Authoritative identity and business data |
| Cache | Redis 7 | Rate limiting, OTP cooldowns, session cache |
| ORM | Prisma | Data access and versioned migrations |
| Auth | JWT + Argon2id + TOTP | Tokens, password hashing, admin MFA |
| SMS | Fast2SMS | OTP delivery for mobile verification |
| Deployment | Docker + Nginx | Containerized services on Hostinger VPS |

## Prerequisites

- **Node.js** 24 LTS
- **Docker** and **Docker Compose**
- **Git**

## Quick Start

```bash
# 1. Clone the repository
git clone <repository-url>
cd user-profile-mgmt

# 2. Copy environment configuration
cp .env.example .env
# Edit .env with your actual values (database passwords, JWT keys, etc.)

# 3. Start all services
docker compose up -d

# 4. Run database migrations
docker compose exec backend npx prisma migrate dev

# 5. Seed initial data (roles, permissions, default application)
docker compose exec backend node prisma/seed.js

# 6. Verify services are running
docker compose ps
```

The backend API will be available at `http://localhost:4000/api/v1` and the admin frontend at `http://localhost:5173`.

## Development Commands

For temporary local admin testing, set `ADMIN_MFA_ENABLED=false` in `.env` and
restart the backend. Email/password sign-in and invitation acceptance then issue
the normal admin session without authenticator enrollment or recovery codes.
Password checks, role permissions, session expiry, and CSRF checks still apply.
Existing MFA enrollments are preserved. Set the flag back to `true` and restart
to restore MFA. The flag defaults to `true`; outside development MFA stays enabled.

```bash
# Start development environment
docker compose up -d

# Stop all services
docker compose down

# View logs
docker compose logs -f backend
docker compose logs -f worker

# Run database migrations
docker compose exec backend npx prisma migrate dev

# Generate Prisma client after schema changes
docker compose exec backend npx prisma generate

# Open Prisma Studio (database GUI)
docker compose exec backend npx prisma studio

# Run tests
docker compose exec backend npm test

# Run linter
docker compose exec backend npm run lint

# Format code
docker compose exec backend npm run format
```

## Project Structure

```
user-profile-mgmt/
├── frontend/                    # React + TypeScript admin portal
│   ├── src/
│   │   ├── components/          # Reusable UI components
│   │   ├── layouts/             # Page layouts
│   │   ├── pages/               # Route pages
│   │   ├── features/            # Feature modules
│   │   ├── hooks/               # Custom React hooks
│   │   ├── services/            # API client services
│   │   ├── types/               # TypeScript type definitions
│   │   └── utils/               # Utility functions
│   ├── package.json
│   └── vite.config.ts
├── backend/                     # Node.js Express API
│   ├── src/
│   │   ├── config/              # App configuration
│   │   ├── database/            # Database client setup
│   │   ├── middleware/          # Express middleware
│   │   ├── security/            # Encryption, hashing, JWT
│   │   ├── utils/               # Shared utilities
│   │   ├── modules/             # Feature modules
│   │   │   ├── auth/            # Authentication & OTP
│   │   │   ├── users/           # User management
│   │   │   ├── profiles/        # Profile operations
│   │   │   ├── admins/          # Admin management
│   │   │   ├── otp/             # OTP generation & verification
│   │   │   ├── rbac/            # Role-based access control
│   │   │   ├── sessions/        # Session management
│   │   │   ├── devices/         # Device tracking
│   │   │   ├── analytics/       # Usage analytics
│   │   │   ├── reports/         # Report generation
│   │   │   ├── audit/           # Audit logging
│   │   │   ├── privacy/         # Privacy & consent
│   │   │   ├── support/         # Support records
│   │   │   └── applications/    # Multi-app support
│   │   ├── integrations/        # External services
│   │   │   ├── fast2sms/        # SMS provider
│   │   │   └── email/           # Email provider
│   │   ├── workers/             # Background job workers
│   │   ├── app.js               # Express app setup
│   │   └── server.js            # Server entry point
│   ├── prisma/
│   │   ├── schema.prisma        # Database schema
│   │   ├── migrations/          # Migration history
│   │   └── seed.js              # Database seeding
│   ├── tests/                   # Test suites
│   ├── package.json
│   └── Dockerfile
├── infrastructure/
│   ├── nginx/                   # Nginx configuration
│   ├── backups/                 # Backup scripts
│   └── monitoring/              # Monitoring setup
├── docs/                        # Project documentation
│   ├── prd.md                   # Product Requirements
│   ├── dbschema.md              # Database Schema Specification
│   ├── api-specification.md     # REST API Specification
│   └── techstack.md             # Technology Stack
├── .github/workflows/           # CI/CD pipelines
├── docker-compose.yml           # Development compose
├── docker-compose.prod.yml      # Production overrides
├── .env.example                 # Environment template
├── .gitignore
└── README.md
```

## API Documentation

Submitting a password-verified `ERASURE` request immediately revokes sessions and
blocks client login, token refresh, and authenticated client access while the
request is pending. This also applies to deletion requests submitted before the
access checks were added. The API continues to return a deletion request, not a
claim that data erasure has completed. Admin processing records the final
resolution. Approved erasure now deletes the client identity, including its
email/mobile/PAN lookup hashes, profile, credentials, devices and sessions in the
same transaction that completes the request. Privacy receipts and audit actions
remain with account references and personal details removed. Shared identities
or administrator accounts require coordinated review and cannot be completed by
this client erasure flow. Existing completed requests from the older flow require
an explicit, targeted repair; they are not bulk-deleted automatically.

### Local sample privacy and terms

For local registration testing, the backend includes readable sample privacy and
terms pages marked **Development sample only**. Publish their versioned metadata
to the existing local development database with:

```bash
cd backend
npm run db:seed:development-legal
```

This command requires `NODE_ENV=development`, a loopback PostgreSQL host, and the
`sifguru_dev` database. It refuses to supersede non-sample legal records and can
be rerun without duplicating the two documents. It does not modify users or
roles. `GET /api/v1/legal/documents` then returns `PRIVACY_NOTICE` and
`TERMS_AND_CONDITIONS`, version `dev-sample-v1`, with content hashes.

The pages are served only in development at
`/api/v1/legal/development/privacy.html` and
`/api/v1/legal/development/terms.html`. Restart the Node server after adding the
route. Flutter permits these loopback HTTP links only in development; release
policy links continue to require HTTPS. Replace sample policies with approved
documents before production use.

API documentation is available at `/api/v1/docs` when running the backend in development mode (powered by Swagger UI).

For the full API specification, see [docs/api-specification.md](docs/api-specification.md).

## Documentation

| Document | Description |
|----------|-------------|
| [Product Requirements](docs/prd.md) | Business requirements and user workflows |
| [Database Schema](docs/dbschema.md) | PostgreSQL schema specification (25 tables) |
| [API Specification](docs/api-specification.md) | REST API contracts (98 endpoints) |
| [Technology Stack](docs/techstack.md) | Architecture and technology decisions |

## Production Deployment

```bash
# Build and start production services
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build

# Run production migrations (after backup)
docker compose exec backend npx prisma migrate deploy
```

See [docs/techstack.md](docs/techstack.md) sections 11–12 for detailed deployment and CI/CD guidelines.

## License

Proprietary — AIKYAM. All rights reserved.

