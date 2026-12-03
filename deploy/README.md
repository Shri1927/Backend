# SIFGuru Production Deployment Runbook (Ubuntu 24.04 VPS)

Target: Single Docker Compose stack behind Caddy on `https://187.127.178.97` using Caddy's internal CA.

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
cp identity.env.example identity.env
```

Ensure:
- `RESEARCH_DB_*` in `.env` matches `PG*` in `research.env`.
- `IDENTITY_DB_*` in `.env` matches `DATABASE_URL` in `identity.env`.
- `SIF_MONITOR_API_KEY` matches in both `research.env` and `identity.env`.

## 4. Start Databases & Redis

```bash
docker compose up -d research-db identity-db redis
```

## 5. Run Database Migrations

```bash
# Research DB migration (inside /app/Schedular)
docker compose run --rm --no-deps research sh -c "cd /app/Schedular && python3 -m database.migrate"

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
curl -k https://187.127.178.97/health
curl -k https://187.127.178.97/api/v1/health/ready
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
