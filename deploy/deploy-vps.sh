#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

# No volume deletion, credential rotation, certificate regeneration, or Git reset.
python3 configure_vps.py check --require-certificates
docker compose config --quiet
docker compose --profile tools build research identity-api identity-worker identity-migrate caddy
docker compose up -d --wait --wait-timeout 120 research-db identity-db redis
docker compose up -d init-perms

mkdir -p backups
stamp="$(date -u +%Y%m%dT%H%M%SZ)-$$"
for service in research-db identity-db; do
  backup="backups/${service}-${stamp}.dump"
  docker compose exec -T "$service" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "${backup}.partial"
  test -s "${backup}.partial"
  mv "${backup}.partial" "$backup"
done

docker compose stop research identity-api identity-worker
docker compose --profile tools run --rm research-migrate
docker compose --profile tools run --rm identity-migrate
docker compose up -d --wait --wait-timeout 180 research identity-api identity-worker caddy

# Caddy preserves its existing CA volume. Export only the public root certificate.
tls_mode="$(python3 -c 'from pathlib import Path; from configure_vps import read_env; print(read_env(Path(".env"))["TLS_MODE"])')"
if [[ "$tls_mode" == "internal" ]]; then
  docker compose exec -T caddy sh -c 'for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do if test -s /data/caddy/pki/authorities/local/root.crt; then cat /data/caddy/pki/authorities/local/root.crt; exit 0; fi; sleep 1; done; exit 1' > caddy-root.crt.partial
  mv caddy-root.crt.partial caddy-root.crt
  python3 verify_vps.py --ca caddy-root.crt
else
  python3 verify_vps.py
fi
docker compose ps
