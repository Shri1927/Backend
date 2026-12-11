-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "ingest";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "investment";

-- CreateEnum
CREATE TYPE "ingest"."GmailAuthMethod" AS ENUM ('IMAP_APP_PASSWORD', 'GMAIL_OAUTH');

-- CreateEnum
CREATE TYPE "ingest"."GmailConnectionStatus" AS ENUM ('UNKNOWN', 'CONNECTED', 'AUTH_FAILED', 'ERROR');

-- CreateEnum
CREATE TYPE "ingest"."ImportTriggerType" AS ENUM ('SCHEDULED', 'MANUAL', 'RETRY');

-- CreateEnum
CREATE TYPE "ingest"."ImportJobStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'PARTIAL', 'FAILED');

-- CreateEnum
CREATE TYPE "ingest"."AttachmentStatus" AS ENUM ('DOWNLOADED', 'DECRYPTED', 'DECRYPT_FAILED', 'PARSE_FAILED', 'PROCESSED', 'DUPLICATE');

-- CreateEnum
CREATE TYPE "ingest"."QuarantineFailureStage" AS ENUM ('SCHEMA', 'MAPPING', 'VALIDATION', 'CLASSIFICATION', 'OWNERSHIP');

-- CreateEnum
CREATE TYPE "ingest"."QuarantineResolutionStatus" AS ENUM ('OPEN', 'RETRIED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "investment"."InvestmentCategory" AS ENUM ('SIF', 'MUTUAL_FUND');

-- CreateTable
CREATE TABLE "ingest"."gmail_accounts" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "account_name" VARCHAR(120) NOT NULL,
    "gmail_address" VARCHAR(255) NOT NULL,
    "auth_method" "ingest"."GmailAuthMethod" NOT NULL DEFAULT 'IMAP_APP_PASSWORD',
    "credential_encrypted" BYTEA NOT NULL,
    "connection_status" "ingest"."GmailConnectionStatus" NOT NULL DEFAULT 'UNKNOWN',
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "last_connection_test_at" TIMESTAMPTZ,
    "last_synced_at" TIMESTAMPTZ,
    "last_error_summary" VARCHAR(500),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gmail_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingest"."mapping_profiles" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "provider_code" VARCHAR(60) NOT NULL,
    "report_type" VARCHAR(80) NOT NULL,
    "profile_name" VARCHAR(150) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "dbf_column_signature" JSONB,
    "field_mappings" JSONB NOT NULL,
    "required_fields" JSONB NOT NULL DEFAULT '[]',
    "normalization_rules" JSONB NOT NULL DEFAULT '{}',
    "allowed_txn_types" JSONB NOT NULL DEFAULT '[]',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mapping_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingest"."report_sources" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "gmail_account_id" UUID NOT NULL,
    "source_name" VARCHAR(150) NOT NULL,
    "provider_name" VARCHAR(80) NOT NULL,
    "authorized_senders" TEXT[],
    "subject_pattern" VARCHAR(255) NOT NULL DEFAULT '',
    "attachment_pattern" VARCHAR(255) NOT NULL DEFAULT '*.zip',
    "expected_attachment_format" VARCHAR(20) NOT NULL DEFAULT 'ZIP',
    "expected_internal_format" VARCHAR(20) NOT NULL DEFAULT 'DBF',
    "report_type" VARCHAR(80) NOT NULL,
    "zip_password_encrypted" BYTEA,
    "password_rule" JSONB,
    "password_version" INTEGER NOT NULL DEFAULT 1,
    "mapping_profile_id" UUID,
    "sync_interval_minutes" INTEGER NOT NULL DEFAULT 5,
    "historical_start_date" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "last_synced_at" TIMESTAMPTZ,
    "last_uid_validity" VARCHAR(60),
    "last_processed_uid" VARCHAR(60),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingest"."import_jobs" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "trigger_type" "ingest"."ImportTriggerType" NOT NULL DEFAULT 'SCHEDULED',
    "status" "ingest"."ImportJobStatus" NOT NULL DEFAULT 'QUEUED',
    "emails_scanned" INTEGER NOT NULL DEFAULT 0,
    "attachments_downloaded" INTEGER NOT NULL DEFAULT 0,
    "files_decrypted" INTEGER NOT NULL DEFAULT 0,
    "records_extracted" INTEGER NOT NULL DEFAULT 0,
    "valid_sif_records" INTEGER NOT NULL DEFAULT 0,
    "records_imported" INTEGER NOT NULL DEFAULT 0,
    "records_duplicate" INTEGER NOT NULL DEFAULT 0,
    "records_excluded_mf" INTEGER NOT NULL DEFAULT 0,
    "records_quarantined" INTEGER NOT NULL DEFAULT 0,
    "records_unmatched" INTEGER NOT NULL DEFAULT 0,
    "failure_category" VARCHAR(80),
    "error_summary" VARCHAR(500),
    "started_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingest"."processed_emails" (
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "job_id" UUID,
    "mailbox" VARCHAR(100) NOT NULL DEFAULT 'INBOX',
    "uid_validity" VARCHAR(60) NOT NULL,
    "email_uid" VARCHAR(60) NOT NULL,
    "message_id" VARCHAR(255),
    "sender_email" VARCHAR(255) NOT NULL,
    "email_subject" VARCHAR(500),
    "received_at" TIMESTAMPTZ NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PROCESSED',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_emails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingest"."processed_attachments" (
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "processed_email_id" UUID,
    "job_id" UUID,
    "mime_part_id" VARCHAR(60),
    "attachment_filename" VARCHAR(255) NOT NULL,
    "sha256_hash" CHAR(64) NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "status" "ingest"."AttachmentStatus" NOT NULL DEFAULT 'DOWNLOADED',
    "failure_category" VARCHAR(80),
    "error_summary" VARCHAR(500),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingest"."quarantined_records" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "attachment_id" UUID NOT NULL,
    "job_id" UUID,
    "row_number" INTEGER NOT NULL,
    "internal_filename" VARCHAR(255) NOT NULL,
    "failure_stage" "ingest"."QuarantineFailureStage" NOT NULL,
    "raw_payload_encrypted" BYTEA NOT NULL,
    "validation_errors" JSONB NOT NULL,
    "resolution_status" "ingest"."QuarantineResolutionStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quarantined_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "investment"."folios" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "user_id" UUID,
    "ownership_verified" BOOLEAN NOT NULL DEFAULT false,
    "ownership_verified_at" TIMESTAMPTZ,
    "pan_lookup_hash" BYTEA NOT NULL,
    "pan_encrypted" BYTEA NOT NULL,
    "pan_last_four" CHAR(4) NOT NULL,
    "investor_name" VARCHAR(200),
    "folio_number" VARCHAR(60) NOT NULL,
    "amc_code" VARCHAR(40) NOT NULL,
    "amc_name" VARCHAR(150) NOT NULL,
    "is_sif" BOOLEAN NOT NULL DEFAULT true,
    "last_synced_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "folios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "investment"."transactions" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "folio_id" UUID NOT NULL,
    "attachment_id" UUID,
    "source_provider" VARCHAR(60) NOT NULL,
    "source_report_type" VARCHAR(80) NOT NULL,
    "source_txn_ref" VARCHAR(120) NOT NULL,
    "source_record_number" INTEGER,
    "mapping_version" INTEGER NOT NULL DEFAULT 1,
    "scheme_code" VARCHAR(60) NOT NULL,
    "scheme_name" VARCHAR(255) NOT NULL,
    "strategy_code" VARCHAR(60),
    "isin" VARCHAR(20),
    "investment_category" "investment"."InvestmentCategory" NOT NULL DEFAULT 'SIF',
    "txn_type" VARCHAR(60) NOT NULL,
    "txn_date" DATE NOT NULL,
    "posting_date" DATE,
    "amount" DECIMAL(18,4) NOT NULL,
    "units" DECIMAL(18,6) NOT NULL,
    "nav" DECIMAL(18,6),
    "txn_status" VARCHAR(40) NOT NULL DEFAULT 'CONFIRMED',
    "is_reversal" BOOLEAN NOT NULL DEFAULT false,
    "reversal_reference" VARCHAR(120),
    "reverses_txn_id" UUID,
    "imported_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gmail_accounts_app_addr_uq" ON "ingest"."gmail_accounts"("application_id", "gmail_address");

-- CreateIndex
CREATE UNIQUE INDEX "mapping_profiles_ver_uq" ON "ingest"."mapping_profiles"("application_id", "provider_code", "report_type", "version");

-- CreateIndex
CREATE INDEX "report_sources_active_idx" ON "ingest"."report_sources"("is_active", "last_synced_at");

-- CreateIndex
CREATE UNIQUE INDEX "report_sources_app_name_uq" ON "ingest"."report_sources"("application_id", "source_name");

-- CreateIndex
CREATE INDEX "import_jobs_source_idx" ON "ingest"."import_jobs"("source_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "processed_emails_uid_uq" ON "ingest"."processed_emails"("source_id", "mailbox", "uid_validity", "email_uid");

-- CreateIndex
CREATE INDEX "processed_attachments_retry_idx" ON "ingest"."processed_attachments"("status", "next_retry_at");

-- CreateIndex
CREATE UNIQUE INDEX "processed_attachments_hash_uq" ON "ingest"."processed_attachments"("source_id", "sha256_hash");

-- CreateIndex
CREATE INDEX "quarantine_status_idx" ON "ingest"."quarantined_records"("application_id", "resolution_status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "folios_user_verified_idx" ON "investment"."folios"("user_id", "ownership_verified");

-- CreateIndex
CREATE INDEX "folios_pan_hash_idx" ON "investment"."folios"("pan_lookup_hash");

-- CreateIndex
CREATE UNIQUE INDEX "folios_app_amc_folio_pan_uq" ON "investment"."folios"("application_id", "amc_code", "folio_number", "pan_lookup_hash");

-- CreateIndex
CREATE INDEX "txns_folio_date_idx" ON "investment"."transactions"("folio_id", "txn_date" DESC);

-- CreateIndex
CREATE INDEX "txns_app_scheme_idx" ON "investment"."transactions"("application_id", "scheme_code");

-- CreateIndex
CREATE UNIQUE INDEX "txns_folio_provider_ref_status_uq" ON "investment"."transactions"("folio_id", "source_provider", "source_txn_ref", "txn_status");

-- AddForeignKey
ALTER TABLE "ingest"."gmail_accounts" ADD CONSTRAINT "gmail_accounts_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."mapping_profiles" ADD CONSTRAINT "mapping_profiles_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."report_sources" ADD CONSTRAINT "report_sources_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."report_sources" ADD CONSTRAINT "report_sources_gmail_account_id_fkey" FOREIGN KEY ("gmail_account_id") REFERENCES "ingest"."gmail_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."report_sources" ADD CONSTRAINT "report_sources_mapping_profile_id_fkey" FOREIGN KEY ("mapping_profile_id") REFERENCES "ingest"."mapping_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."import_jobs" ADD CONSTRAINT "import_jobs_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."import_jobs" ADD CONSTRAINT "import_jobs_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "ingest"."report_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."processed_emails" ADD CONSTRAINT "processed_emails_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "ingest"."report_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."processed_emails" ADD CONSTRAINT "processed_emails_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "ingest"."import_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."processed_attachments" ADD CONSTRAINT "processed_attachments_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "ingest"."report_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."processed_attachments" ADD CONSTRAINT "processed_attachments_processed_email_id_fkey" FOREIGN KEY ("processed_email_id") REFERENCES "ingest"."processed_emails"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."processed_attachments" ADD CONSTRAINT "processed_attachments_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "ingest"."import_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."quarantined_records" ADD CONSTRAINT "quarantined_records_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."quarantined_records" ADD CONSTRAINT "quarantined_records_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "ingest"."processed_attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingest"."quarantined_records" ADD CONSTRAINT "quarantined_records_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "ingest"."import_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment"."folios" ADD CONSTRAINT "folios_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment"."folios" ADD CONSTRAINT "folios_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment"."transactions" ADD CONSTRAINT "transactions_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment"."transactions" ADD CONSTRAINT "transactions_folio_id_fkey" FOREIGN KEY ("folio_id") REFERENCES "investment"."folios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment"."transactions" ADD CONSTRAINT "transactions_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "ingest"."processed_attachments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

