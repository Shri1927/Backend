# Local NFO module

This module retrieves real offers from AMFI's public NFO page/detail API and uses the existing Python ingestion, research PostgreSQL database, Fastify API, internal scheduler and Flutter application. The public source contract was verified on 7 December 2026. Synthetic fixtures remain for isolated tests and are excluded from normal app listing, history, search and direct-detail APIs.

Production VPS setup is now documented in [the deployment runbook](../../deploy/README.md).
Production uses a separate `AMFI_NFO_ALLOW_PUBLIC_IMPORT=true` opt-in, verified
database TLS, actual database/user validation and non-owner runtime roles. Local
fixture and public-local flags remain forbidden there. The older local assessment
sections below describe the implementation at that time; they do not override the
current explicit production profile.

## Local targets and safeguards

Research: `127.0.0.1:5432/sif_research_local`; identity: `127.0.0.1:5432/sif_identity_local`; disposable integration tests: `127.0.0.1:5432/sif_nfo_test`. Credentials remain in ignored local environment/private files. `node scripts/nfo-local.mjs ...` checks the active configuration and actual PostgreSQL database, server address and isolation marker before operating. Fixture publication additionally requires a loopback host, the exact approved research/test database name, the expected database comment, development/test mode and explicit fixture opt-in. Database name alone is insufficient.

The local research backend now runs **only `amfi_nfo`** through the existing internal scheduler. Existing NAV/factsheet/benchmark Windows tasks and their timings remain unchanged. `INTERNAL_SCHEDULER_JOBS=amfi_nfo` prevents the internal manager from dispatching those unrelated jobs. No new scheduler implementation or Windows task is introduced.

## Source and normalization contract

`ingestion/amfi_nfo/client.py` defines `NfoSource`, `FixtureNfoSource` and the implemented `AmfiNfoSource`. Local import requires `AMFI_NFO_ALLOW_PUBLIC_LOCAL_IMPORT=true` and a marked isolated database; production uses the separate opt-in described above. The adapter parses the page's actual `self.__next_f.push` JSON listing, requests `GET https://www.amfiindia.com/api/sif-nfo?Scheme_Id=<listed identifier>`, validates the detail identities/all 13 keys, and rechecks the listing before publishing. The endpoint and mappings were read from AMFI's own public page JavaScript, not guessed. Requests use TLS verification, no authentication/cookie bypass, no redirects, bounded sizes/deadlines and bounded 429/5xx retry handling. SID URLs are preserved without downloading PDFs. An unrecognized/broken/empty listing fails safely without unlisting the previous snapshot.

The source-neutral live identity contract is `amfi-scheme-launch-v1`: SIF ID + scheme ID + source launch date. A different launch date produces a retained separate offer, rather than an unsafe merge based on strategy ID alone. This is a conservative local identity strategy; the source's permanent historical offer-episode semantics remain unconfirmed.

AMFI dates map to the explicit API keys `New_Fund_Launch_Date`, `New_Fund_Earliest_Closure_Date`, and `New_Fund_Offer_Closure_Date`, independently. UTC-midnight timestamps normalize to their calendar dates. Its current page JavaScript inconsistently uses the offer-closure key for the earliest-closure row and a missing `NewFundOfferClosureDate` alias for the final row. The importer does not copy that display bug or substitute a missing earliest date; conflicting non-null aliases fail validation. Altiva's 4–18 December 2026 dates were independently corroborated by the AMC/NSE publication.

Known published amount forms `Rs. 10 per Unit` and `Rs.1000000 and in multiples of Re. 1/- thereafter.` are parsed without discarding their text. Their numeric values remain decimal strings; the API's additive `amount_terms` annotation preserves the exact relevant source wording and the Flutter amount field renders it underneath the value. Other unsupported conditions still fail validation. These are terms of the existing amount fields, not additional unrelated financial data.

Fixture JSON version 1 has `schema_version`, `identity_contract: fixture-offer-v1`, `complete`, `verified_empty`, `expected_count`, and `records`. Every record provides a stable `offer_key`, optional synthetic `scheme_id`/`sif_id`, and `fields` containing **exactly all 13 keys**. Use JSON `null` only for an explicitly unavailable field. Absent, empty, unexpected or malformed fields fail validation. Strategy and SIF names are required. Empty enumeration requires both an explicit complete snapshot and `verified_empty: true`; an HTTP success or empty response alone proves nothing.

Business fields: `investment_strategy`, `sif_name`, `investment_objective`, `investment_strategy_type`, `investment_strategy_category`, `launch_date`, `earliest_closure_date`, `offer_closure_date`, `load_details`, `offer_price`, `minimum_subscription_amount`, `website_url`, `scheme_information_document_url`.

Dates support fixture formats `YYYY-MM-DD`, `DD/MM/YYYY`, `DD-MM-YYYY`, `DD Mon YYYY` (English month abbreviations). Invalid calendar dates and contradictory date order fail. Earliest closure is never substituted for confirmed closure. Text is decoded and stripped of markup/scripts while retaining meaningful newlines and the complete objective/load conditions. No summarization or truncation occurs.

Amounts use Python `Decimal`, PostgreSQL `NUMERIC(24,6)`, and API decimal strings. Indian and western comma grouping and `₹`, `INR`, `Rs.` prefixes are supported. Floats, negative/nonfinite values, unsupported precision, overflow and unsupported conditional formats fail. Verified AMFI unit/increment wording is retained and displayed through `amount_terms`. Flutter formats decimal strings directly without conversion to `double`, preserving up to six fractional digits.

Resource fields accept an actual URL string or `{ "href": "actual anchor destination" }`. Relative destinations resolve against the adapter's verified base (fixture base `https://example.com/nfos/`). Schemes other than HTTP/HTTPS, embedded credentials, malformed ports, local/private literal addresses, special-use local hosts and numeric host aliases are rejected. No SID PDF is fetched or parsed. Flutter independently checks links and disables unavailable/unsafe actions. DNS is not resolved during offline normalization; a future live fetch transport must validate resolved addresses and redirects to prevent rebinding. Flutter conservatively disables literal-IP resource links.

All 20 scenarios `NF-T01.json` through `NF-T20.json`, plus `complete.json`, live under `ingestion/amfi_nfo/fixtures/`. Names/identifiers are synthetic and resource URLs use example.com. T10 changes closure, T11 minimum, T12 disappearance, T16 partial, T17 verified empty, T19 identity conflict, T20 simulated network failure.

## Database and publication

Migration `database/migrations/0012_amfi_sif_nfo.sql` adds exactly one business table, `public.sif_nfo_offers`, and extends the existing scheduler constraint. Existing migration files remain unchanged. Registered sources are `LOCAL_NFO_FIXTURE` (isolated testing) and `AMFI_SIF_NFO` (now enabled locally). No additional schema migration was needed for the verified adapter: existing raw/presence metadata retains published monetary terms.

Identity is `(source_code, source_offer_key)`, never a fund name or presumed AMFI scheme identifier. Source scheme/SIF identifiers are optional consistency evidence. Conflicting identities reject the whole snapshot. Reappearance uses the same verified offer key and routing ID. All 13 fields coexist with content hashes, raw/presence metadata, observation/change/listing timestamps and first/last/changed audit foreign keys. Listing/launch/closure and all audit foreign keys have indexes. The backend role has SELECT only; the ingestion role has SELECT/INSERT/UPDATE and identity sequence USAGE, without DELETE/TRUNCATE. RLS is enabled; public/anon/authenticated receive no NFO grants. Re-running local setup preserves these restrictions.

The worker uses one **session-preserving psycopg connection** for an independent PostgreSQL advisory lock named `sifguru:nfo-source-publication:v1`, shared across scheduler scopes/manual invocations within a database. It creates a committed RUNNING audit before retrieval, then validates the complete snapshot. Inserts/updates, observation refresh, unlisting and the SUCCEEDED audit commit in one transaction. Unchanged records refresh observation metadata without changing the business-change timestamp. Failed/partial/malformed snapshots roll back publication; sanitized failure/rejection audit records are committed separately. History is never automatically deleted. A verified empty snapshot unlists existing offers without deleting them.

Lock contention returns exit 75 without publishing. Disabled execution returns exit 2. Other failures return 1. Connection loss/process termination releases the session lock; the next lock owner marks stranded RUNNING audits CANCELLED before starting a new attempt. A hard-killed run can remain RUNNING until the next invocation. The worker checks a monotonic deadline through normalization/publication; the parent dispatcher enforces the hard process timeout.

## Scheduling and monitoring

The existing `InternalScheduler` supports `amfi_nfo` at **01:45, 07:45, 13:45, 19:45 IST**, independent of host timezone. NAV remains every two hours at even IST hours; factsheets remain 11:01:59; benchmarks remain 21:30. The NFO timeout defaults to 300 seconds (configurable 1–300). Existing three-attempt logic retains 5/10-minute retries, durable restart state, scope locking and worker serialization. The independent NFO source lock additionally serializes across scopes.

Defaults in `ingestion/amfi_nfo/.env.example` disable execution/public access/fixtures until explicitly configured. `enable-local-amfi.mjs` activates only the local AMFI job in the main API on port **3000**, scope `local-development`; all other internal jobs remain disabled. `worker-amfi` is the guarded manual real-source refresh. The older `scheduler` command on port 3001 is a fixture-test profile and is not required by the real-data app.

The existing `/api/sync/status` and authenticated operations monitor append the fourth job without portal redesign. Fields include mode, enabled state, last attempt/status, last complete success, next scheduled/retry time, duration, fetched/inserted/updated/unchanged/unlisted/rejected counts and sanitized error codes. A failed attempt does not erase the last complete success. Disabled internal scheduling reports manual-only execution; it does not invent a next scheduled run. An unavailable live adapter cannot report successful ingestion.

## API

`GET /api/nfos`: `page` default 1 (max 1,000,000), `limit` default 20 (max 100), `listed=true|false|all` (default true), optional `search` (max 120 characters), `launch_from`, `launch_to`, `closure_from`, `closure_to` (valid ISO dates, ordered ranges). Closure filters use only confirmed `offer_closure_date`. Search applies to the entire filtered dataset, including strategy/SIF names and published text, before pagination. SQL values are parameterized, with literal `%`/`_` escaped. Order: launch date descending, NULLS LAST, routing ID descending. Count and page are read in the same statement snapshot.

Response: `{ "success": true, "data": [offer...], "pagination": { "page":1,"limit":20,"total":4,"totalPages":1 } }`.

`GET /api/nfos/:id`: positive PostgreSQL bigint string (up to 9223372036854775807); historical records remain retrievable. Response `{ "success":true,"data":offer }`.

Each public offer contains string `id`, the 13 business fields, `is_listed`, provenance `source: {synthetic,label}` and additive `amount_terms` annotations for the existing monetary fields. Dates are ISO strings; amounts are exact decimal strings; explicit nulls are retained. Only validated published amount wording is exposed, never the full raw extraction payload, offer key, hash, audit metadata or credentials. Normal APIs always exclude fixture records, including direct fixture IDs (404). Errors use the existing `{success:false,error:{code,message}}` envelope: 400 invalid query/ID, 404 unknown ID, 503 database unavailable. API requests read synchronized PostgreSQL records and never contact AMFI.

## Flutter

The existing Explore filter/control area links to `/nfos`; `/nfos/:id` displays grouped strategy, three independent dates, subscription, full objective/load and resources. Existing five tabs and GoRouter authentication/demo rules are retained. Dedicated Riverpod providers reuse the existing configured HTTP client. The list supports server-side search, listing/history/all filters, date ranges, page navigation, refresh/loading/empty/error/retry states. Source labels distinguish local synthetic records from authorized AMFI records. Resource actions pass exactly the returned URI to the existing `url_launcher` integration; no URL is inferred.

## Exact Windows commands

For the current real-data local configuration:

```powershell
node scripts/enable-local-amfi.mjs
./scripts/restart-local-research.ps1
node scripts/nfo-local.mjs worker-amfi # optional manual refresh; shares the independent lock
node scripts/verify-local-amfi.mjs
```

The scheduler automatically uses the public AMFI adapter at 01:45, 07:45, 13:45 and 19:45 IST. Latest verified responses/audit counters are saved in ignored `.local/amfi-nfo-inspection/verification.json`. Normal APIs do not expose fixtures even if a test worker previously inserted them. `registerNfoRoutes(..., true)` is reserved for an explicitly isolated fixture test server; the application never passes that override. Older fixture-only end-to-end reports/scripts describe the earlier testing stage, not the active AMFI configuration.

Run from the repository root in PowerShell. The current PostgreSQL Windows service is `postgresql-x64-18`; if already running, leave it running. Starting it requires the usual Windows service privilege.

```powershell
Get-Service postgresql-x64-18
Start-Service postgresql-x64-18 # only if stopped, elevated PowerShell
node scripts/setup-local.mjs
node scripts/nfo-local.mjs migrate
node scripts/nfo-local.mjs prepare-test
node scripts/nfo-local.mjs test-migrate
./scripts/start-local.ps1 -Preview
# Research alone (foreground):
Push-Location Backend
npm run dev
Pop-Location
# Actual fixture worker (normal local API may remain running):
node scripts/nfo-local.mjs worker
node scripts/nfo-local.mjs worker Schedular/ingestion/amfi_nfo/fixtures/NF-T10.json
# Dedicated NFO-only profile of the existing internal scheduler, port 3001:
node scripts/nfo-local.mjs scheduler
# Stop that foreground profile with Ctrl+C; normal services remain on 3000/4000/5173.
node scripts/nfo-local.mjs nfo-tests
node scripts/nfo-local.mjs python-tests
node scripts/nfo-local.mjs backend-nfo-tests
Push-Location Backend
npm test
npx vitest run
npm run build
Pop-Location
node scripts/nfo-e2e.mjs
# Optional isolated CLIENT fixture for actual browser sign-in; never sends OTP/messages:
node scripts/seed-local-nfo-user.mjs
# Credentials are private in .local/nfo-ui-credentials.json; not in source control.
./Frontend/tool/run_local.ps1 -Device chrome
```

`prepare-test` creates a marked disposable test database and clones only local public-schema data, or retains an already initialized test database. It never resets an existing populated database. Integration test cleanup is restricted to this marked disposable test database; development offer history is retained. The baseline-clone dump and machine-readable/log evidence are ignored in `.local/nfo-evidence/`. `nfo-e2e.mjs` exercises actual workers and HTTP responses and leaves three listed/four retained synthetic offers for UI verification.

This machine's `flutter.bat` stalls in the existing SDK wrapper. The installed Flutter tool snapshot works for tests/analyze/web builds. Use the same explicit snapshot invocation as the existing local tools:

```powershell
Push-Location Frontend
$localDart = 'C:/flutter/bin/cache/dart-sdk/bin/dart.exe'
$localFlutterTool = 'C:/flutter/bin/cache/flutter_tools.snapshot'
$localFlutterPackages = '--packages=C:/flutter/packages/flutter_tools/.dart_tool/package_config.json'
& $localDart $localFlutterPackages $localFlutterTool test --no-pub --concurrency=2 --reporter expanded
& $localDart $localFlutterPackages $localFlutterTool analyze --no-pub
./tool/build_local_preview.ps1
& $localDart $localFlutterPackages $localFlutterTool build apk --debug --no-pub --dart-define-from-file=config/development.json
Pop-Location
./scripts/start-local.ps1 -Preview
./scripts/stop-local.ps1
```

SDK paths above match this machine; substitute an installed SDK path elsewhere. Builds require SDK cache write access. Android development defaults target the emulator host `10.0.2.2`; web/desktop use `127.0.0.1`. The debug APK command does not change release signing or production origins. The stop script stops only owned local services; it leaves PostgreSQL, Redis and existing Windows tasks intact. Stop the separately started foreground NFO profile with Ctrl+C.

## Recorded verification and artifacts

Current real-source verification (7 December 2026): the public adapter imported five AMFI offers, a second actual scheduler run completed successfully with the same five unchanged, and normal API listing/detail/search checks confirmed zero fixture records. The updated USB phone APK is v1.1.2 build 8; an HTTP request made from the phone over ADB reverse returned all five AMFI records. The additive amount-term UI is covered by tests. Results: 50 Python NFO tests, 16 API/scheduler tests, 237 full Flutter tests; Flutter analyze, backend build, web build and USB release build pass. Actual API responses/audits are recorded in `.local/amfi-nfo-inspection/verification.json`, phone responses in `phone-nfos.json`, and source inspection HTML/JSON/JavaScript in the same ignored directory.

The paragraphs and older HTML report below record the **earlier fixture-only implementation stage**. Their live-source blocker has since been resolved for public local extraction; their production/screenshot limitations remain historical evidence and are not a claim that the current adapter is still a stub.

The full implementation evidence is in `assessment-reports/amfi-nfo-local-implementation.html`, with actual response bodies and counters in `assessment-reports/amfi-nfo-local-evidence.json`. The 76 dedicated NFO tests pass (36 Python, 15 backend/scheduler, 25 Flutter). The final full Flutter suite passes 236 tests and analyze reports no issues. The identity backend passes 84 tests; real local login/profile/refresh/logout requests return 200/200/200/204. The research TypeScript build, development web build and development debug APK build pass. APK: `Frontend/build/app/outputs/flutter-apk/app-debug.apk`.

Existing Python/backend regression failures are documented separately in the report, including old catalogue-size assumptions affected by the existing local NAV task's 16:00 IST refresh. They were not suppressed or rewritten. All core NFO end-to-end assertions pass against actual HTTP responses and stored PostgreSQL rows.

Actual running-browser screenshots remain unverified: the browser access host was unavailable, and Windows Computer Use stopped because it could not verify the current browser URL. No screenshots were fabricated or replaced with generated mockups. The report therefore retains **PARTIALLY IMPLEMENTED — TECHNICAL BLOCKERS REMAIN** for the requested overall deliverable despite the working local module. The synthetic CLIENT seed supports future manual UI verification through the normal sign-in flow; its credentials remain ignored/private.

## Remaining live activation requirements

Public local extraction is now verified for the listing, detail GET, all 13 fields, current website/SID destinations and complete current enumeration. This does not establish production redistribution authorization or permanent historical-ID semantics. Production/shared database import remains blocked. Before production activation, separately establish authorization, historical offer identity, valid empty-list semantics, deployment/database identity, least-privilege roles, scheduler persistence, network/redirect behavior and monitoring. No synthetic records should be published to shared/production databases.

## Rollback

To stop local AMFI scheduling, set `AMFI_NFO_SYNC_ENABLED=false`, `AMFI_NFO_ALLOW_PUBLIC_LOCAL_IMPORT=false`, `AMFI_NFO_ALLOW_LOCAL_FIXTURES=false`, `INTERNAL_SCHEDULERS_ENABLED=false`, then restart only the local research service. Keep migration 0012 and retained offer/audit data; the additive table and disabled job do not affect existing fund APIs. Revert only NFO application files/imports/routes after preserving unrelated uncommitted changes. Never edit an applied migration/checksum or automatically delete historical offers. Any future schema removal requires a separately reviewed forward migration and backup. No production rollback/deployment is part of this task.
