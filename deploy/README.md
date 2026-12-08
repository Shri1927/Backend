# SIFGuru Production Deployment Runbook (Ubuntu 24.04 VPS)

Target: Single Docker Compose stack behind Caddy on `https://187.127.178.97:8443` using Caddy's existing internal CA. The mobile production configuration uses this origin for both APIs. HTTPS on port 443 is retained for existing clients.

## Updating the existing VPS for NFO

A GitHub push updates source control; it does not by itself migrate or restart the VPS.
Keep the existing database volumes, `.env` files and Caddy CA. Do not regenerate
certificates or replace production settings with local development files.

1. Pull the new commit into the existing VPS checkout. Copy the **new keys** from
   `research.env.example` into the existing `research.env`; retain the actual database
   name, TLS root, scheduler scope, secrets and schedules already in use.
2. Create ignored `research-migrate.env` from `research-migrate.env.example`. Its
   `PGUSER`/`PGPASSWORD` are the existing migration owner. Set `BACKEND_PGUSER` and
   `SCHEDULER_PGUSER` to distinct non-owner runtime logins, with matching passwords
   in `research.env` (`PGUSER` is the API login there). Existing login passwords are
   checked and are never automatically rotated.
3. Align `ADMIN_ORIGIN`, `PUBLIC_API_URL`, and `SIF_API_BASE_URL` with port 8443 in
   `identity.env`, preserving the existing bridge key and Caddy CA volume path.
4. From `deploy/`, back up, build, migrate and restart:

```bash
mkdir -p backups
docker compose exec -T research-db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > backups/research-before-nfo.dump
docker compose build research
docker compose stop research
docker compose --profile tools run --rm research-migrate
docker compose up -d research
docker compose up -d --build identity-api identity-worker caddy
```

The one-off research migration validates the expected database and migration
checksums, applies pending migrations (including `0012_amfi_sif_nfo.sql`), creates
unprivileged reader/worker logins, grants the API read access and the worker
insert/update access to NFOs, and activates the real AMFI source only when
`AMFI_NFO_ALLOW_PUBLIC_IMPORT=true`. It disables fixture ingestion and does not
copy any local accounts, offers, history or test data. If the command fails,
resolve its reported configuration/migration problem before starting research.

The production flags enable the existing `amfi_nfo` job at 01:45, 07:45, 13:45,
and 19:45 IST with a 300-second timeout and existing 5/10-minute retries. NAV,
factsheet and benchmark schedules retain their existing times. Keep one internal
scheduler owner per production scope; avoid simultaneously enabling duplicate
external jobs. The worker checks the actual database/user, verifies database TLS,
serializes source publication and retains the last complete snapshot on failure.

```bash
curl --cacert caddy-root.crt https://187.127.178.97:8443/health
curl --cacert caddy-root.crt https://187.127.178.97:8443/api/v1/health/ready
curl --cacert caddy-root.crt https://187.127.178.97:8443/api/nfos
docker compose logs --tail 100 research
```

The NFO API should return 200, initially with an empty list until a complete AMFI
snapshot is published. Use the existing scheduler monitor to check the last
complete success and next retry. No fixture records are exposed by normal APIs.

## 1. Host Setup (Swap & Firewall)

```bash
# 2 GB swap (if not already present)
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# UFW firewall (SSH + HTTP/HTTPS only)
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 8443/tcp
sudo ufw enable
```

## 2. Generate PostgreSQL TLS Certificates

```bash
cd deploy
chmod +x gen-pg-certs.sh
./gen-pg-certs.sh
```

## 3. Configure Environment Files

Copy the example files and replace every `<generate>` / `<...>` placeholder with strong secrets (e.g., `openssl rand -hex 32`):

```bash
cp .env.example .env
cp research.env.example research.env
cp research-migrate.env.example research-migrate.env
cp identity.env.example identity.env
```

Ensure:
- `RESEARCH_DB_*` in `.env` matches the owner/database values in `research-migrate.env`.
- Runtime login names/passwords in `research.env` match their counterparts in `research-migrate.env`.
- `IDENTITY_DB_*` in `.env` matches `DATABASE_URL` in `identity.env`.
- `SIF_MONITOR_API_KEY` matches in both `research.env` and `identity.env`.

## 4. Start Databases & Redis

```bash
docker compose up -d research-db identity-db redis
```

## 5. Run Database Migrations

```bash
# Build the image used by the one-off migration profile.
docker compose build research
docker compose --profile tools run --rm research-migrate

# Identity DB migration & seed
docker compose --profile tools run --rm identity-migrate
```

## 6. Initialize Caddy Internal CA & Start Full Stack

Start `caddy` first so it initializes `/data/caddy/pki/authorities/local/root.crt` in `caddy_data`:

```bash
docker compose up -d --build caddy
docker compose up -d --build
```

## 7. Provision Initial Super Admin

```bash
docker compose --profile tools run --rm identity-migrate \
  node prisma/provision-super-admin.js "<Full Name>" "<email>" "<mobile>"
```

## 8. Verify Health Endpoints

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
curl --cacert caddy-root.crt https://187.127.178.97:8443/health
curl --cacert caddy-root.crt https://187.127.178.97:8443/api/v1/health/ready
```

## 9. Export Caddy Root CA (for Mobile / Browser Testing)

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
```

Install `caddy-root.crt` as a trusted root certificate on test devices if needed.

## 10. Switching to a Real Domain Later

1. Point DNS `A` record for `your-domain.com` to `187.127.178.97`.
2. In `deploy/Caddyfile`, replace `187.127.178.97` with `your-domain.com`, remove `default_sni 187.127.178.97`, and remove `tls internal` (Caddy will automatically provision Let's Encrypt certificates).
3. Update `ADMIN_ORIGIN`, `PUBLIC_API_URL`, and `SIF_API_BASE_URL` in `deploy/identity.env` to `https://your-domain.com` (and `/api/v1`). Remove `NODE_EXTRA_CA_CERTS` if using public Let's Encrypt.
4. Recreate containers: `docker compose up -d --force-recreate caddy identity-api identity-worker`.
