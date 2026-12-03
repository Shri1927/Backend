# SIFGuru — REST API Specification

Version 1.0 | 25 November 2026 | Development contract (proposed, not implemented)

## 1. Scope and architecture

One technical Super Admin (AIKYAM), four named VB Admin accounts, Android/iOS clients only. One React + TypeScript admin portal, existing Flutter client, Node.js JavaScript ES modules + Express REST API, PostgreSQL/Prisma, Redis, Fast2SMS SMS delivery, JWT, Argon2id, TOTP, Docker Compose and Nginx on Hostinger VPS. This document supersedes older FastAPI/Python references in the PRD and database specification. No subscription, billing, account status, client approval, manual activation, trading or client web endpoints.

Base: `https://api.<domain>/api/v1`; paths below are relative. Admin SPA should use same-origin `/api/v1` proxy where practical. JSON UTF-8 except binary reports. UTC ISO 8601 timestamps; DOB as YYYY-MM-DD; dashboard dates default Asia/Kolkata. UUID identifiers. Backend derives user, role, application and organization scope from verified credentials, never from arbitrary client input.

## 2. Contract conventions

- Success: `{"success":true,"data":{},"requestId":"uuid"}`. Lists: data array plus `pagination:{page,limit,totalRecords,totalPages}`. Default page=1, limit=25, max=100. Stable sorting with UUID tie-breaker.
- Error: `{"success":false,"error":{"code":"VALIDATION_ERROR","message":"Invalid input","details":[]},"requestId":"uuid"}`. No secrets, raw PII or stack traces. HTTP 400 malformed, 401 unauthenticated, 403 forbidden, 404 missing or out-of-scope, 409 conflict, 422 validation, 429 throttled with Retry-After, 500 unexpected, 503 dependency unavailable. 201 creation; 202 queued/accepted; 200 reads/updates; 204 empty success only where specified.
- Table notation: `!` required; `?` optional; `id` UUID; `ts` timestamp; `str` string; `int` integer; `bool` boolean. All inputs are JSON body unless marked query/path. `none` means no body. Fields listed are allowlists; reject unknown fields, validate type/length/range, and avoid mass assignment. Outputs are data payloads, not full envelopes. All path IDs required. Pagination on all list endpoints unless explicitly stated.
- Access labels: P public with throttling; C authenticated client, own records only; V VB administrator, SIFGuru scope and named permission; S technical Super Admin with named permission; A both administrator roles with MFA-complete session; CH short-lived purpose-bound authentication challenge; I infrastructure only. A role alone does not imply sensitive access. S sees masked personal information by default. Never permit V to grant roles or S to silently impersonate clients.
- Admin session uses Secure HttpOnly SameSite cookies, CSRF token and Origin checks on mutations, narrow CORS if cross-origin; mobile uses Authorization Bearer access token and securely stored refresh token. Never accept mobile tokens on admin endpoints. Refresh is session-bound and rotates atomically; reuse revokes the token family. JWT verifies algorithm allowlist, issuer, audience, expiration, session ID and live authorization. 15-minute access token, proposed 30-day mobile and 8-hour admin absolute session. Revoke on password reset and sensitive security changes. Passwords min 12 proposed, max 128 characters (allow passphrases, avoid arbitrary composition), Argon2id calibrated under load; no plaintext credentials in logs or temporary data.
- POST/PATCH/PUT/DELETE sensitive operations require appropriate recent authentication, audit, and transaction boundaries. Registration completion, event ingestion, report generation and privacy submissions accept Idempotency-Key; bind to actor/purpose and request fingerprint, return prior result on identical retry (never replay raw tokens), reject changed payload with 409. Use request IDs throughout.
- OTP: own backend cryptographically generates 6-digit code, sends via approved Fast2SMS SMS route. Store keyed HMAC bound to challenge ID, destination and purpose; never plaintext. Proposed TTL 5 minutes, resend cooldown 60s, max 5 attempts per challenge and 5 sends/hour/destination plus IP/device/global limits. Resend invalidates prior code; attempt accounting atomic across requests; successful verification issues short-lived single-use opaque proof, bound to normalized destination, purpose and user where known. Proof consumed atomically with target action; never trust frontend verified flags. Recovery returns uniform 202 even for nonexistent accounts. Provider acceptance is not proof of delivery; no SMS secrets or codes in logs. Test provider route and DLT eligibility before launch.
- PAN normalized uppercase, pattern `[A-Z]{5}[0-9]{4}[A-Z]`; format/uniqueness only, not ownership verification. Mobile normalized E.164 (+91); email normalized consistently; name trim/collapse whitespace; DOB valid past date. Validate necessity of PAN/DOB and age policy before launch. Encrypt PAN/DOB/mobile/email with AES-256-GCM and versioned keys outside database; HMAC-SHA256 separate keys for exact lookups. Mask PAN (e.g. XXXXX1234F); admin mobile/email masked unless explicit field permission. Password/OTP/PAN/DOB never in analytics or logs.

## 3. Mobile APIs (30 original endpoints)

| # | Method and path | Access | Request | Success data / HTTP | Behavior and database mapping |
|---|---|---|---|---|---|
| 1 | POST `/auth/register/request-otp` | P | mobileNumber!, optional registration details (no passwords) | challengeId, expiresIn, resendAfter / 202 | Normalize mobile, apply abuse controls, send OTP; auth.otp_requests; uniform response for existing users. |
| 2 | POST `/auth/register/verify-otp` | CH | challengeId!, otp! | verificationToken, expiresIn / 200 | Verify registration purpose, consume code, issue proof; auth.otp_requests. |
| 3 | POST `/auth/register/resend-otp` | CH | challengeId! | challengeId, expiresIn, resendAfter / 202 | Enforce cooldown and cumulative limits; replace old code. |
| 4 | POST `/auth/register/complete` | CH | fullName!, dateOfBirth!, panNumber!, mobileNumber!, emailAddress!, password!, confirmPassword!, verificationToken!, legalAcknowledgments!, device? | user, accessToken, refreshToken, expiresIn / 201 | Check proof/mobile match, unique identifiers, password match and legal versions; transactional identity.users, user_profiles, auth.user_credentials, rbac.user_roles, platform.user_application_memberships, privacy.user_consents, sessions. Assign CLIENT only. No approval. |
| 5 | POST `/auth/login` | P | identifier!, password!, device? | user, accessToken, refreshToken, expiresIn / 200 | PAN or mobile HMAC lookup; verify CLIENT scope and Argon2id; auth.login_history, sessions, devices; generic 401. |
| 6 | POST `/auth/refresh` | CH | refreshToken! | accessToken, refreshToken, expiresIn / 200 | Atomic rotation and reuse detection; auth.user_sessions. |
| 7 | POST `/auth/logout` | C | none | empty / 204 | Revoke current session, audit. |
| 8 | POST `/auth/password/forgot` | P | identifier! | challengeId, resendAfter / 202 | Uniform response; send only to registered mobile if eligible; auth.otp_requests. |
| 9 | POST `/auth/password/verify-otp` | CH | challengeId!, otp! | resetToken, expiresIn / 200 | Purpose-bound proof for recovery, no session issuance. |
| 10 | POST `/auth/password/resend-otp` | CH | challengeId! | challengeId, expiresIn, resendAfter / 202 | Apply cumulative limits and invalidate old code. |
| 11 | POST `/auth/password/reset` | CH | resetToken!, password!, confirmPassword! | empty / 204 | Atomically consume proof, change hash, revoke sessions, audit. |
| 12 | GET `/users/me` | C | none | Profile / 200 | identity.users, user_profiles, own masked PAN only. |
| 13 | PATCH `/users/me` | C | fullName? | Profile / 200 | Allowlist name; enforce identity consistency, audit masked changes. PAN/DOB/contact changes not accepted here. |
| 14 | POST `/users/me/change-password` | C | currentPassword!, newPassword!, confirmPassword! | empty / 204 | Verify current password, update hash, revoke sessions and require login. |
| 15 | POST `/users/me/mobile/request-otp` | C | newMobileNumber!, currentPassword! | challengeId, expiresIn, resendAfter / 202 | Recent auth and account ownership; verify new mobile, bind to user. |
| 16 | POST `/users/me/mobile/verify-otp` | C | challengeId!, otp! | Profile / 200 | Atomic verify and update encrypted number/HMAC/verified timestamp, check uniqueness, revoke sessions; audit. Notify old verified contact where feasible. |
| 17 | POST `/users/me/mobile/resend-otp` | C | challengeId! | challengeId, expiresIn, resendAfter / 202 | Challenge owner and purpose check. |
| 18 | POST `/users/me/email/request-verification` | C | newEmailAddress!, currentPassword! | challengeId, expiresIn / 202 | Send one-time email proof; purpose-bound, uniqueness checked at completion. |
| 19 | POST `/users/me/email/verify` | C | challengeId!, verificationToken! | Profile / 200 | Consume proof, update encrypted email and verified timestamp; audit. |
| 20 | POST `/users/me/email/resend-verification` | C | challengeId! | challengeId, expiresIn / 202 | Throttle and rotate proof. |
| 21 | GET `/users/me/sessions` | C | pagination query | Session[] / 200 | Own sessions/devices; no token hashes or raw IP by default. |
| 22 | DELETE `/users/me/sessions/:sessionId` | C | none | empty / 204 | Own session only; revoke idempotently. |
| 23 | DELETE `/users/me/sessions` | C | none | empty / 204 | Revoke all own sessions, including current. |
| 24 | POST `/users/me/privacy/requests` | C | requestType!, details?, currentPassword! | PrivacyRequest / 201 | Types ACCESS, CORRECTION, ERASURE, WITHDRAWAL; verify recent auth; privacy.privacy_requests. No account approval. |
| 25 | GET `/users/me/privacy/requests` | C | pagination query | PrivacyRequest[] / 200 | Own requests, completion details sanitized. |
| 26 | GET `/users/me/consents` | C | pagination query | ConsentRecord[] / 200 | Own privacy.user_consents and document versions. |
| 27 | POST `/users/me/support` | C | category!, description! | SupportRecord / 201 | Store support.support_records; reject credentials/PII in free text where possible. |
| 28 | GET `/users/me/support` | C | pagination query | SupportRecord[] / 200 | Own records, omit internal notes. |
| 29 | GET `/users/me/preferences` | C | none | Preferences / 200 | Read proposed profile preferences JSONB; defaults. |
| 30 | PATCH `/users/me/preferences` | C | language?, notifications? | Preferences / 200 | Allowlisted values only; merge, audit relevant consent separately. |

## 4. VB Admin APIs (21 original endpoints)

| # | Method and path | Access / permission | Request | Success data / HTTP | Behavior and database mapping |
|---|---|---|---|---|---|
| 31 | GET `/admin/dashboard/summary` | V analytics.view | date range query? | DashboardSummary / 200 | Scoped registered users, new counts, DAU/MAU, sessions; identity + analytics. |
| 32 | GET `/admin/dashboard/registration-trends` | V analytics.view | from!, to!, grain? query | Trend[] / 200 | Count membership registrations by local date. |
| 33 | GET `/admin/dashboard/recent-users` | V users.view | limit? query | UserSummary[] / 200 | Masked recent clients, sorted by registration. |
| 34 | GET `/admin/users` | V users.view | pagination, search?, platform?, registeredFrom/To?, lastLoginFrom/To?, appVersion?, sortBy?, sortOrder? query | UserSummary[] / 200 | Scoped list; search only name/code in URL; identity, membership, devices. |
| 35 | GET `/admin/users/:userId` | V users.view | none | Profile / 200 | Field-level permission checks; no unmasked PAN by default. |
| 36 | PATCH `/admin/users/:userId` | V users.edit | fullName!, reason! | Profile / 200 | Authorized correction only; no direct PAN/DOB/contact/password edits. Audit. |
| 37 | POST `/admin/users/search` | V users.search_pan or appropriate contact-search permission | field! (pan/mobile/email), value!, pagination? | UserSummary[] / 200 | Exact HMAC search; no sensitive query URL or request logs. |
| 38 | GET `/admin/users/:userId/profile-history` | V users.history.view | pagination query | ProfileChange[] / 200 | Masked history; audit.profile_change_history. |
| 39 | GET `/admin/users/:userId/devices` | V users.devices.view | pagination query | Device[] / 200 | Limited app/platform/version; no push tokens. |
| 40 | GET `/admin/users/:userId/login-history` | V users.login_history.view | pagination/date query | LoginEvent[] / 200 | Scoped timestamps and outcomes, omit sensitive technical identifiers. |
| 41 | GET `/admin/users/:userId/usage-summary` | V users.usage.view | from!, to! query | UsageSummary / 200 | Aggregated counts only; avoid individual financial interests. |
| 42 | GET `/admin/analytics/overview` | V analytics.view | from!, to! query | DashboardSummary / 200 | Aggregate distinct users; analytics tables. |
| 43 | GET `/admin/analytics/user-growth` | V analytics.view | from!, to!, grain? query | Trend[] / 200 | Registration counts and cumulative growth. |
| 44 | GET `/admin/analytics/platform-distribution` | V analytics.view | from!, to! query | PlatformMetric[] / 200 | Distinct users per platform; counts can overlap. |
| 45 | GET `/admin/analytics/feature-usage` | V analytics.view | from!, to! query | FeatureMetric[] / 200 | Unique users/views; denominator distinct users in period. |
| 46 | POST `/admin/reports/generate` | V reports.download; users.export for personal data | reportType!, format!, from?, to?, filters? | reportId, jobState, expiresAt / 202 | Queue scoped export; exclude PAN/DOB, check permissions at execution, audit; proposed report_jobs table. |
| 47 | GET `/admin/reports/:reportId/download` | V reports.download; users.export as applicable | none | binary / 200 | Owner/scope and current permission check, completed unexpired job, no public URL; 409 not ready, 404 expired. |
| 48 | GET `/admin/support` | V support.manage | pagination/date/category query | SupportRecord[] / 200 | Scoped support records. |
| 49 | POST `/admin/users/:userId/support` | V support.manage | category!, description! | SupportRecord / 201 | Create record for client, record actor. |
| 50 | PATCH `/admin/support/:supportId` | V support.manage | resolutionNotes?, resolved? | SupportRecord / 200 | Append notes, set resolved_at if applicable; support state is not account state. |
| 51 | POST `/admin/users/:userId/recovery-assistance` | V support.manage | reason! | accepted / 202 | Send secure recovery instructions to verified contact; no admin access to OTP or password; throttle/audit. |

## 5. Super Admin APIs (23 original endpoints)

| # | Method and path | Access / permission | Request | Success data / HTTP | Behavior and database mapping |
|---|---|---|---|---|---|
| 52 | GET `/super-admin/dashboard/summary` | S system.monitor | none | TechnicalSummary / 200 | Counts, uptime, last backup, service summary. |
| 53 | GET `/super-admin/dashboard/authentication` | S security.view | from?, to? query | AuthMetrics / 200 | auth.login_history and otp_requests aggregates. |
| 54 | GET `/super-admin/dashboard/security` | S security.view | from?, to? query | SecurityMetrics / 200 | Audit and security aggregates. |
| 55 | GET `/super-admin/admins` | S admins.manage | pagination query | AdminSummary[] / 200 | List VB admins in scope. |
| 56 | POST `/super-admin/admins` | S admins.manage | fullName!, emailAddress!, mobileNumber!, permissionOverrides? | adminId, invitationExpiresAt / 201 | Provision VB admin only, send single-use invitation; no default password; identity, RBAC, proposed admin_invitations. |
| 57 | GET `/super-admin/admins/:adminId` | S admins.manage | none | AdminSummary / 200 | Masked contacts, permission summary and MFA enrollment metadata. |
| 58 | PATCH `/super-admin/admins/:adminId` | S admins.manage | fullName?, reason! | AdminSummary / 200 | Name only; contact recovery via verified process. |
| 59 | POST `/super-admin/admins/:adminId/reset-mfa` | S admins.manage | reason!, recentMfaProof! | accepted / 202 | Secure verified recovery procedure; revoke sessions; issue one-time recovery invitation only after identity verification; audit. |
| 60 | GET `/super-admin/roles` | S permissions.manage | none | Role[] / 200 | Read seeded roles. |
| 61 | GET `/super-admin/permissions` | S permissions.manage | none | Permission[] / 200 | Read available permission codes. |
| 62 | GET `/super-admin/admins/:adminId/permissions` | S permissions.manage | none | EffectivePermission[] / 200 | Resolve role defaults and individual overrides. |
| 63 | PUT `/super-admin/admins/:adminId/permissions` | S permissions.manage | permissions! [{code,allowed}], reason! | EffectivePermission[] / 200 | Replace overrides transactionally; never grant privileged role/permission outside delegable set; invalidate cached authorization. |
| 64 | GET `/super-admin/system/health` | S system.monitor | none | ServiceHealth[] / 200 | Sanitized service checks. |
| 65 | GET `/super-admin/system/database` | S system.monitor | none | DatabaseMetrics / 200 | Connections, storage, latency; no credentials or raw SQL. |
| 66 | GET `/super-admin/system/redis` | S system.monitor | none | RedisMetrics / 200 | Memory, connectivity, latency; no cache contents. |
| 67 | GET `/super-admin/system/sms` | S system.monitor | from?, to? query | SmsMetrics / 200 | Accepted/failed/unknown deliveries; provider balance only if supported, never infer delivery. |
| 68 | GET `/super-admin/audit-logs` | S audit.view | pagination, actorId?, action?, from?, to? query | AuditEvent[] / 200 | Sanitized append-only audit data. |
| 69 | GET `/super-admin/security/login-attempts` | S security.view | pagination/date/outcome query | LoginEvent[] / 200 | Restricted security history. |
| 70 | GET `/super-admin/security/events` | S security.view | pagination/date/category query | AuditEvent[] / 200 | Sanitized security events from audit logs. |
| 71 | GET `/super-admin/users` | S users.diagnostics | pagination, userCode? query | UserSummary[] / 200 | Minimal masked directory; technical scope only. |
| 72 | GET `/super-admin/users/:userId/diagnostics` | S users.diagnostics | none | Diagnostics / 200 | Device, app version, auth errors, session counts; no secrets or financial behavior. |
| 73 | POST `/super-admin/users/:userId/revoke-sessions` | S sessions.revoke | reason!, recentMfaProof! | revokedCount / 200 | Revoke sessions for security; audit reason. No account suspension. |
| 74 | GET `/super-admin/support` | S support.technical | pagination/category query | SupportRecord[] / 200 | Only technical/escalated support; mask unrelated personal data. |

## 6. Common and system APIs (12 original endpoints)

| # | Method and path | Access | Request | Success data / HTTP | Behavior and database mapping |
|---|---|---|---|---|---|
| 75 | POST `/admin-auth/login` | P | emailAddress!, password! | challengeId, nextStep, expiresIn / 200 | Check admin role/password; issue pre-MFA challenge only, no privileged JWT. |
| 76 | POST `/admin-auth/mfa/setup` | CH | challengeId! | provisioningUri, qrCode, expiresIn / 200 | Initial/recovery enrollment only; encrypted pending TOTP seed; no logging or caching. |
| 77 | POST `/admin-auth/mfa/verify` | CH | challengeId!, totpCode! | admin, expiresIn; secure cookies / 200 | Verify TOTP with bounded clock window, prevent replay; confirm enrollment; issue session; display recovery codes only once on enrollment. |
| 78 | POST `/admin-auth/refresh` | CH | refresh cookie + CSRF | expiresIn; rotated cookies / 200 | Rotate admin refresh family, verify MFA-complete scope. |
| 79 | POST `/admin-auth/logout` | A | none | empty / 204 | Revoke session and clear cookies. |
| 80 | GET `/admin-auth/me` | A | none | admin, permissions / 200 | Return own profile/effective permissions. |
| 81 | POST `/admin-auth/change-password` | A | currentPassword!, newPassword!, confirmPassword! | empty / 204 | Recent MFA, change Argon2id hash, revoke sessions. |
| 82 | POST `/analytics/events` | C | Event! | accepted / 202 | Validate event allowlist, derive identity/session, deduplicate eventId. |
| 83 | POST `/analytics/events/batch` | C | events! (1–100) | acceptedCount, duplicateCount / 202 | Validate batch size/time range, dedup; no financial identifiers. |
| 84 | GET `/health/live` | P | none | alive / 200 | Minimal liveness only. |
| 85 | GET `/health/ready` | I | none | ready / 200 or 503 | Check required dependencies, no sensitive detail; internal network. |
| 86 | GET `/legal/documents` | P | locale? query | LegalDocument[] / 200 | Published effective policies for SIFGuru. |

## 7. Additional supporting endpoints (12 proposed; total 98)

These additions close gaps in the original 86-route inventory. They are implementation proposals, not new business approval workflows.

| # | Method and path | Access | Request | Success data / HTTP | Behavior |
|---|---|---|---|---|---|
| 87 | POST `/admin-auth/invitations/accept` | CH | invitationToken!, password!, confirmPassword! | challengeId, nextStep=MFA_SETUP / 200 | Consume single-use invitation, set credential, issue pre-MFA challenge. |
| 88 | POST `/super-admin/admins/:adminId/resend-invitation` | S admins.manage | reason! | expiresAt / 202 | Invalidate previous invitation; throttle. |
| 89 | POST `/admin-auth/password/forgot` | P | emailAddress! | accepted / 202 | Uniform response; verified admin email recovery token, never bypass MFA. |
| 90 | POST `/admin-auth/password/reset` | CH | resetToken!, password!, confirmPassword! | empty / 204 | Consume token, revoke sessions; MFA required next login. |
| 91 | POST `/admin-auth/mfa/recovery` | CH | challengeId!, recoveryCode! | enrollmentChallengeId / 200 | Consume hashed recovery code, revoke sessions, require TOTP re-enrollment. |
| 92 | POST `/admin-auth/reauthenticate` | A | password!, totpCode! | recentMfaProof, expiresIn / 200 | Short-lived, actor/session-bound proof for high-risk actions. |
| 93 | POST `/users/me/email/verify-current/request` | C | none | challengeId, expiresIn / 202 | Send verification for existing registered email, no contact change. |
| 94 | POST `/users/me/email/verify-current` | C | challengeId!, verificationToken! | Profile / 200 | Verify existing address; set verified timestamp. |
| 95 | GET `/admin/reports/:reportId` | V reports.download | none | ReportJob / 200 | Scoped owner checks and current export permission; return job progress and expiry. |
| 96 | GET `/admin/privacy/requests` | V privacy.manage | pagination, requestType? query | PrivacyRequest[] / 200 | Limit to authorized designated privacy handlers. |
| 97 | POST `/admin/privacy/requests/:requestId/resolve` | V privacy.manage | resolution!, notes!, recentMfaProof! | PrivacyRequest / 200 | Verify identity and legal retention basis; queue approved correction/export/erasure operations as appropriate; audit. No client approval or status. |
| 98 | POST `/users/me/consents` | C | documentId!, purposeCode!, decision! | ConsentRecord / 201 | Record versioned notice acknowledgment, terms acceptance, or optional consent/withdrawal distinctly. |

A lost-mobile case without an authenticated session requires a separately documented manual identity recovery procedure; do not use PAN/DOB alone as proof. Super Admin recovery must use securely held offline recovery codes or an independently verified operational procedure; never a public setup endpoint. Provision initial Super Admin through a restricted deployment command.

## 8. Shared data contracts

| Type | Fields (required unless nullable or optional) |
|---|---|
| User | id, userCode, fullName, role=CLIENT |
| Profile | userId, userCode, fullName, dateOfBirth (authorized), panNumberMasked, mobileNumber (masked where required), emailAddress (masked where required), mobileVerifiedAt?, emailVerifiedAt?, registeredAt, lastLoginAt? |
| Device input | installationId UUID, platform android/ios, appVersion, osVersion?, deviceModel?; validate lengths and platform allowlist |
| UserSummary | userId, userCode, fullName, panNumberMasked, mobileMasked, emailMasked, registeredAt, lastLoginAt?, platforms[] |
| Session | sessionId, deviceLabel, platform, createdAt, lastActivityAt, expiresAt, isCurrent |
| Device | deviceId, platform, appVersion, osVersion?, lastSeenAt |
| AdminSummary | adminId, fullName, emailMasked, mobileMasked, role, mfaEnrolled, createdAt, lastLoginAt? |
| Role / Permission | id, code, name, description? |
| EffectivePermission | code, allowed, source (role/override) |
| ProfileChange | fieldName, oldValueMasked?, newValueMasked?, changedAt, actorCode? |
| LoginEvent | occurredAt, method, success, platform?, failureCategory? (restricted) |
| PrivacyRequest | requestId, requestType, requestedAt, completedAt?, sanitizedResolution? |
| ConsentRecord | documentId, documentVersion, purposeCode, decision, recordedAt |
| LegalDocument | documentId, documentType, version, documentUrl, effectiveAt, contentHash |
| SupportRecord | supportId, category, description (sanitized), createdAt, resolvedAt?, resolutionNotes? (role filtered) |
| Preferences | language, notifications {marketUpdates, researchUpdates}; defaults configurable; mandatory security notifications separate |
| Event | eventId UUID, eventName, screenName?, occurredAt, durationSeconds?; identity from session |
| DashboardSummary | registeredUsers, registrationsToday, registrationsThisMonth, dailyUniqueUsers, monthlyUniqueUsers, totalSessions, averageSessionSeconds? |
| Trend | date, count, cumulativeCount? |
| PlatformMetric | platform, uniqueUsers |
| FeatureMetric | featureName, views, uniqueUsers, engagementPercent |
| UsageSummary | sessionCount, daysUsed, lastSeenAt?, totalDurationSeconds? |
| ReportJob | reportId, jobState (queued/running/ready/failed), format, createdAt, expiresAt, failureCode? |
| TechnicalSummary | userCount, adminCount, activeSessionCount, uptimeSeconds, lastSuccessfulBackupAt? |
| AuthMetrics | successfulLogins, failedLogins, otpSent, otpVerified |
| SecurityMetrics | failedLogins, rateLimitHits, sessionRevocations |
| ServiceHealth | service, operational, checkedAt, latencyMs? |
| DatabaseMetrics | operational, activeConnections, storageBytes, latencyMs |
| RedisMetrics | operational, usedMemoryBytes, latencyMs |
| SmsMetrics | acceptedCount, failedCount, confirmedDeliveredCount?, unknownCount, balance? |
| AuditEvent | eventId, actorId?, action, targetId?, occurredAt, requestId, sanitizedDetails |
| Diagnostics | userId, platforms, latestAppVersion?, lastLoginAt?, recentErrorCodes[], activeSessionCount |

Example registration completion:

```json
{
  "fullName": "Example User",
  "dateOfBirth": "1990-08-15",
  "panNumber": "ABCDE1234F",
  "mobileNumber": "+919000000000",
  "emailAddress": "user@example.com",
  "password": "<user-selected-password>",
  "confirmPassword": "<user-selected-password>",
  "verificationToken": "<opaque-proof>",
  "legalAcknowledgments": [{"documentId":"<uuid>","decision":"ACKNOWLEDGED"}],
  "device": {"installationId":"<uuid>","platform":"android","appVersion":"1.0.0"}
}
```

Require current terms acceptance and privacy notice acknowledgment separately; optional consent must not be bundled with mandatory terms. Do not store confirmPassword. A real UUID and valid policy version must replace placeholders. Example login: `{"identifier":"ABCDE1234F","password":"<password>"}` or normalized mobile identifier. Example response: `{"success":true,"data":{"user":{"id":"<uuid>","userCode":"SIF-000001","fullName":"Example User","role":"CLIENT"},"accessToken":"<jwt>","refreshToken":"<opaque>","expiresIn":900},"requestId":"<uuid>"}`.

## 9. RBAC and data isolation

| Capability | Client | VB Admin | Super Admin |
|---|---|---|---|
| Register/login mobile | Public entry / own session | No | No |
| Admin login/MFA | No | Yes | Yes |
| Profile and sessions | Own only | Authorized client fields | Masked technical diagnostics |
| Client directory/search | No | Scoped and permission gated | Minimal technical search |
| Business reports/analytics | No | Permission gated | Technical aggregates only |
| Admin provisioning/permission changes | No | No | Yes |
| Privacy request | Own | Designated handler | Technical assistance only |
| Security/audit/system health | Own sessions only | No | Permission gated |

Seed three roles; assign CLIENT at registration server-side. Four named VB accounts share default business permissions, with explicit per-user overrides scoped to SIFGuru. Seed every named permission in endpoint tables; deny by default, explicit deny wins, restrict delegable codes. Implement field permissions `users.contact.view`, `users.dob.view`, `users.search_contact`; full PAN disclosure disabled by default. Prevent IDOR, scope all joins and exports, no global client access for VB. Recheck live permissions for sensitive actions and background report jobs.

## 10. Database reconciliation and implementation details

Existing dbschema.md has 25 tables. Reuse them as mapped above. Before coding, add migrations for the following proposed deltas (not yet applied):

- `identity.user_profiles.preferences JSONB` with allowlisted defaults.
- `auth.verification_proofs`: id, challenge_id, user_id nullable, purpose, destination_hmac, token_hash unique, expires_at, consumed_at, created_at. Use for registration/reset/email and bind purpose; no plaintext tokens.
- `auth.admin_invitations`: id, admin_user_id, purpose, token_hash unique, created_by, created_at, expires_at, consumed_at, revoked_at. Reuse proof mechanism for admin reset, distinct purpose.
- `platform.report_jobs`: id, application_id, requested_by, report_type, format, sanitized_filters JSONB, job_state, storage_key, created_at, completed_at, expires_at, failure_code. Store private encrypted files; purge on expiry. Proposed retention 24h.
- Ensure `auth.user_sessions` supports refresh family/reuse detection (separate token history if required); ensure `auth.mfa_credentials` supports last accepted TOTP step and encrypted pending enrollment. Recovery codes already exist.
- Ensure `privacy.user_consents` supports distinct decision types, legal version and withdrawal events. Ensure erasure operations can retain only lawful minimized audit records without restrictive foreign keys blocking deletion.
- Ensure `support.support_records` supports nullable admin actor for client submissions and technical escalation flag. Add unique analytics event ID or use event ID as PK; add application/date/feature unique aggregate index.
- Use Redis for atomic throttling, transient pre-MFA challenges, recent MFA proofs and idempotency metadata. PostgreSQL is authoritative for durable OTP consumption, sessions and audit. Do not keep two independent OTP sources of truth. Use transactional row locks or guarded updates to prevent replay/races. Store only hashes of opaque proof/refresh values. Never cache PII in shared caches.

## 11. Fast2SMS and external services

Define internal adapter `sendOtp({mobileNumber, code, purpose, requestId})` returning providerRequestId, accepted flag, and safe error category. Use approved SMS route and template, timeouts, bounded retries with deduplication; uncertain delivery must not trigger unbounded retries. Secrets server-only. Verify actual Fast2SMS response format, DLT rules and pricing with live account before production. Delivery callbacks are optional, must authenticate provider if supported; no webhook assumed in inventory. SMTP for admin invitations, admin recovery and email verification; use single-use token links and do not log URL query tokens. No Firebase Authentication. Optional push notifications separate.

## 12. Analytics, reports and deployment

Allowlisted events: app_opened, app_backgrounded, market_overview_viewed, sif_explorer_viewed, fund_details_viewed, nav_analytics_viewed, fund_comparison_used, report_downloaded, profile_updated. Registration/login metrics originate server-side. No fund identifiers/search terms or raw device IDs. Deduplicate event UUIDs, cap batch size and permitted timestamp skew, define retention. DAU/MAU use distinct authenticated users, not sum of daily counts. Android/iOS can overlap. Report types: directory, registrations, growth, usage, platform, features; formats CSV/XLSX/PDF. Escape spreadsheet formula injection. Report job owner and current permission checked on download. Use private files and expiry cleanup, audit export. Nginx HTTPS; backend/DB/Redis private; structured Pino logs with redaction; readiness internal; worker separately runs aggregation and cleanup. Hostinger VPS capacity and backup restoration to be tested.

## 13. Acceptance tests and release gate

1. Seven signup fields validated, matching passwords, no confirm password persisted.
2. Mobile OTP verified once; expired/wrong/replayed codes denied; resend invalidates old code and cannot reset abuse limits.
3. Simultaneous completion with duplicate PAN/mobile/email creates at most one account; registration never accepts admin role.
4. PAN and mobile login resolve same UUID; invalid credential errors do not reveal existence.
5. Recovery proof cannot be used for registration or another user; reset revokes all sessions.
6. Concurrent refresh rotation and token replay correctly revoke family; logout invalidates access according to session checks.
7. Client cannot read/update another profile or access admin routes; VB cannot access another application, grant privileges or modify PAN/DOB directly.
8. Admin password-only challenge cannot access protected routes; TOTP replay rejected; recovery code single-use; invitations expire and cannot be reused.
9. Permission removal affects next sensitive API request and queued report; CSRF and invalid Origin rejected.
10. Sensitive values absent from JWT, logs, URLs, analytics and reports; encryption and keyed lookups tested.
11. Profile correction and contact change require verified ownership, uniqueness and audit; old mobile login invalid after change.
12. Privacy request and verified erasure revoke sessions and remove applicable data; retention exceptions recorded; no business status created.
13. Analytics events deduped, user identity derived server-side; MAU distinct count correct across days/platforms.
14. Reports cannot be downloaded by unauthorized or expired sessions; expired jobs removed; formula injection sanitized.
15. Fast2SMS failure handled safely; no false delivery claim; provider credentials never reach frontend.
16. Public health response reveals no secrets; database outage readiness returns 503; backups restored in staging.
17. OpenAPI request/response validation and role-denial tests for every endpoint; integration tests use isolated PostgreSQL/Redis and mocked SMS, live route smoke test separately.

## 14. Implementation sequence and open decisions

1. Foundation: Prisma migrations, scope/permissions, Express middleware, secrets, OpenAPI skeleton.
2. Mobile auth, OTP, profiles, session and recovery; Flutter integration.
3. Admin provisioning, TOTP, permissions, directory, diagnostics, support and privacy.
4. Analytics, worker, reports and dashboard.
5. Integration, adversarial tests, staging deployment, backup restoration and production release.

Confirm PAN/DOB necessity and age policy, shared mobile/email uniqueness, email verification timing, privacy retention, identity corrections and lost-mobile/admin recovery, exact VB field permissions, Fast2SMS approved route, hosting capacity and SMTP configuration. The 12 added endpoints and schema deltas are proposed, not yet reflected in the earlier files. The API contract is Markdown, not a generated or validated OpenAPI YAML file. Produce OpenAPI 3.1 from these contracts during implementation; no API has been executed or tested against existing code. No subscription/payment/account approval/status endpoints are included.


---

## Update: SMTP Email OTP Migration (Supersedes Fast2SMS References)

Fast2SMS mobile OTP has been replaced by centralized **SMTP-based Email OTP** via Nodemailer (`backend/src/integrations/email/`).
- **Registration & Forgot Password:** OTPs are delivered to the user's email address (`channel = EMAIL`, `provider = SMTP`). Email verification sets `email_verified_at`; `mobile_verified_at` is not marked verified by email OTP.
- **Mobile Change:** Authorized via 6-digit OTP to the user's existing verified email; clears `mobile_verified_at`.
- **Email Change:** Two-stage verification (`CHANGE_EMAIL_CURRENT` then `CHANGE_EMAIL_NEW`) with security notification sent to the previous email.
- **Super Admin Monitoring:** `GET /api/v1/super-admin/system/email` reports live SMTP connectivity and email OTP metrics. See `docs/smtp.md` for full setup and Gmail App Password instructions.
