# SIFGuru — User Profile Management System

**Document:** Product Requirements Document (PRD)  
**Version:** 1.0 — proposed implementation baseline  
**Date:** 25 November 2026  
**Product:** SIFGuru  
**Delivery:** Centralized identity backend, role-based admin web portal, Android/iOS mobile integration

## 1. Product overview

SIFGuru requires a centralized user profile management system for its mobile research application. The system manages authentication, personal information, administrator permissions, user analytics, technical support, security and privacy. It must remain independent of the financial research backend and be reusable by future applications, without automatically sharing personal data across products.

### 1.1 Objectives

- Enable simple self-registration and direct access to SIFGuru after identity/contact verification; no business approval is required.
- Provide one common user directory and business analytics interface for four VB administrators.
- Provide one technical Super Admin account for AIKYAM support, administrator provisioning, monitoring and security.
- Protect PAN, DOB, contact information and credentials throughout the data lifecycle.
- Maintain a stable user identity that can support future application integrations.

### 1.2 Scope

| Role | Initial accounts | Interface | Responsibility |
|---|---:|---|---|
| Super Admin | 1 | Admin web portal | Technical support, system security, VB administrator management |
| VB Admin | 4 | Same admin web portal | User directory, authorized profile management, analytics, reports and support |
| Client/User | Scalable | Android and iOS only | Registration, authentication, self-service profile and SIFGuru research |

### 1.3 Explicit exclusions

- No subscription plans, payments, billing, invoices, renewals or revenue analytics.
- No business-facing account status field or segment; no active/inactive/suspended user classifications.
- No client approval, rejection, manual activation or waiting for administrator action.
- No free/premium tiers or individual research-feature restrictions.
- No client-facing web application, CRM, leads, investment transactions or portfolio execution.
- No manual client creation or bulk import in the baseline; these were discussed earlier but are not required in the latest self-registration workflow.

Internal verification timestamps, session expiry, temporary security throttling, deletion processing and service health indicators are technical mechanisms, not business account status management.

## 2. Architecture and role separation

```mermaid
flowchart TD
  SA[AIKYAM Super Admin] --> WEB[Shared role-based admin web portal]
  VB[Four individual VB administrators] --> WEB
  WEB --> IAM[Central identity and user management API]
  MOB[SIFGuru Flutter Android and iOS] --> IAM
  IAM --> DB[(Central PostgreSQL identity database)]
  IAM --> CACHE[(Redis: OTP and rate limits)]
  IAM --> OTP[SMS and email providers]
  MOB --> RESEARCH[SIFGuru research API]
  RESEARCH -->|Validate token and audience| IAM
  IAM --> OBS[Monitoring and protected audit logs]
```

Use one admin frontend with role-specific routes and navigation. Backend authorization is mandatory on every protected endpoint. The research API must validate identity tokens without receiving PAN or DOB unless a separately documented purpose requires it. Store business research data independently, keyed by immutable user ID. Future applications receive app-specific token audiences and permissions; no automatic cross-product personal data access.

## 3. Mobile user requirements and workflows

### 3.1 Entry and registration (FR-01)

On first launch, present Sign In and Sign Up. Registration contains exactly seven business input fields:

| Field | Required | Validation |
|---|---|---|
| Full name (as per PAN) | Yes | Unicode names, trim/collapse unnecessary whitespace; do not arbitrarily reject valid names |
| DOB | Yes | Valid calendar date, not in the future; age eligibility policy to be confirmed |
| PAN number | Yes | Normalize to uppercase; 10 characters, pattern `^[A-Z]{5}[0-9]{4}[A-Z]$`; unique |
| Mobile number | Yes | Normalize to E.164 (+91 for Indian numbers), validate and ensure unique |
| Email address | Yes | Valid format, normalized lookup, unique |
| Password | Yes | Proposed minimum 12 characters, allow long passwords and password managers; reject known compromised/common passwords |
| Confirm password | Yes | Must match password; never persist or log |

Display privacy notice and terms acceptance separately from the seven fields. Record notice/terms versions, timestamps and applicable consent. Do not bundle optional marketing consent into required registration.

```mermaid
flowchart TD
  A[Open mobile app] --> B[Sign Up]
  B --> C[Enter seven fields and acknowledge notice]
  C --> D{Server validation and duplicate checks}
  D -->|Invalid| E[Safe validation message and retry]
  E --> C
  D -->|Valid| F[Send mobile OTP]
  F --> G{OTP verified?}
  G -->|No| H[Retry or resend within limits]
  H --> G
  G -->|Yes| I[Create user atomically and assign Client role]
  I --> J[Issue authenticated session]
  J --> K[SIFGuru home]
  I --> L[Send email verification link]
```

Proposed baseline: mobile OTP is mandatory before account creation; email verification is supported and required before email is trusted for security-sensitive actions, but does not block research access. Confirm this policy with VB. PAN format validation is not PAN ownership verification or KYC. Full name as per PAN is user-declared unless an authorized verification service is explicitly added.

Implementation rules:
- Keep registration challenge short-lived; never store plaintext passwords, OTPs or confirm password in a pending record.
- Enforce unique PAN lookup, mobile and email constraints at the database level to prevent concurrent duplicates.
- Finalize account creation and OTP consumption transactionally or with equivalent replay-safe controls.
- Support idempotent retry following network failure; do not create duplicate identities.
- Avoid disclosing whether a third party's PAN/mobile/email is registered; provide a generic sign-in/recovery route.
- Do not issue a client session before mobile verification and account creation succeed.

### 3.2 Sign-in (FR-02)

Exactly two fields: **PAN number or mobile number** (one input), and **password**.

1. Normalize the identifier and determine its type server-side.
2. Look up the same immutable user ID using PAN keyed HMAC or normalized mobile lookup.
3. Validate password using the identity provider or a secure password hash.
4. On success, issue short-lived access and rotating refresh tokens; record login event and device metadata.
5. Redirect to research home. On failure, display generic invalid-credentials message.
6. Apply per-account/device/IP throttling with abuse protections; no permanent business status is created.

Maintain secure sessions across app restarts. Optional biometric unlock is a future convenience feature; it must not replace server authentication. Use OS secure storage for tokens.

### 3.3 Forgot password (FR-03)

Enter PAN or registered mobile → generic recovery response → send OTP to registered mobile if account exists → verify OTP → set and confirm new password → consume reset authorization → revoke previous sessions → return to sign-in. Never expose full registered mobile or account existence. If the user loses access to the registered mobile, use a documented, secure support-assisted identity recovery process; no admin may set or view the user's password.

### 3.4 My Profile (FR-04)

Display immutable user ID, full name, DOB, masked PAN, mobile, email and registration date. Provide change password, device management, notification preferences, privacy notice, terms, help/support, delete account and logout.

| Field | Change policy |
|---|---|
| Full name | Self-service with validation and audit; maintain consistency with declared PAN name |
| DOB/PAN | Secure correction procedure; not freely editable; verify ownership and uniqueness before change |
| Mobile | Re-authenticate; verify new number via OTP and establish ownership of existing account; notify prior contact where safe |
| Email | Re-authenticate and verify new email before replacing old address |
| Password | Current password or verified recovery; revoke other sessions on change |
| User ID/registration timestamp | Immutable |

Profile updates must be transactional. Replacing mobile or PAN removes the old identifier from login lookup. Never expose raw identifiers in change history. Sensitive correction requests are support/privacy operations, not client approval workflows.

### 3.5 Session and device management (FR-05)

Show user's own signed-in devices, last used time and platform. Allow revocation of individual or all other sessions. Logout revokes the current refresh session and clears local tokens. Refresh-token rotation and replay detection must be implemented; define short access-token expiry and revocation checks for sensitive operations. Device metadata must not include unnecessary permanent hardware identifiers.

### 3.6 Privacy and deletion (FR-06)

Allow users to access their own data, request corrections and initiate account deletion from the mobile app. Re-authenticate, explain consequences and obtain explicit confirmation; revoke sessions, remove or anonymize associated data across identity and research services, subject to documented retention obligations. Backups must age out under a retention policy and restored data must honor deletion records. Provide a support route for privacy requests. No business-facing account status field is introduced.

## 4. VB Admin workflow

Four separate administrator identities use the same portal. Proposed default: equal baseline permissions, with configurable individual overrides. No shared login.

### 4.1 Sign-in (FR-07)

Open portal → enter administrator email and password → mandatory MFA → validate role → render VB navigation → record audit event. Use a separate admin authentication audience and secure browser session. End users cannot access the admin portal.

### 4.2 Navigation and dashboard (FR-08)

Navigation: Dashboard, User Directory, User Analytics, Reports, User Support, My Profile, Logout.

Dashboard shows:
- Total registered users; today's, weekly and monthly registrations; registration trends and recent registrations.
- Daily/monthly unique users, returning users and engagement.
- Android/iOS distribution and app version distribution.
- Aggregate feature usage: Market Overview, SIF Explorer, Fund Details, NAV & Performance Analytics, Fund Comparison.

All numbers derive from backend data, never hardcoded. No account-status charts, approval queues, plans or payments.

### 4.3 User directory (FR-09)

Default table: user ID, name, masked PAN, authorized mobile/email display, registration date, last login, last-used OS and app version. DOB is accessible only in authorized detail view. Support server-side pagination, sorting, filters (registration range, last-login range, OS, app version) and search by name, user ID, exact PAN/mobile/email where authorized. Mask PAN in search results; do not place raw PAN in URL query strings, analytics or logs. No status column or actions for approval/suspension.

### 4.4 User detail (FR-10)

Sections: Personal Information, Registration Information, Device/Login History, Profile Change History, Support History. Individual app usage, if enabled, is restricted to coarse technical engagement; aggregate analytics is the business default. Do not expose fund-specific research interests or unnecessary tracking.

Admin selects user → backend checks permission → returns permitted fields → admin views or edits authorized fields → validates update → persists changes → audit trail. VB Admin cannot directly modify credentials, PAN/DOB or verified identifiers outside secure correction procedures.

### 4.5 Analytics (FR-11)

Record allowlisted events such as registration completed, login succeeded, app session started/ended, feature opened. Event payload: event UUID, pseudonymous user ID, session ID, feature enum, app version, OS, event time. Do not include PAN, DOB, passwords, fund search text or contact details. Deduplicate events and enforce retention.

Metric definitions (proposed):
- Total registrations: current count of registered client identities, excluding deleted accounts.
- New registrations: successful account creation events during selected period; historical aggregate may be retained anonymously.
- DAU/MAU: distinct authenticated client IDs with qualifying app activity in calendar day/month; these are metrics, not statuses.
- Returning users: period users with prior qualifying activity divided by unique period users.
- Feature engagement: distinct users opening a feature divided by measured users during period; totals can exceed 100% across features.
- OS distribution: last observed platform per user in period, to avoid double-counting multi-device users; unknown is reported separately.
- Average session duration: measured foreground session duration, with documented idle timeout and exclusion of invalid sessions.

Use UTC storage and Asia/Kolkata reporting boundaries. Provide date-range filters, empty states and clear denominators.

### 4.6 Reports (FR-12)

User directory and registration/usage/platform/feature reports. Excel/CSV for user lists; Excel/PDF for aggregate reports. Select report → dates and filters → preview → authorize → generate → download via short-lived authorized link → audit export. Standard exports exclude full PAN, DOB, credentials and raw session data. Restrict bulk personal-data export separately. Escape spreadsheet formula injection and expire temporary report files.

### 4.7 Support (FR-13)

Search user → inspect permitted account/device/login details → provide guidance or trigger secure recovery → record minimal support notes → escalate technical issues to AIKYAM if necessary. Do not request passwords or OTPs. Support notes must not contain full PAN or unnecessary financial information. Baseline is support records, not a full ticketing/CRM product.

## 5. Super Admin workflow

### 5.1 Sign-in and navigation (FR-14)

Administrator email/password + mandatory MFA → role validation → technical dashboard. Navigation: Dashboard, VB Admins, User Directory, Permissions, System Health, Security, Technical Support, Audit Logs, Settings, Logout.

### 5.2 Technical dashboard (FR-15)

Show registered user count, four VB admin accounts, current sessions, successful/failed login counts, API/database availability, OTP provider metrics where available, mobile/API errors, backup age, storage and connection metrics. Health data must reflect actual telemetry, with unavailable metrics clearly indicated. Do not expose user business statuses.

### 5.3 Provision VB administrators (FR-16)

Enter admin name, unique email and mobile → assign VB role and permitted permissions → send single-use expiring invitation → administrator sets password and enrolls MFA → sign in. Maintain admin ID, creation date, last login and audit history. Support credential recovery and revocation of admin privileges when necessary; this does not create client account status management. Initial Super Admin is provisioned through a secure deployment procedure, not public registration. Document controlled emergency recovery to avoid a single-admin lockout.

### 5.4 Permissions (FR-17)

Manage role defaults and individual VB permission overrides. Explicit denies override grants; VB admins cannot grant themselves privileges or assign Super Admin. Apply changes promptly to existing sessions through permission version checks or revocation. Audit every change with actor, target, time and safe change summary.

### 5.5 Technical support and security (FR-18)

Receive escalation → identify user/device using masked identifiers → review sanitized logs → diagnose → perform authorized correction → verify outcome → record action → inform VB. Default technical access is masked/minimized. Any exceptional personal-data access requires defined purpose, time limit and audit; never allow viewing credentials. System configuration must not expose encryption keys or production secrets through UI.

## 6. Permission matrix

A = allowed; R = restricted, scoped or separately authorized; N = not allowed.

| Capability | Super Admin | VB Admin | Client |
|---|---|---|---|
| Manage VB admin accounts/permissions | A | N | N |
| Self-register as client | N | N | A |
| View user directory | R | A | N |
| View user personal information | R | R | Own |
| Search exact PAN | R | R | N |
| Reveal full PAN | R, exceptional | R, exceptional | R, re-authenticated if justified |
| Edit authorized profile fields | R | R | Own, permitted fields |
| Correct PAN/DOB | R, secure procedure | R, initiate/support | Own request |
| View passwords/OTPs | N | N | N |
| Change own password | A | A | A |
| Assist secure recovery | A | A | Self-service |
| View login/device history | R | R | Own |
| View aggregate usage analytics | R | A | N |
| Export user records | R | R | Own data request |
| System health/security/configuration | A | N | N |
| View audit logs | A, scoped | R, business actions if enabled | N |
| Manage support notes | A | A | Contact support |
| Access SIFGuru research | N by admin role | N by admin role | A |
| Initiate own deletion | Through admin recovery/operations policy | Through admin policy | A |

Administrators may use research only through a separately authorized client identity or role, if required later. No privilege is inferred merely from the frontend route.

## 7. Backend API contract (proposed)

Version all endpoints under `/api/v1`. Use JSON, consistent validation errors, correlation IDs and documented OpenAPI. Authentication endpoints must be abuse-protected. Admin endpoints require separate admin token audience and explicit permissions.

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register` | Start registration challenge |
| POST | `/auth/verify-otp` | Verify registration OTP and finalize account |
| POST | `/auth/resend-otp` | Resend challenge OTP |
| POST | `/auth/login` | PAN/mobile and password sign-in |
| POST | `/auth/refresh` | Rotate refresh token |
| POST | `/auth/logout` | Revoke current session |
| POST | `/auth/forgot-password` | Initiate recovery |
| POST | `/auth/recovery/verify` | Verify recovery OTP |
| POST | `/auth/reset-password` | Consume reset grant and change password |
| POST | `/auth/email/verify` | Verify email challenge |
| GET/PATCH | `/users/me` | Read/update permitted profile fields |
| POST | `/users/me/change-mobile` | Initiate mobile change |
| POST | `/users/me/change-mobile/verify` | Verify and finalize mobile change |
| POST | `/users/me/change-email` | Initiate email change |
| POST | `/users/me/change-email/verify` | Verify and finalize email change |
| POST | `/users/me/change-password` | Change password |
| GET | `/users/me/devices` | List own sessions/devices |
| DELETE | `/users/me/devices/{id}` | Revoke own session |
| POST | `/users/me/privacy-requests` | Request access/correction |
| DELETE | `/users/me` | Verified account deletion initiation |
| POST | `/analytics/events` | Ingest allowlisted app events |
| POST | `/admin/auth/login` | Start admin login |
| POST | `/admin/auth/mfa/verify` | Complete admin MFA |
| GET | `/admin/users` | Paginated non-sensitive directory search |
| POST | `/admin/users/search` | Authorized exact sensitive identifier search in body |
| GET/PATCH | `/admin/users/{id}` | View/update allowed profile fields |
| GET | `/admin/users/{id}/login-history` | Scoped login history |
| GET | `/admin/analytics` | Aggregate analytics |
| POST | `/admin/reports` | Generate report |
| GET | `/admin/reports/{id}` | Authorized report retrieval |
| GET/POST | `/admin/users/{id}/support-records` | Support history and notes |
| GET/POST | `/super-admin/admins` | List/create VB administrators |
| PATCH | `/super-admin/admins/{id}/permissions` | Update permission overrides |
| GET | `/super-admin/audit-logs` | Filtered audit logs |
| GET | `/super-admin/system-health` | System monitoring |

Additional invitation, MFA enrollment/recovery, admin logout/refresh and support correction endpoints must be documented during implementation. Use 401 for missing/invalid authentication, 403 for forbidden operations, 429 for throttling, 400/422 for invalid requests; avoid enumeration through public error differences.

## 8. Data model

| Table | Purpose / key fields |
|---|---|
| `users` | UUID primary key, created_at, updated_at, last_login_at; no business account status |
| `user_profiles` | user_id FK, full_name, DOB ciphertext, PAN ciphertext, PAN HMAC, mobile/email protected values and lookup keys |
| `user_credentials` | user_id, password hash or external identity subject; omit local hash when provider owns credentials |
| `roles` | SUPER_ADMIN, VB_ADMIN, CLIENT |
| `permissions` | Stable permission keys |
| `role_permissions` | Role-permission mapping |
| `user_roles` | User-role mapping scoped by application where needed |
| `user_permissions` | Explicit individual overrides |
| `user_sessions` | Session ID, user_id, hashed refresh credential/reference, expiry, revocation metadata |
| `user_devices` | User-scoped device installation ID, OS, app version, last seen |
| `otp_requests` | Challenge ID, purpose, protected verifier, expiry, attempt count, consumption time |
| `login_history` | Actor ID where known, event time, result, safe technical context |
| `user_activity_events` | Unique event ID, user/session ID, feature enum, event time, OS/version |
| `user_consents` | User ID, notice/terms version, purpose, timestamp, applicable consent action |
| `profile_change_history` | User ID, actor ID, changed field names, safe metadata, timestamp |
| `support_records` | User ID, author ID, minimal notes, timestamps |
| `audit_logs` | Actor, target, action, outcome, reason, correlation ID, timestamp |
| `privacy_requests` | Request type, user reference, processing/deletion metadata |
| `applications` | Registered application IDs, token audiences, configuration references |
| `user_application_memberships` | User/application association; no paid tiers or approval flags |

Enforce unique normalized lookup keys for PAN/mobile/email among current client identities. Use keyed HMAC (not plain hash) for PAN lookup, separate encryption and lookup keys, key versioning and rotation. Store DOB as encrypted bytes/text rather than plaintext DATE if field-level encryption is used. Confirm password is never stored. Use foreign keys, indexes on lookup and time-range columns, UTC timestamps and version-controlled migrations. Admin identities need only name/email/mobile and credential metadata; no PAN/DOB requirement for admin accounts. Deletion must remove unique lookup keys unless retention is justified and documented.

## 9. Security, privacy and operational requirements

- TLS for all traffic; private database networking and least-privilege service credentials.
- Use a mature identity provider where practical; otherwise Argon2id password hashing with reviewed parameters. Never implement custom cryptography.
- Authenticated encryption for PAN/DOB, managed secrets, key rotation, encrypted backups and separation of lookup keys.
- Mask personal data in directories, error messages, audit logs, telemetry and reports; never log credentials, OTPs, tokens or full PAN.
- Mandatory MFA for all five administrators; secure invitation and recovery codes; no shared credentials.
- Access tokens with narrow audience/scope; refresh rotation, replay detection, secure mobile storage and browser HttpOnly/Secure cookies with CSRF protection where applicable.
- Proposed OTP defaults: 5-minute expiry, maximum 5 verification attempts per challenge, 60-second resend cooldown; configurable provider and abuse limits. Store protected OTP verifiers, not plaintext.
- Server-side permission and object-ownership checks to prevent IDOR, mass assignment and privilege escalation.
- Audit sensitive reads, writes, exports, recovery operations and permission changes; restrict audit access and make records tamper-resistant.
- Document retention, purpose limitation, privacy notice, correction, deletion and grievance/support processes. VB must establish why PAN and DOB are necessary for a research-only product and confirm applicable Indian data protection obligations before launch. This PRD is not a legal compliance certification.
- Define age eligibility and minor-user handling before launch; no assumption that PAN possession proves adulthood.
- No actual PAN verification/KYC integration in baseline unless explicitly approved; OTP verifies contact ownership only.
- Monitor authentication error rates, API latency, uptime, database capacity, backup failures and OTP provider errors; configure alert destinations.

## 10. Non-functional requirements (proposed targets)

| Area | Baseline target |
|---|---|
| Performance | p95 profile/directory API response under 500 ms at agreed test load, excluding external provider latency |
| Scale | Initial load-test assumption: 10,000 registered users and 200 concurrent sessions; validate with VB |
| Availability | 99.9% monthly service availability target, subject to hosting and provider dependencies |
| Recovery | Proposed RPO 24 hours, RTO 4 hours; confirm business requirements |
| Accessibility | Keyboard-operable admin portal, labeled inputs, readable contrast, mobile screen-reader support |
| Compatibility | Existing Flutter supported Android/iOS versions; current supported desktop browsers for admin |
| Maintainability | Modular backend, typed API schemas, migrations, CI, automated regression tests and runbooks |
| Observability | Structured redacted logs, metrics, trace/correlation IDs and health endpoints |

Targets are proposed design assumptions, not verified capacity or service guarantees. Load-test and revise before release.

## 11. UI inventory

| Mobile | VB web | Super Admin web |
|---|---|---|
| Welcome, Sign Up | Login + MFA | Login + MFA |
| Mobile OTP verification | Dashboard | Technical dashboard |
| Sign In | User Directory | VB Admins |
| Forgot/reset password | User Details | Restricted User Directory |
| My Profile | Analytics | Permissions |
| Change mobile/email/password | Reports | System Health |
| My Devices | User Support | Security |
| Notification preferences | My Profile | Technical Support |
| Privacy, terms, deletion | Logout | Audit Logs, Settings, Logout |
| Help/support, Logout | | |

Use consistent loading, empty, validation, success, network error and permission-denied states. These UI states are not user account statuses. Keep navigation simple and avoid duplicate screens.

## 12. Technology and deployment

Recommended stack: Flutter (existing app), React/Next.js admin portal, FastAPI modular backend, PostgreSQL identity database, Redis rate limiting/short-lived challenges, established identity provider or reviewed authentication module, SMS provider, transactional email provider, Firebase Cloud Messaging if notification delivery is needed, Docker, VPS/reverse proxy, OpenAPI documentation. Exact provider and hosting choices are not finalized.

Maintain development/staging/production isolation, separate secrets and databases, automated migration checks, CI tests, encrypted backups, rollback/runbook procedures and production smoke tests. Never use real client PAN or DOB in test fixtures. Integration with the existing research backend must be tested against actual API contracts before release.

## 13. Acceptance criteria and test scenarios

| ID | Scenario | Expected result |
|---|---|---|
| AC-01 | Valid seven-field signup and verified OTP | Exactly one client identity created; direct research access |
| AC-02 | Invalid/future DOB, PAN format, phone, email or mismatched password | Validation fails; no account created |
| AC-03 | Duplicate PAN/mobile/email or concurrent signup | No duplicate identity; safe recovery message |
| AC-04 | Incorrect/expired/replayed OTP | No account creation; limits and resend enforced |
| AC-05 | Login with PAN then mobile | Both resolve to same user ID |
| AC-06 | Wrong password or unknown identity | Generic error; rate limiting applies |
| AC-07 | Password recovery | OTP required; reset grant single-use; old sessions revoked |
| AC-08 | Change mobile/email | Verification required; old login identifier invalidated where applicable |
| AC-09 | Attempt direct PAN/DOB edit | Denied; secure correction route offered |
| AC-10 | Client requests another user's profile or admin API | Denied; no data leakage |
| AC-11 | Four VB admins log in separately | Individual MFA, role and audit identities |
| AC-12 | VB admin attempts permission escalation/system settings | Denied server-side |
| AC-13 | Super Admin changes VB permission | Change enforced promptly, including existing sessions; audit recorded |
| AC-14 | Directory exact PAN search | Authorized result only; PAN masked; request not logged in plaintext |
| AC-15 | Export report | Permission enforced; full PAN/DOB absent by default; export audited |
| AC-16 | Analytics fixture and duplicate events | Correct distinct counts and deduplication; IST date boundaries |
| AC-17 | Logout, refresh replay, device revocation | Session invalidation enforced within documented limits |
| AC-18 | Verified account deletion | Sessions revoked; data removed/anonymized subject to retention; research cleanup reconciled |
| AC-19 | Logs and backup inspection | No plaintext passwords, OTPs, tokens or full PAN in logs; encrypted backup restores successfully |
| AC-20 | Provider/network outage | Safe retry, clear error, no duplicate account or unauthorized session |
| AC-21 | Android and iOS end-to-end tests | Signup, login, profile, recovery and logout work on both |
| AC-22 | Scope regression | No payments, subscriptions, user statuses, approval screens or client web portal |
| AC-23 | Admin lost MFA | Controlled recovery works without unauthorized privilege grant |
| AC-24 | Unauthorized cross-app token | Research/admin endpoints reject incorrect audience |

Release requires passing functional, integration, authorization, security, migration, recovery and agreed performance tests. Resolve critical/high security findings and obtain VB acceptance before deployment.

## 14. Implementation phases

| Phase | Estimated working days |
|---|---:|
| Architecture/database | 1–2 |
| Authentication/OTP/recovery | 2–3 |
| Profile workflows | 2–3 |
| Roles/permissions | 1–2 |
| Super Admin portal | 2–3 |
| VB Admin portal | 2–3 |
| Flutter integration | 2–3 |
| Analytics/reporting | 2–3 |
| Security/audit/privacy | 2–3 |
| Integration testing/deployment | 2–3 |
| **Total indicative effort** | **18–28** |

Estimate carried forward from workflow discussion for one experienced developer using Codex with an existing Flutter app and backend. It is not a delivery commitment; external provider setup, legal review, independent security testing, existing code quality and app store release may add time.

## 15. Open decisions and assumptions

1. "Full name as per plan" interpreted as "full name as per PAN."
2. Mobile OTP required at registration; email verification supported but non-blocking for research access; confirm with VB.
3. Confirm mandatory PAN/DOB collection purpose, age eligibility, retention and privacy notice; decide whether ownership verification is necessary.
4. Confirm four VB administrators' exact personal-field visibility, edit and export permissions; default is least privilege.
5. Confirm support-assisted recovery for lost mobile and secure PAN/DOB correction evidence and responsible staff.
6. Confirm expected user volume, hosting, OTP/email providers, reporting retention and operational targets.
7. Confirm existing Flutter/API integration contract and any legacy account migration requirements. No existing repository or infrastructure has been inspected for this document.
8. Future-app reuse is an architectural capability, not an obligation to deliver additional applications in this release.

## 16. Definition of done

The seven-field registration and two-field login work on Android/iOS; one technical Super Admin and four VB administrators have secure independent access to the common admin portal; profile, analytics, reporting, recovery, privacy and technical support workflows are implemented with backend authorization, redacted audits, tested backups and operational documentation. No excluded business modules are introduced. All acceptance criteria pass or have explicitly documented stakeholder-approved exceptions.


---

## Update: SMTP Email OTP Migration
Active OTP delivery now uses **Nodemailer + SMTP** (`docs/smtp.md`) instead of Fast2SMS. Admin MFA continues to use mandatory **TOTP**.
