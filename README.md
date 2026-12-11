# SIFGuru backend services

This repository contains the research API, identity API, Python ingestion workers,
database migrations, and VPS deployment configuration. This update contains no
Flutter application or admin frontend changes.

- `Backend/`: Fastify/TypeScript research API and its tests.
- `Schedular/`: Python NAV, factsheet, benchmark and AMFI NFO workers, schemas and migrations.
- `user-profile-mgmt/backend/`: identity, authentication and profile API.
- `deploy/`: production Docker Compose, HTTPS gateway and environment examples.

## Production VPS

Configure all public URLs from one origin, then deploy using the validated scripts:

```bash
python3 deploy/configure_vps.py init --base-url https://187.127.178.97:8443 --tls internal
# Fill the private SMTP settings; retain existing PostgreSQL certificates.
python3 deploy/configure_vps.py check --require-certificates
bash deploy/deploy-vps.sh
```

For a fresh host, generate PostgreSQL certificates before the check. The full
steps, domain/public-certificate mode and public app-config export are in
[the deployment runbook](deploy/README.md). No frontend updates are included here.

Follow [the VPS deployment runbook](deploy/README.md). Both APIs use
`https://187.127.178.97:8443`: research routes under `/api/`, identity under `/api/v1/`.
The NFO update includes migration 0012, explicit production public-source opt-in,
separate non-owner API/worker logins, history-preserving grants and four IST slots.
The API excludes synthetic fixtures from normal responses.

A GitHub push updates source control. Apply the documented migration and restart
on the VPS to enable the new endpoints there. Preserve the existing database
volumes, real environment files and Caddy CA; examples contain placeholders only.

## Backend development

Install the locked Node dependencies separately in `Backend/` and
`user-profile-mgmt/backend/`. Research loads `Schedular/.env` by default;
`SIF_ENV_FILE` selects another private environment file. Development commands
start the corresponding backend directly and do not require the full app's
local launchers.

```sh
cd Backend
npm ci
npm run build
npm start
# For development: npm run dev
```

Identity uses its existing `user-profile-mgmt/.env` configuration. Python worker
requirements are locked in `Schedular/ingestion/requirements.lock.txt` and
`Schedular/requirements-scheduler.lock.txt`. The research Docker image installs
the complete worker runtime. The full app workspace's local-only helper commands
in the historical NFO guide are not part of this backend export.

Existing admin web assets in the repository are retained unchanged for the
current Caddy build. The Flutter source and APK builds remain in the application
repository. `render.yaml` is retained for existing Render deployments; the VPS
configuration is in `deploy/`.
