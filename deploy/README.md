# SIFGuru VPS deployment

The public base URL is configured once in `deploy/.env`. The existing VPS defaults
to `https://187.127.178.97:8443`. Research uses `/api/`, identity uses `/api/v1/`,
and the admin portal uses same-origin `/api/v1` requests. No credentials belong in
Flutter defines, Vite variables, Git, or Docker build arguments.

## 1. Prepare production settings

Run these commands on the VPS from the repository root. Use the existing checkout
and volumes for an upgrade; do not replace or reset them.

```bash
python3 deploy/configure_vps.py init --base-url https://187.127.178.97:8443 --tls internal
```

This creates `.env`, `research.env`, `research-migrate.env`, and `identity.env` in
`deploy/` when needed. It generates distinct strong secrets for a fresh installation,
preserves existing non-placeholder secrets, and rejects conflicting credentials.
It derives the gateway hostname/port, public API URLs, and admin origin from the
single base URL. Existing owner-as-runtime configurations are moved to separate
runtime logins while retaining the migration owner's password. Missing non-secret
settings are added from the examples; existing feature choices remain intact.

Fill `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM_EMAIL` in the private
`deploy/identity.env`, and set the SMTP host/port to your provider. Production
requires real SMTP; mock OTP is rejected. Gmail investment ingestion remains
disabled until its accounts and sources are configured. Do not enable it merely
to deploy the API.

For a DNS hostname with automatic public certificates instead:

```bash
python3 deploy/configure_vps.py init --base-url https://api.example.com --tls public
```

Point that hostname to the VPS first. Allow incoming TCP port 80 and the configured
HTTPS port (normally 443 for a domain or 8443 for the existing IP). PostgreSQL,
Redis, research port 10000 and identity port 4000 stay private to Docker.
Only the selected HTTPS port is published; preserve any separate legacy listener
explicitly if other clients still use it.

## 2. PostgreSQL TLS and preflight

For a new installation only, generate the research database certificates:

```bash
bash deploy/gen-pg-certs.sh
```

For an existing VPS, retain its existing `deploy/certs/pg` directory. The generator
refuses to overwrite certificates. The PostgreSQL certificate covers `research-db`;
research connections always use `PGSSLMODE=verify-full` and the mounted CA.

```bash
python3 deploy/configure_vps.py check --require-certificates
```

Preflight checks URL consistency, database targets, matching credentials, non-owner
research runtime logins, SMTP, AMFI flags and certificate files. It prints setting
names and problems, never secret values. Resolve failures before deploying.

## 3. Build, migrate and start

The VPS requires Python 3, Docker Engine and Docker Compose v2 with `--wait` support.
Run:

```bash
bash deploy/deploy-vps.sh
```

The script builds images before stopping APIs, waits for the databases and Redis,
backs up both databases into ignored `deploy/backups/`, stops API/worker processes,
and applies both research and Prisma migrations. The identity migration includes
the ingestion/investment schemas before the worker starts. Baseline seeding sets
up application permissions and legal documents; it does not import local accounts.
The research migration validates migration checksums and database identity,
provisions the non-owner runtime roles, and protects NFO history from deletion.

Only after migrations succeed does it start the research API, identity API,
identity worker and Caddy. It preserves Docker volumes and the existing Caddy CA;
it never runs `down -v`, resets Git, regenerates certificates, or rotates existing
secrets. If a migration fails, services remain stopped for review. Inspect the
migration logs and backups before retrying; do not delete the database volumes.

Public URLs are injected consistently into the API, worker and migration service.
The authenticated server-to-server research bridge uses `http://research:10000`
with an explicit, exact-host HTTP opt-in. Other production HTTP bridge origins
remain rejected. This removes the gateway/CA boot dependency; browser and mobile
traffic still use HTTPS. The background worker has no HTTP healthcheck because it
is a cron process, not an API server.

The script verifies `/health`, `/api/v1/health/ready` and `/api/nfos` with certificate
validation. For internal TLS it exports only the public Caddy root certificate.
Verification can also be run independently:

```bash
python3 deploy/verify_vps.py --ca deploy/caddy-root.crt
# Publicly trusted certificate mode:
python3 deploy/verify_vps.py
```

## 4. App base URL configuration

In the full application workspace, generate the matching Flutter build file:

```bash
python3 deploy/configure_vps.py app-config --base-url https://187.127.178.97:8443 --output Frontend/config/production.json
```

The generated file contains only public URLs and `APP_ENV=production`. Build on a
Windows development machine with:

```powershell
./Frontend/tool/build_vps_apk.ps1
# Or supply a separately generated public config:
./Frontend/tool/build_vps_apk.ps1 -ConfigFile deploy/client.production.json
```

Version defaults come from `Frontend/pubspec.yaml`. Both API URLs must share the
configured public HTTPS origin; localhost, mixed origins and duplicate API prefixes
are rejected. Changing compile-time URLs requires rebuilding the app.

The backend-only repository has no Flutter folder. There, omit `--output` to write
ignored `deploy/client.production.json`, then transfer that public file to the app
workspace. For the current IP/internal-CA setup, retain the existing Caddy CA volume
so installed apps continue to trust it. On a genuinely new internal CA, copy only its
public root into `Frontend/assets/certs/caddy-root.crt` and rebuild the app; never
copy its private key or bypass certificate verification. A public domain certificate
uses the platform trust store.

## NFO scheduling and operations

Production NFO sync requires `AMFI_NFO_SOURCE_MODE=amfi`,
`AMFI_NFO_SYNC_ENABLED=true`, and `AMFI_NFO_ALLOW_PUBLIC_IMPORT=true`.
Both local fixture flags remain false. Migration 0012 is additive; no local offers,
users, test records, downloaded data, or credentials are copied into production.
The API excludes synthetic records even if historical test rows exist.

The existing scheduler uses NFO slots at 01:45, 07:45, 13:45 and 19:45 IST,
a 300-second timeout and 5/10-minute retries. NAV, factsheet and benchmark times
retain their existing meanings. Keep one scheduler owner per production scope.
A failed/incomplete source snapshot retains the last complete published data.
An empty NFO list immediately after migration is valid until the first complete
AMFI snapshot is published.

```bash
cd deploy
docker compose ps
docker compose logs --tail 100 research identity-api identity-worker
```

The deployment examples are templates. A GitHub push alone does not apply these
migrations or restart a VPS; run the deployment command on the host.
