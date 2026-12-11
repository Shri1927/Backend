#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CERT_DIR="${SCRIPT_DIR}/certs/pg"

if [[ -e "${CERT_DIR}/ca.crt" || -e "${CERT_DIR}/ca.key" || -e "${CERT_DIR}/server.crt" || -e "${CERT_DIR}/server.key" ]]; then
  echo "Error: certificates already exist in ${CERT_DIR}. Refusing to overwrite." >&2
  exit 1
fi

mkdir -p "${CERT_DIR}"

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

# 1. Private CA (10 years)
openssl genrsa -out "${CERT_DIR}/ca.key" 4096
openssl req -x509 -new -nodes -key "${CERT_DIR}/ca.key" \
  -sha256 -days 3650 \
  -subj "/CN=SIFGuru-Postgres-CA" \
  -out "${CERT_DIR}/ca.crt"

# 2. Server key & CSR for research-db
openssl genrsa -out "${CERT_DIR}/server.key" 2048
openssl req -new -key "${CERT_DIR}/server.key" \
  -subj "/CN=research-db" \
  -out "${TMP_DIR}/server.csr"

cat > "${TMP_DIR}/server.ext" <<EOF
authorityKeyIdentifier=keyid,issuer
basicConstraints=CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:research-db
EOF

# 3. Sign server cert (825 days)
openssl x509 -req -in "${TMP_DIR}/server.csr" \
  -CA "${CERT_DIR}/ca.crt" -CAkey "${CERT_DIR}/ca.key" -CAcreateserial \
  -out "${CERT_DIR}/server.crt" -days 825 -sha256 \
  -extfile "${TMP_DIR}/server.ext"

# Remove serial file created next to ca.crt if present
rm -f "${CERT_DIR}/ca.srl"

# 4. Permissions & ownership (Postgres container UID/GID 999)
chmod 600 "${CERT_DIR}/ca.key" "${CERT_DIR}/server.key"
chmod 644 "${CERT_DIR}/ca.crt" "${CERT_DIR}/server.crt"
if [[ "$(id -u)" == "0" ]]; then
  chown 999:999 "${CERT_DIR}/server.key" "${CERT_DIR}/server.crt"
else
  sudo chown 999:999 "${CERT_DIR}/server.key" "${CERT_DIR}/server.crt"
fi

echo "Generated PostgreSQL CA and server certificates in ${CERT_DIR}"
