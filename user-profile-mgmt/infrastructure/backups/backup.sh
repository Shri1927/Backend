#!/usr/bin/env bash
# SIFGuru — Encrypted PostgreSQL Backup Script
# Usage: ./backup.sh
# Schedule via cron: 0 2 * * * /path/to/backup.sh >> /var/log/sifguru/backup.log 2>&1

set -euo pipefail

# ---- Configuration ----
BACKUP_DIR="/opt/sifguru/backups"
RETENTION_DAYS=7
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILENAME="sifguru_backup_${TIMESTAMP}.dump"
ENCRYPTED_FILENAME="${BACKUP_FILENAME}.enc"
LOG_FILE="/var/log/sifguru/backup.log"

# Database connection (set via environment or override here)
DB_HOST="${DB_HOST:-postgres}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-sifguru_dev}"
DB_USER="${DB_USER:-sifguru_user}"

# Encryption passphrase (must be set via environment variable)
BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:?Error: BACKUP_ENCRYPTION_KEY environment variable is not set}"

# ---- Functions ----
log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1"
}

cleanup_on_error() {
    log "ERROR: Backup failed. Cleaning up temporary files..."
    rm -f "${BACKUP_DIR}/${BACKUP_FILENAME}"
    rm -f "${BACKUP_DIR}/${ENCRYPTED_FILENAME}"
    exit 1
}

trap cleanup_on_error ERR

# ---- Main ----
log "Starting PostgreSQL backup..."

# Ensure backup directory exists
mkdir -p "${BACKUP_DIR}"

# Step 1: Dump the database in custom format
log "Dumping database '${DB_NAME}' from ${DB_HOST}:${DB_PORT}..."
pg_dump \
    -h "${DB_HOST}" \
    -p "${DB_PORT}" \
    -U "${DB_USER}" \
    -d "${DB_NAME}" \
    --format=custom \
    --compress=9 \
    --no-owner \
    --no-privileges \
    --file="${BACKUP_DIR}/${BACKUP_FILENAME}"

DUMP_SIZE=$(du -h "${BACKUP_DIR}/${BACKUP_FILENAME}" | cut -f1)
log "Database dump completed. Size: ${DUMP_SIZE}"

# Step 2: Encrypt the backup with OpenSSL AES-256-CBC
log "Encrypting backup..."
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 \
    -in "${BACKUP_DIR}/${BACKUP_FILENAME}" \
    -out "${BACKUP_DIR}/${ENCRYPTED_FILENAME}" \
    -pass env:BACKUP_ENCRYPTION_KEY

# Remove unencrypted dump
rm -f "${BACKUP_DIR}/${BACKUP_FILENAME}"

ENCRYPTED_SIZE=$(du -h "${BACKUP_DIR}/${ENCRYPTED_FILENAME}" | cut -f1)
log "Encryption completed. Encrypted size: ${ENCRYPTED_SIZE}"

# Step 3: Upload to off-site storage (placeholder)
# TODO: Implement off-site backup transfer
# Examples:
#   - AWS S3: aws s3 cp "${BACKUP_DIR}/${ENCRYPTED_FILENAME}" s3://your-bucket/backups/
#   - Rsync:  rsync -avz "${BACKUP_DIR}/${ENCRYPTED_FILENAME}" user@remote:/backups/
#   - Rclone: rclone copy "${BACKUP_DIR}/${ENCRYPTED_FILENAME}" remote:backups/
log "WARNING: Off-site backup upload is not configured. Please implement transfer to remote storage."

# Step 4: Cleanup old local backups (keep last N days)
log "Cleaning up backups older than ${RETENTION_DAYS} days..."
DELETED_COUNT=$(find "${BACKUP_DIR}" -name "sifguru_backup_*.dump.enc" -type f -mtime +${RETENTION_DAYS} -print -delete | wc -l)
log "Deleted ${DELETED_COUNT} old backup(s)."

# Step 5: Summary
TOTAL_BACKUPS=$(find "${BACKUP_DIR}" -name "sifguru_backup_*.dump.enc" -type f | wc -l)
TOTAL_SIZE=$(du -sh "${BACKUP_DIR}" | cut -f1)
log "Backup completed successfully."
log "  File: ${ENCRYPTED_FILENAME}"
log "  Total backups on disk: ${TOTAL_BACKUPS}"
log "  Total backup storage: ${TOTAL_SIZE}"

