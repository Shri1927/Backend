-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "analytics";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "audit";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "auth";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "identity";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "platform";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "privacy";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "rbac";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "support";

-- CreateEnum
CREATE TYPE "auth"."Platform" AS ENUM ('ANDROID', 'IOS', 'WEB_ADMIN');

-- CreateEnum
CREATE TYPE "auth"."OtpPurpose" AS ENUM ('REGISTRATION', 'FORGOT_PASSWORD', 'CHANGE_MOBILE', 'VERIFY_EMAIL', 'CHANGE_EMAIL');

-- CreateEnum
CREATE TYPE "auth"."OtpChannel" AS ENUM ('SMS', 'EMAIL');

-- CreateEnum
CREATE TYPE "auth"."OtpDeliveryStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DELIVERED', 'FAILED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "auth"."LoginMethod" AS ENUM ('PAN', 'MOBILE', 'ADMIN_EMAIL');

-- CreateEnum
CREATE TYPE "auth"."MfaMethod" AS ENUM ('TOTP');

-- CreateEnum
CREATE TYPE "privacy"."ConsentRecordType" AS ENUM ('CONSENT', 'NOTICE_ACKNOWLEDGMENT', 'TERMS_ACCEPTANCE');

-- CreateEnum
CREATE TYPE "privacy"."PrivacyRequestType" AS ENUM ('ACCESS', 'CORRECTION', 'WITHDRAW_CONSENT', 'DELETION');

-- CreateEnum
CREATE TYPE "rbac"."RoleCode" AS ENUM ('SUPER_ADMIN', 'VB_ADMIN', 'CLIENT');

-- CreateEnum
CREATE TYPE "auth"."VerificationPurpose" AS ENUM ('REGISTRATION', 'FORGOT_PASSWORD', 'CHANGE_MOBILE', 'VERIFY_EMAIL', 'CHANGE_EMAIL');

-- CreateEnum
CREATE TYPE "platform"."ReportFormat" AS ENUM ('CSV', 'XLSX', 'PDF');

-- CreateEnum
CREATE TYPE "platform"."ReportJobState" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED');

-- CreateTable
CREATE TABLE "platform"."applications" (
    "id" UUID NOT NULL,
    "application_code" VARCHAR(50) NOT NULL,
    "application_name" VARCHAR(150) NOT NULL,
    "description" TEXT,
    "android_package_name" VARCHAR(200),
    "ios_bundle_id" VARCHAR(200),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."user_application_memberships" (
    "user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "first_access_at" TIMESTAMPTZ,
    "last_access_at" TIMESTAMPTZ,
    "registration_source" VARCHAR(50) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_application_memberships_pkey" PRIMARY KEY ("user_id","application_id")
);

-- CreateTable
CREATE TABLE "platform"."report_jobs" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "report_type" VARCHAR(100) NOT NULL,
    "format" "platform"."ReportFormat" NOT NULL,
    "sanitized_filters" JSONB NOT NULL DEFAULT '{}',
    "job_state" "platform"."ReportJobState" NOT NULL DEFAULT 'QUEUED',
    "storage_key" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ,
    "failure_code" VARCHAR(100),

    CONSTRAINT "report_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity"."users" (
    "id" UUID NOT NULL,
    "user_code" VARCHAR(30) NOT NULL,
    "mobile_encrypted" BYTEA NOT NULL,
    "mobile_lookup_hash" BYTEA NOT NULL,
    "mobile_last_four" CHAR(4) NOT NULL,
    "email_encrypted" BYTEA NOT NULL,
    "email_lookup_hash" BYTEA NOT NULL,
    "mobile_verified_at" TIMESTAMPTZ,
    "email_verified_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_login_at" TIMESTAMPTZ,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity"."user_profiles" (
    "user_id" UUID NOT NULL,
    "full_name" VARCHAR(200) NOT NULL,
    "dob_encrypted" BYTEA,
    "pan_encrypted" BYTEA,
    "pan_lookup_hash" BYTEA,
    "pan_last_four" CHAR(4),
    "profile_image_url" TEXT,
    "preferences" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "rbac"."roles" (
    "id" UUID NOT NULL,
    "role_code" "rbac"."RoleCode" NOT NULL,
    "role_name" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rbac"."permissions" (
    "id" UUID NOT NULL,
    "permission_code" VARCHAR(100) NOT NULL,
    "permission_name" VARCHAR(150) NOT NULL,
    "module_name" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rbac"."user_roles" (
    "user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "assigned_by" UUID,
    "assigned_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","application_id")
);

-- CreateTable
CREATE TABLE "rbac"."role_permissions" (
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "assigned_by" UUID,
    "assigned_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "rbac"."user_permissions" (
    "user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "is_allowed" BOOLEAN NOT NULL,
    "assigned_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_permissions_pkey" PRIMARY KEY ("user_id","application_id","permission_id")
);

-- CreateTable
CREATE TABLE "auth"."user_credentials" (
    "user_id" UUID NOT NULL,
    "password_hash" TEXT NOT NULL,
    "password_changed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_credentials_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "auth"."user_devices" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "installation_id" UUID NOT NULL,
    "platform" "auth"."Platform" NOT NULL,
    "device_model" VARCHAR(100),
    "os_version" VARCHAR(30),
    "app_version" VARCHAR(30),
    "push_token_encrypted" BYTEA,
    "push_token_updated_at" TIMESTAMPTZ,
    "first_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."user_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "refresh_token_hash" BYTEA NOT NULL,
    "token_family_id" UUID NOT NULL,
    "ip_address" INET,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "revocation_reason" VARCHAR(100),

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."otp_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "application_id" UUID NOT NULL,
    "destination_encrypted" BYTEA NOT NULL,
    "destination_lookup_hash" BYTEA NOT NULL,
    "channel" "auth"."OtpChannel" NOT NULL DEFAULT 'SMS',
    "otp_hash" BYTEA NOT NULL,
    "purpose" "auth"."OtpPurpose" NOT NULL,
    "provider" VARCHAR(30) NOT NULL DEFAULT 'FAST2SMS',
    "provider_request_id" VARCHAR(200),
    "delivery_status" "auth"."OtpDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "resend_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "verified_at" TIMESTAMPTZ,
    "consumed_at" TIMESTAMPTZ,
    "invalidated_at" TIMESTAMPTZ,

    CONSTRAINT "otp_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."login_history" (
    "id" BIGSERIAL NOT NULL,
    "user_id" UUID,
    "device_id" UUID,
    "application_id" UUID NOT NULL,
    "login_method" "auth"."LoginMethod" NOT NULL,
    "login_success" BOOLEAN NOT NULL,
    "failure_reason" VARCHAR(100),
    "ip_address" INET,
    "logged_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."mfa_credentials" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "mfa_method" "auth"."MfaMethod" NOT NULL DEFAULT 'TOTP',
    "secret_encrypted" BYTEA NOT NULL,
    "enrolled_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verified_at" TIMESTAMPTZ,
    "last_used_at" TIMESTAMPTZ,
    "last_used_time_step" BIGINT,
    "revoked_at" TIMESTAMPTZ,

    CONSTRAINT "mfa_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."mfa_recovery_codes" (
    "id" UUID NOT NULL,
    "mfa_credential_id" UUID NOT NULL,
    "code_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumed_at" TIMESTAMPTZ,

    CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."verification_proofs" (
    "id" UUID NOT NULL,
    "challenge_id" UUID NOT NULL,
    "user_id" UUID,
    "purpose" "auth"."VerificationPurpose" NOT NULL,
    "destination_hmac" BYTEA NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "consumed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_proofs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."admin_invitations" (
    "id" UUID NOT NULL,
    "admin_user_id" UUID NOT NULL,
    "purpose" VARCHAR(100) NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "consumed_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,

    CONSTRAINT "admin_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics"."user_activity_events" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "session_id" UUID,
    "device_id" UUID,
    "platform" VARCHAR(20),
    "event_name" VARCHAR(100) NOT NULL,
    "screen_name" VARCHAR(100),
    "event_metadata" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_activity_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics"."daily_analytics" (
    "application_id" UUID NOT NULL,
    "analytics_date" DATE NOT NULL,
    "total_registered_users" BIGINT NOT NULL DEFAULT 0,
    "new_registrations" BIGINT NOT NULL DEFAULT 0,
    "daily_unique_users" BIGINT NOT NULL DEFAULT 0,
    "android_unique_users" BIGINT NOT NULL DEFAULT 0,
    "ios_unique_users" BIGINT NOT NULL DEFAULT 0,
    "total_sessions" BIGINT NOT NULL DEFAULT 0,
    "average_session_seconds" DECIMAL(12,2),
    "successful_logins" BIGINT NOT NULL DEFAULT 0,
    "failed_logins" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_analytics_pkey" PRIMARY KEY ("application_id","analytics_date")
);

-- CreateTable
CREATE TABLE "analytics"."daily_feature_analytics" (
    "application_id" UUID NOT NULL,
    "analytics_date" DATE NOT NULL,
    "feature_name" VARCHAR(100) NOT NULL,
    "total_views" BIGINT NOT NULL DEFAULT 0,
    "unique_users" BIGINT NOT NULL DEFAULT 0,
    "total_duration_seconds" BIGINT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_feature_analytics_pkey" PRIMARY KEY ("application_id","analytics_date","feature_name")
);

-- CreateTable
CREATE TABLE "audit"."audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "actor_user_id" UUID,
    "actor_role" VARCHAR(50),
    "target_user_id" UUID,
    "application_id" UUID NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "module_name" VARCHAR(100) NOT NULL,
    "entity_type" VARCHAR(100),
    "entity_id" UUID,
    "event_details" JSONB NOT NULL DEFAULT '{}',
    "request_id" UUID NOT NULL,
    "ip_address" INET,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit"."profile_change_history" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "field_name" VARCHAR(100) NOT NULL,
    "old_value_masked" TEXT,
    "new_value_masked" TEXT,
    "changed_by" UUID,
    "change_reason" TEXT,
    "verification_reference" UUID,
    "changed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profile_change_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privacy"."legal_documents" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "document_type" VARCHAR(50) NOT NULL,
    "version" VARCHAR(20) NOT NULL,
    "document_url" TEXT NOT NULL,
    "content_hash" VARCHAR(128) NOT NULL,
    "effective_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privacy"."user_consents" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "legal_document_id" UUID NOT NULL,
    "purpose_code" VARCHAR(100) NOT NULL,
    "record_type" "privacy"."ConsentRecordType" NOT NULL,
    "accepted_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_at" TIMESTAMPTZ,
    "capture_source" VARCHAR(30) NOT NULL,

    CONSTRAINT "user_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privacy"."privacy_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "application_id" UUID NOT NULL,
    "request_type" "privacy"."PrivacyRequestType" NOT NULL,
    "request_details" TEXT,
    "requested_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "identity_verified_at" TIMESTAMPTZ,
    "processed_by" UUID,
    "completed_at" TIMESTAMPTZ,
    "resolution_notes" TEXT,

    CONSTRAINT "privacy_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support"."support_records" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "created_by" UUID,
    "issue_category" VARCHAR(100) NOT NULL,
    "issue_description" TEXT NOT NULL,
    "resolution_notes" TEXT,
    "handled_by" UUID,
    "is_technical_escalation" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ,

    CONSTRAINT "support_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "applications_application_code_key" ON "platform"."applications"("application_code");

-- CreateIndex
CREATE INDEX "memberships_app_idx" ON "platform"."user_application_memberships"("application_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "users_user_code_key" ON "identity"."users"("user_code");

-- CreateIndex
CREATE UNIQUE INDEX "users_mobile_lookup_hash_key" ON "identity"."users"("mobile_lookup_hash");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_lookup_hash_key" ON "identity"."users"("email_lookup_hash");

-- CreateIndex
CREATE INDEX "users_created_idx" ON "identity"."users"("created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "user_profiles_pan_lookup_hash_key" ON "identity"."user_profiles"("pan_lookup_hash");

-- CreateIndex
CREATE INDEX "profiles_name_idx" ON "identity"."user_profiles"("full_name");

-- CreateIndex
CREATE UNIQUE INDEX "roles_role_code_key" ON "rbac"."roles"("role_code");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_permission_code_key" ON "rbac"."permissions"("permission_code");

-- CreateIndex
CREATE INDEX "roles_app_role_idx" ON "rbac"."user_roles"("application_id", "role_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_devices_user_id_application_id_installation_id_key" ON "auth"."user_devices"("user_id", "application_id", "installation_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_devices_id_user_id_application_id_key" ON "auth"."user_devices"("id", "user_id", "application_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_sessions_refresh_token_hash_key" ON "auth"."user_sessions"("refresh_token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_idx" ON "auth"."user_sessions"("user_id", "application_id", "expires_at");

-- CreateIndex
CREATE INDEX "sessions_family_idx" ON "auth"."user_sessions"("token_family_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_sessions_id_user_id_application_id_device_id_key" ON "auth"."user_sessions"("id", "user_id", "application_id", "device_id");

-- CreateIndex
CREATE INDEX "otp_destination_idx" ON "auth"."otp_requests"("application_id", "destination_lookup_hash", "purpose", "created_at" DESC);

-- CreateIndex
CREATE INDEX "otp_expiry_idx" ON "auth"."otp_requests"("expires_at");

-- CreateIndex
CREATE INDEX "logins_user_idx" ON "auth"."login_history"("user_id", "logged_at" DESC);

-- CreateIndex
CREATE INDEX "logins_app_idx" ON "auth"."login_history"("application_id", "logged_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "mfa_recovery_codes_code_hash_key" ON "auth"."mfa_recovery_codes"("code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "verification_proofs_token_hash_key" ON "auth"."verification_proofs"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "admin_invitations_token_hash_key" ON "auth"."admin_invitations"("token_hash");

-- CreateIndex
CREATE INDEX "activity_app_time_idx" ON "analytics"."user_activity_events"("application_id", "occurred_at", "user_id");

-- CreateIndex
CREATE INDEX "activity_user_time_idx" ON "analytics"."user_activity_events"("user_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "activity_feature_idx" ON "analytics"."user_activity_events"("application_id", "event_name", "occurred_at");

-- CreateIndex
CREATE INDEX "audit_actor_idx" ON "audit"."audit_logs"("actor_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_target_idx" ON "audit"."audit_logs"("target_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_app_idx" ON "audit"."audit_logs"("application_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "changes_user_idx" ON "audit"."profile_change_history"("user_id", "changed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "legal_documents_application_id_document_type_version_key" ON "privacy"."legal_documents"("application_id", "document_type", "version");

-- CreateIndex
CREATE UNIQUE INDEX "legal_documents_id_application_id_key" ON "privacy"."legal_documents"("id", "application_id");

-- CreateIndex
CREATE INDEX "consents_user_idx" ON "privacy"."user_consents"("user_id", "application_id", "accepted_at" DESC);

-- CreateIndex
CREATE INDEX "privacy_user_idx" ON "privacy"."privacy_requests"("user_id", "requested_at" DESC);

-- CreateIndex
CREATE INDEX "support_user_idx" ON "support"."support_records"("application_id", "user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "platform"."user_application_memberships" ADD CONSTRAINT "user_application_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform"."user_application_memberships" ADD CONSTRAINT "user_application_memberships_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform"."report_jobs" ADD CONSTRAINT "report_jobs_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform"."report_jobs" ADD CONSTRAINT "report_jobs_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "identity"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity"."user_profiles" ADD CONSTRAINT "user_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."user_roles" ADD CONSTRAINT "user_roles_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "rbac"."roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."user_roles" ADD CONSTRAINT "user_roles_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "rbac"."roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "rbac"."permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."role_permissions" ADD CONSTRAINT "role_permissions_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."user_permissions" ADD CONSTRAINT "user_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "rbac"."permissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."user_permissions" ADD CONSTRAINT "user_permissions_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rbac"."user_permissions" ADD CONSTRAINT "user_permissions_user_id_application_id_fkey" FOREIGN KEY ("user_id", "application_id") REFERENCES "rbac"."user_roles"("user_id", "application_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."user_credentials" ADD CONSTRAINT "user_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."user_devices" ADD CONSTRAINT "user_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."user_devices" ADD CONSTRAINT "user_devices_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."user_sessions" ADD CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."user_sessions" ADD CONSTRAINT "user_sessions_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."user_sessions" ADD CONSTRAINT "user_sessions_device_id_user_id_application_id_fkey" FOREIGN KEY ("device_id", "user_id", "application_id") REFERENCES "auth"."user_devices"("id", "user_id", "application_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."otp_requests" ADD CONSTRAINT "otp_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."otp_requests" ADD CONSTRAINT "otp_requests_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."login_history" ADD CONSTRAINT "login_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."login_history" ADD CONSTRAINT "login_history_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "auth"."user_devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."login_history" ADD CONSTRAINT "login_history_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."mfa_credentials" ADD CONSTRAINT "mfa_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_mfa_credential_id_fkey" FOREIGN KEY ("mfa_credential_id") REFERENCES "auth"."mfa_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."verification_proofs" ADD CONSTRAINT "verification_proofs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."admin_invitations" ADD CONSTRAINT "admin_invitations_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "identity"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth"."admin_invitations" ADD CONSTRAINT "admin_invitations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "identity"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics"."user_activity_events" ADD CONSTRAINT "user_activity_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics"."user_activity_events" ADD CONSTRAINT "user_activity_events_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics"."daily_analytics" ADD CONSTRAINT "daily_analytics_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics"."daily_feature_analytics" ADD CONSTRAINT "daily_feature_analytics_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit"."audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit"."audit_logs" ADD CONSTRAINT "audit_logs_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit"."audit_logs" ADD CONSTRAINT "audit_logs_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit"."profile_change_history" ADD CONSTRAINT "profile_change_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit"."profile_change_history" ADD CONSTRAINT "profile_change_history_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy"."legal_documents" ADD CONSTRAINT "legal_documents_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy"."user_consents" ADD CONSTRAINT "user_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy"."user_consents" ADD CONSTRAINT "user_consents_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy"."user_consents" ADD CONSTRAINT "user_consents_legal_document_id_application_id_fkey" FOREIGN KEY ("legal_document_id", "application_id") REFERENCES "privacy"."legal_documents"("id", "application_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy"."privacy_requests" ADD CONSTRAINT "privacy_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy"."privacy_requests" ADD CONSTRAINT "privacy_requests_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy"."privacy_requests" ADD CONSTRAINT "privacy_requests_processed_by_fkey" FOREIGN KEY ("processed_by") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support"."support_records" ADD CONSTRAINT "support_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support"."support_records" ADD CONSTRAINT "support_records_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "platform"."applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support"."support_records" ADD CONSTRAINT "support_records_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support"."support_records" ADD CONSTRAINT "support_records_handled_by_fkey" FOREIGN KEY ("handled_by") REFERENCES "identity"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
