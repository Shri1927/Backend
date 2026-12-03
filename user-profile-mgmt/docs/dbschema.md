# SIFGuru — Database Schema Specification

**Version:** 1.0 | **Date:** 25 November 2026 | **Database:** PostgreSQL | **Backend:** FastAPI | **OTP:** Fast2SMS (SMS delivery; backend-managed verification)

## 1. Scope and conventions

One centralized identity database serves SIFGuru Android/iOS clients and the web administration portal. Initial provisioning: one AIKYAM technical Super Admin and four individual VB Admin accounts. Mobile self-registration assigns CLIENT automatically; no approval or manual activation. No subscriptions, payments, account status fields or client-facing website. Financial research data stays in a separate database. Future applications may reuse identities but must not inherit unrelated administrative access.

This is a proposed implementation schema, not a migration of an inspected production database. Use PostgreSQL UUIDs, UTC `timestamptz`, Alembic migrations and parameterized queries. The SQL below is ordered for a fresh database; run migrations with a privileged migration account, not the runtime account. `NOT NULL` is explicit; nullable fields are intentional. `bytea` encrypted values contain authenticated ciphertext, nonce and key version in a documented envelope. Lookup hashes are HMAC-SHA-256 over canonical values using separate secret keys. Keys are stored outside PostgreSQL. Use application-side UUID generation or PostgreSQL `gen_random_uuid()` (PostgreSQL 13+). The `updated_at` columns must be maintained by the service or migration-installed triggers.

## 2. Entity relationships

```mermaid
erDiagram
    USERS ||--|| USER_PROFILES : has
    USERS ||--o| USER_CREDENTIALS : authenticates
    USERS ||--o{ USER_ROLES : assigned
    ROLES ||--o{ USER_ROLES : defines
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : defines
    USERS ||--o{ USER_PERMISSIONS : overrides
    APPLICATIONS ||--o{ USER_ROLES : scopes
    USERS ||--o{ USER_APPLICATION_MEMBERSHIPS : joins
    APPLICATIONS ||--o{ USER_APPLICATION_MEMBERSHIPS : contains
    USERS ||--o{ USER_DEVICES : uses
    USERS ||--o{ USER_SESSIONS : opens
    USER_DEVICES ||--o{ USER_SESSIONS : hosts
    USERS ||--o{ OTP_REQUESTS : verifies
    USERS ||--o{ LOGIN_HISTORY : generates
    USERS ||--o{ MFA_CREDENTIALS : enrolls
    USERS ||--o{ USER_ACTIVITY_EVENTS : generates
    APPLICATIONS ||--o{ DAILY_ANALYTICS : aggregates
    APPLICATIONS ||--o{ DAILY_FEATURE_ANALYTICS : aggregates
    USERS ||--o{ USER_CONSENTS : records
    LEGAL_DOCUMENTS ||--o{ USER_CONSENTS : references
    USERS ||--o{ PROFILE_CHANGE_HISTORY : changes
    USERS ||--o{ PRIVACY_REQUESTS : requests
    USERS ||--o{ SUPPORT_RECORDS : receives
    APPLICATIONS ||--o{ AUDIT_LOGS : scopes
```

## 3. Registration field mapping

| Input | Storage | Rule |
|---|---|---|
| Full name as per PAN | identity.user_profiles.full_name | Required, trim whitespace |
| DOB | identity.user_profiles.dob_encrypted | Required for CLIENT; valid past or current date, age policy to be confirmed |
| PAN | identity.user_profiles.pan_encrypted, pan_lookup_hash, pan_last_four | Uppercase, 10-character format, unique HMAC; format is not ownership verification |
| Mobile | identity.users.mobile_encrypted, mobile_lookup_hash, mobile_last_four | Normalize to E.164 (+91), unique, OTP verified |
| Email | identity.users.email_encrypted, email_lookup_hash | Required, canonicalized, unique; verification supported |
| Password | auth.user_credentials.password_hash | Argon2id encoded hash; never plaintext |
| Confirm password | Not stored | Match at request validation |

Both PAN and mobile identify the same immutable UUID. Administrator login uses email/password plus MFA. The need for PAN/DOB collection must be established before release; no external PAN verification is assumed. Admin profiles do not require PAN or DOB.

## 4. SQL schema — platform and identity

```sql
CREATE SCHEMA IF NOT EXISTS platform;
CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS rbac;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE SCHEMA IF NOT EXISTS audit;
CREATE SCHEMA IF NOT EXISTS privacy;
CREATE SCHEMA IF NOT EXISTS support;

CREATE TABLE platform.applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_code varchar(50) NOT NULL UNIQUE,
  application_name varchar(150) NOT NULL,
  description text,
  android_package_name varchar(200),
  ios_bundle_id varchar(200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE identity.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_code varchar(30) NOT NULL UNIQUE,
  mobile_encrypted bytea NOT NULL,
  mobile_lookup_hash bytea NOT NULL UNIQUE CHECK (octet_length(mobile_lookup_hash)=32),
  mobile_last_four char(4) NOT NULL,
  email_encrypted bytea NOT NULL,
  email_lookup_hash bytea NOT NULL UNIQUE CHECK (octet_length(email_lookup_hash)=32),
  mobile_verified_at timestamptz,
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE TABLE identity.user_profiles (
  user_id uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
  full_name varchar(200) NOT NULL CHECK (length(btrim(full_name))>0),
  dob_encrypted bytea,
  pan_encrypted bytea,
  pan_lookup_hash bytea UNIQUE CHECK (octet_length(pan_lookup_hash)=32),
  pan_last_four char(4),
  profile_image_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((pan_encrypted IS NULL AND pan_lookup_hash IS NULL AND pan_last_four IS NULL)
      OR (pan_encrypted IS NOT NULL AND pan_lookup_hash IS NOT NULL AND pan_last_four IS NOT NULL))
);
CREATE TABLE platform.user_application_memberships (
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  first_access_at timestamptz,
  last_access_at timestamptz,
  registration_source varchar(50) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, application_id)
);
```

Membership is an application association, not a subscription or approval record. Client mandatory DOB/PAN, verified mobile, consent/notice records and role assignment are enforced in the registration transaction. Use a deferred constraint trigger if multiple write paths need database-level cross-table enforcement. Names remain searchable under restricted access; consider encrypting them if business search requirements permit. Do not use PAN as a primary key. Display only masked identifiers by default. Profile image is optional and not a signup field.

## 5. Role-based access control

```sql
CREATE TABLE rbac.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_code varchar(50) NOT NULL UNIQUE CHECK (role_code IN ('SUPER_ADMIN','VB_ADMIN','CLIENT')),
  role_name varchar(100) NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE rbac.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  permission_code varchar(100) NOT NULL UNIQUE,
  permission_name varchar(150) NOT NULL,
  module_name varchar(100) NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE rbac.user_roles (
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  role_id uuid NOT NULL REFERENCES rbac.roles(id),
  assigned_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, application_id)
);
CREATE TABLE rbac.role_permissions (
  role_id uuid NOT NULL REFERENCES rbac.roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES rbac.permissions(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_id)
);
CREATE TABLE rbac.user_permissions (
  user_id uuid NOT NULL,
  application_id uuid NOT NULL,
  permission_id uuid NOT NULL REFERENCES rbac.permissions(id),
  is_allowed boolean NOT NULL,
  assigned_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, application_id, permission_id),
  FOREIGN KEY (user_id, application_id) REFERENCES rbac.user_roles(user_id, application_id) ON DELETE CASCADE
);
```

One role per application per identity for this release. Seed SIFGuru and the three role codes; provision one technical admin and four VB admins via secure invitations, never seeded passwords. Application scope is mandatory even for technical administration; global platform operations require separate narrowly scoped service authority. Future multi-organization support needs an explicit organization scope before onboarding unrelated businesses. Individual overrides may narrow or grant only permissions allowed by a role ceiling enforced by the backend; explicit deny wins. No privilege escalation through client requests.

| Permission code | Super Admin | VB Admin | Client |
|---|---|---|---|
| users.view | Restricted technical | Yes | No |
| users.search_pan | Restricted | Authorized | No |
| users.view_personal_details | Masked technical | Field-limited | Own only |
| users.edit | Verified correction | Authorized fields | Own permitted fields |
| users.export | Denied by default | Explicit grant | Own privacy export |
| analytics.view | Technical aggregates | Business aggregates | No |
| reports.download | Technical only | Authorized | No |
| admins.manage | Yes | No | No |
| permissions.manage | Yes | No | No |
| support.manage | Technical | Business support | Own requests |
| audit.view | Authorized technical | Own business actions if granted | No |
| system.monitor | Yes | No | No |

## 6. Authentication, Fast2SMS and security

```sql
CREATE TABLE auth.user_credentials (
  user_id uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
  password_hash text NOT NULL,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  failed_login_attempts integer NOT NULL DEFAULT 0 CHECK (failed_login_attempts>=0),
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE auth.user_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  installation_id uuid NOT NULL,
  platform varchar(20) NOT NULL CHECK (platform IN ('ANDROID','IOS','WEB_ADMIN')),
  device_model varchar(100), os_version varchar(30), app_version varchar(30),
  push_token_encrypted bytea, push_token_updated_at timestamptz,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, application_id, installation_id),
  UNIQUE (id, user_id, application_id)
);
CREATE TABLE auth.user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  device_id uuid NOT NULL,
  refresh_token_hash bytea NOT NULL UNIQUE,
  token_family_id uuid NOT NULL,
  ip_address inet,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revocation_reason varchar(100),
  CHECK (expires_at>created_at),
  FOREIGN KEY (device_id,user_id,application_id) REFERENCES auth.user_devices(id,user_id,application_id) ON DELETE CASCADE,
  UNIQUE (id,user_id,application_id,device_id)
);
CREATE TABLE auth.otp_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES identity.users(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  destination_encrypted bytea NOT NULL,
  destination_lookup_hash bytea NOT NULL,
  channel varchar(10) NOT NULL DEFAULT 'SMS' CHECK (channel IN ('SMS','EMAIL')),
  otp_hash bytea NOT NULL,
  purpose varchar(50) NOT NULL CHECK (purpose IN ('REGISTRATION','FORGOT_PASSWORD','CHANGE_MOBILE','VERIFY_EMAIL','CHANGE_EMAIL')),
  provider varchar(30) NOT NULL DEFAULT 'FAST2SMS',
  provider_request_id varchar(200),
  delivery_status varchar(30) NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING','ACCEPTED','DELIVERED','FAILED','UNKNOWN')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count>=0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts>0),
  resend_count integer NOT NULL DEFAULT 0 CHECK (resend_count>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  verified_at timestamptz,
  consumed_at timestamptz,
  invalidated_at timestamptz,
  CHECK (expires_at>created_at),
  CHECK (consumed_at IS NULL OR verified_at IS NOT NULL),
  CHECK (attempt_count<=max_attempts)
);
CREATE TABLE auth.login_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  device_id uuid REFERENCES auth.user_devices(id) ON DELETE SET NULL,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  login_method varchar(30) NOT NULL CHECK (login_method IN ('PAN','MOBILE','ADMIN_EMAIL')),
  login_success boolean NOT NULL,
  failure_reason varchar(100),
  ip_address inet,
  logged_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE auth.mfa_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  mfa_method varchar(30) NOT NULL DEFAULT 'TOTP' CHECK (mfa_method='TOTP'),
  secret_encrypted bytea NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  last_used_at timestamptz,
  last_used_time_step bigint,
  revoked_at timestamptz
);
CREATE TABLE auth.mfa_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mfa_credential_id uuid NOT NULL REFERENCES auth.mfa_credentials(id) ON DELETE CASCADE,
  code_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);
```

### Fast2SMS integration rules

- FastAPI generates a cryptographically random six-digit code and stores only a keyed HMAC bound to challenge ID, purpose and destination. Fast2SMS is the SMS delivery adapter; no Firebase Authentication fields or dependency.
- Proposed settings: 5-minute expiry, 60-second resend cooldown, five attempts per challenge, five sends per number per hour; additionally rate-limit by IP, installation, purpose and global spend. Resends invalidate older challenges atomically; limits survive challenge creation.
- Use Redis for distributed rate limiting and cooldown; PostgreSQL is the authoritative challenge store. Never log OTPs, SMS body, API key or raw destination. API key stays in backend secret storage. Confirm the actual approved route, sender/template, DLT obligations and API response semantics before production.
- Provider acceptance is not proof of delivery. Only mark DELIVERED from authenticated provider evidence, if supported. OTP verification is independent of delivery receipt.
- OTP verification must be atomically consumed with the authorized operation, or exchanged for a short-lived single-use proof bound to user/application/purpose/destination and the initiating flow. Implement a separate proof table if using two-step exchange. Never accept a mere verified flag from Flutter.
- Registration: validate inputs; send OTP; verify; atomically create identity, profile, credentials, CLIENT role and membership, record policy acceptance; issue session only after commit. Do not persist plaintext password in pending-registration records. Duplicate checks are enforced by unique constraints, not only prechecks.
- Recovery: resolve PAN/mobile to account, send OTP to existing verified mobile, verify and reset password, revoke session family(s). Generic responses prevent enumeration. Lost-number recovery needs a separately verified support process, not PAN/DOB alone.
- Mobile change: require recent reauthentication and proof of new number plus existing account ownership; update encrypted number and HMAC in one transaction; revoke other sessions as appropriate. Email changes use an email provider, not Fast2SMS SMS.
- Refresh tokens are random, hashed at rest, rotated on use; retain revoked token hashes until replay detection window expires. Lock token row during rotation; revoke family on replay. Access tokens are short-lived and audience-scoped. Role changes must invalidate stale authorization. Admin TOTP prevents replay of time step; recovery codes are single-use.
- `locked_until`, `delivery_status` and `revoked_at` are security/transport lifecycle fields, never business-facing account statuses.

## 7. Analytics

```sql
CREATE TABLE analytics.user_activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  session_id uuid,
  device_id uuid,
  platform varchar(20) CHECK (platform IN ('ANDROID','IOS')),
  event_name varchar(100) NOT NULL,
  screen_name varchar(100),
  event_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE analytics.daily_analytics (
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  analytics_date date NOT NULL,
  total_registered_users bigint NOT NULL DEFAULT 0,
  new_registrations bigint NOT NULL DEFAULT 0,
  daily_unique_users bigint NOT NULL DEFAULT 0,
  android_unique_users bigint NOT NULL DEFAULT 0,
  ios_unique_users bigint NOT NULL DEFAULT 0,
  total_sessions bigint NOT NULL DEFAULT 0,
  average_session_seconds numeric(12,2),
  successful_logins bigint NOT NULL DEFAULT 0,
  failed_logins bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(application_id,analytics_date)
);
CREATE TABLE analytics.daily_feature_analytics (
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  analytics_date date NOT NULL,
  feature_name varchar(100) NOT NULL,
  total_views bigint NOT NULL DEFAULT 0,
  unique_users bigint NOT NULL DEFAULT 0,
  total_duration_seconds bigint,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(application_id,analytics_date,feature_name)
);
```

Events: registration_completed, login_completed, app_opened, app_backgrounded, market_overview_viewed, sif_explorer_viewed, fund_details_viewed, nav_analytics_viewed, fund_comparison_used, report_downloaded, profile_updated. Server determines identity/application from verified token; allowlist metadata; use event UUID for deduplication and validate client timestamps. Session/device identifiers are historical correlations (not hard FKs to expiring security records); validate association at ingestion. Use Asia/Kolkata reporting boundaries with UTC timestamps. Distinct users for day/month, never sum daily distinct counts. Android/iOS audiences may overlap. Measure foreground engagement, not token lifetime, for session duration. Aggregation jobs must be idempotent and support late events. Do not store specific financial interests, PAN, passwords or search queries in telemetry. Default business reporting is aggregated.

## 8. Audit, privacy and support

```sql
CREATE TABLE audit.audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  actor_role varchar(50),
  target_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  action varchar(100) NOT NULL,
  module_name varchar(100) NOT NULL,
  entity_type varchar(100), entity_id uuid,
  event_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id uuid NOT NULL,
  ip_address inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit.profile_change_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  field_name varchar(100) NOT NULL,
  old_value_masked text, new_value_masked text,
  changed_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  change_reason text,
  verification_reference uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE privacy.legal_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  document_type varchar(50) NOT NULL,
  version varchar(20) NOT NULL,
  document_url text NOT NULL,
  content_hash varchar(128) NOT NULL,
  effective_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(application_id,document_type,version),
  UNIQUE(id,application_id)
);
CREATE TABLE privacy.user_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  legal_document_id uuid NOT NULL,
  purpose_code varchar(100) NOT NULL,
  record_type varchar(30) NOT NULL CHECK(record_type IN ('CONSENT','NOTICE_ACKNOWLEDGMENT','TERMS_ACCEPTANCE')),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  capture_source varchar(30) NOT NULL,
  FOREIGN KEY(legal_document_id,application_id) REFERENCES privacy.legal_documents(id,application_id)
);
CREATE TABLE privacy.privacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  request_type varchar(50) NOT NULL CHECK(request_type IN ('ACCESS','CORRECTION','WITHDRAW_CONSENT','DELETION')),
  request_details text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  identity_verified_at timestamptz,
  processed_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  completed_at timestamptz,
  resolution_notes text
);
CREATE TABLE support.support_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES platform.applications(id),
  created_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  issue_category varchar(100) NOT NULL,
  issue_description text NOT NULL,
  resolution_notes text,
  handled_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
```

Audit events: registration, password/contact changes, admin provisioning, permission changes, sensitive access, exports, technical actions and deletion. Record only necessary sanitized metadata. Never include full PAN/DOB, raw OTP, passwords, tokens or secret keys in audit/support data. Restrict audit writer privileges; separate security log export for tamper resistance. Privacy records distinguish consent from notice acknowledgement and terms acceptance. Deletion of SIFGuru membership must not delete shared identity if other lawful application memberships remain; remove application-scoped personal data, roles, sessions and events and handle legal retention separately. Full account deletion requires checking all memberships, scrubbing retained free-text and correlation identifiers, and removing or anonymizing personal data with documented retention exceptions. FK SET NULL alone is not anonymization. Backup expiry and restore procedures must honor deletion requests.

## 9. Indexes

```sql
CREATE INDEX users_created_idx ON identity.users(created_at DESC);
CREATE INDEX profiles_name_idx ON identity.user_profiles(lower(full_name));
CREATE INDEX memberships_app_idx ON platform.user_application_memberships(application_id,created_at DESC);
CREATE INDEX roles_app_role_idx ON rbac.user_roles(application_id,role_id,user_id);
CREATE INDEX sessions_user_idx ON auth.user_sessions(user_id,application_id,expires_at) WHERE revoked_at IS NULL;
CREATE INDEX sessions_family_idx ON auth.user_sessions(token_family_id);
CREATE INDEX otp_destination_idx ON auth.otp_requests(application_id,destination_lookup_hash,purpose,created_at DESC);
CREATE INDEX otp_expiry_idx ON auth.otp_requests(expires_at);
CREATE INDEX logins_user_idx ON auth.login_history(user_id,logged_at DESC);
CREATE INDEX logins_app_idx ON auth.login_history(application_id,logged_at DESC);
CREATE INDEX activity_app_time_idx ON analytics.user_activity_events(application_id,occurred_at,user_id);
CREATE INDEX activity_user_time_idx ON analytics.user_activity_events(user_id,occurred_at DESC);
CREATE INDEX activity_feature_idx ON analytics.user_activity_events(application_id,event_name,occurred_at);
CREATE INDEX audit_actor_idx ON audit.audit_logs(actor_user_id,created_at DESC);
CREATE INDEX audit_target_idx ON audit.audit_logs(target_user_id,created_at DESC);
CREATE INDEX audit_app_idx ON audit.audit_logs(application_id,created_at DESC);
CREATE INDEX changes_user_idx ON audit.profile_change_history(user_id,changed_at DESC);
CREATE INDEX consents_user_idx ON privacy.user_consents(user_id,application_id,accepted_at DESC);
CREATE INDEX privacy_user_idx ON privacy.privacy_requests(user_id,requested_at DESC);
CREATE INDEX support_user_idx ON support.support_records(application_id,user_id,created_at DESC);
```

Unique constraints already index lookup hashes and codes. Name index supports normalized equality; add pg_trgm GIN only if substring search requires it. Add indexes on additional referencing FK columns where measured deletion/join workload warrants. Partition high-volume audit/activity logs only after observing actual load. Use server pagination and exact keyed lookup for PAN/mobile/email. Never permit plaintext PAN search logs.

## 10. Table inventory and implementation order

| Phase | Schema | Tables |
|---|---|---|
| 1 | platform | applications, user_application_memberships |
| 1 | identity | users, user_profiles |
| 1 | rbac | roles, permissions, user_roles, role_permissions, user_permissions |
| 1 | auth | user_credentials, user_devices, user_sessions, otp_requests, login_history, mfa_credentials, mfa_recovery_codes |
| 1 | privacy | legal_documents, user_consents, privacy_requests |
| 1 | audit | audit_logs, profile_change_history |
| 2 | analytics | user_activity_events, daily_analytics, daily_feature_analytics |
| 2 | support | support_records |

**25 proposed tables**, including one additional MFA recovery-code table compared with the earlier 24-table blueprint. Analytics aggregates can initially be queries/views instead of physical tables. Optional profile images, push tokens and support records may be deferred. System health metrics are obtained from monitoring rather than stored as business profile fields.

## 11. Security and operational requirements

- Separate migration, runtime, analytics and audit-writer privileges. No public database exposure; TLS, encrypted storage/backups and tested restoration. Enforce role and app scope in every query; consider PostgreSQL RLS as defense in depth, with tested pool context isolation.
- Encrypt PAN, DOB, contacts and MFA secrets with authenticated encryption and separate versioned keys; design HMAC key rotation with dual lookup and uniqueness preservation. Mask identifiers in admin UI and standard exports. Full sensitive-field access requires narrowly authorized purpose and audit.
- Password hash uses Argon2id with benchmarked parameters; admin MFA mandatory. Never store confirm password. Apply distributed rate limits, generic credential errors and session revocation.
- Proposed retention starting points (not statutory requirements): OTP challenge data 24 hours after expiry; raw telemetry 90 days; login history 90 days; audit 365 days; backups 30 days. VB/AIKYAM must approve retention and legal exceptions before release. Aggregates may be retained longer if genuinely non-identifying. Ensure purge jobs and restoration deletion replay are tested.
- Use idempotent registration and event ingestion; transactions for identity, role, membership, legal acceptance and profile changes. Store no secrets in migration seeds. Use environment-specific provider credentials and mock OTP only in non-production.

## 12. Acceptance tests

| ID | Expected outcome |
|---|---|
| DB-01 | Concurrent duplicate PAN/mobile/email registrations create at most one identity per identifier. |
| DB-02 | A valid signup produces one UUID, profile, password hash, CLIENT role and membership after verified OTP. |
| DB-03 | PAN and mobile login resolve to same UUID; invalid credentials return generic errors. |
| DB-04 | Confirm password, plaintext credentials and raw OTP never persist. |
| DB-05 | Expired, consumed, invalidated or wrong-purpose OTP fails; parallel verification cannot consume twice. |
| DB-06 | Resend invalidates prior OTP; attempts and rate limits cannot be reset by new requests. |
| DB-07 | Fast2SMS API acceptance is not interpreted as verified phone ownership. |
| DB-08 | Password reset revokes prior sessions; refresh replay revokes token family. |
| DB-09 | Mobile change requires ownership and new-number verification; uniqueness is enforced. |
| DB-10 | Self-registration cannot assign admin privileges. |
| DB-11 | Four VB admin accounts are independently auditable and protected by MFA. |
| DB-12 | VB admin cannot query unrelated application users or unauthorized fields. |
| DB-13 | Admin exports exclude full PAN/DOB by default and create audit events. |
| DB-14 | Consent records bind to correct application/document version. |
| DB-15 | Monthly unique user count is distinct, not sum of daily counts. |
| DB-16 | Account deletion removes personal data or applies documented retention exceptions without breaking other app memberships. |
| DB-17 | Migration from empty database and backup restoration succeed in staging. |
| DB-18 | No business-facing status, approval, subscription or billing fields exist. |

## 13. Open decisions and limitations

- Confirm whether mobile numbers and emails are truly unique per person (shared family contact numbers are incompatible with the proposed uniqueness rules).
- Confirm adult-only policy, business necessity of PAN/DOB, whether real PAN ownership verification is required, and email verification timing.
- Confirm Fast2SMS account, approved OTP route, DLT/template requirements, delivery response behavior and production credentials. No live SMS or provider integration test has been performed.
- Confirm field-level VB admin access, identity correction, lost-mobile recovery and retention policies.
- This document assumes self-managed FastAPI authentication with Fast2SMS delivery, not Firebase Authentication or managed Smart OTP. SQL is a development blueprint; validate via real PostgreSQL migrations, integration tests, threat modeling and existing-code review before production. If a separate proof exchange or invitation persistence is used, add its dedicated table and expiry/replay controls.


---

## Update: SMTP Email OTP Schema Notes
`auth.otp_requests` uses `channel = 'EMAIL'`, `provider = 'SMTP'`, nullable `otp_hash` (cleared on verification/expiry/invalidation), `sent_at`, and `failure_reason`. `OtpPurpose` and `VerificationPurpose` include `CHANGE_EMAIL_CURRENT` and `CHANGE_EMAIL_NEW`.
