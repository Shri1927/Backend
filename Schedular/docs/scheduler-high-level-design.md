# Scheduler high-level design and production review

**Review date:** 20 November 2026, Asia/Kolkata. **Status:** review draft; proposed targets and changes require owner acceptance. **Scope:** documentation and the existing scheduler visual only.

This design describes the working tree inspected on the review date, not a certification of a live deployment. The repository has substantial pre-existing uncommitted changes; `HEAD` alone does not identify the reviewed implementation. No application, database, task, credential, deployment, or infrastructure change was made for this review.

**Evidence labels:** **Implemented** means directly supported by the cited source. **Proposed** means a recommendation or acceptance target, not an available feature. **Assumption** means information needed to finish the operational contract. **Historical evidence** is dated repository material, not a current measurement.

The existing interactive visual is [scheduler-high-level-design.canvas.tsx](<C:/Users/shris/.cursor/projects/c-Users-shris-Aikyam-Projects-Mutual-Fund-Guru-Vinayak-Bhosale-SIF-Project/canvases/scheduler-high-level-design.canvas.tsx>). This document supplies its detailed engineering contract. No scheduler-specific Markdown HLD or previous assessment was found in the repository. The existing canvas and supplied architecture image are the baseline; the older platform PDF in `Backend/docs/reference/` contains superseded technology and scheduling proposals and is not evidence of current behavior.

## 1. Purpose, outcomes, and boundaries

The scheduler keeps the SIF application's source data and selected calculated results current. The logical `nav` job checks TIGZIG metadata, daily NAV history, quarterly AAUM, and a CSV preserving provider timestamps, reconciles fund identities, and then calculates scheme returns and volatility. The `factsheets` job discovers publisher PDFs, extracts supported fields, and loads strategy reports, holdings, allocations, managers, AUM, and other published information into PostgreSQL. [S04–S11]

Flutter users depend on this data for fund exploration, comparisons, NAV history, performance, portfolio composition, and sync status. Operators depend on status and audit data to distinguish publisher problems from execution failures. Delayed data makes comparisons stale; incomplete reports can omit a fund or field; incorrect identity, reporting month, units, or plan selection can produce misleading financial results even when every process exits successfully. Scheduler success is therefore only one dimension of service quality. [S12, S13]

**Boundary:** timer eligibility, worker lifecycle, source discovery and validation, relational publication, metrics, monitoring, and recovery. The source publishers and managed database are dependencies. The frontend consumes API responses; it does not trigger these scheduled ingestion jobs or connect to PostgreSQL directly. Cloud scheduling uses the existing API service. [S01, S04, S12]

**Non-goals:** trading or advice, guaranteeing publisher publication times, fabricating missing values, retaining every missed schedule occurrence, exactly-once execution, adding queues or new services without evidence, benchmark maintenance automation, and changing financial calculation methodology. The scheduled router does not invoke the separate official-benchmark refresh scripts. [S04]

## 2. Requirements, proposed targets, and assumptions

No approved business SLO, budget, peak workload, backup policy, or notification roster was supplied. The following separates code behavior from candidate operating objectives. Targets are deliberately testable and remain **Proposed** until product, data, and operations owners accept them.

| ID / requirement | Implemented or verified | Proposed acceptance target / qualification |
| --- | --- | --- |
| R1 Source-check frequency | NAV at every even IST hour; factsheets daily 11:01:59 IST. These are eligibility slots, not guaranteed start times. | Retain these frequencies initially. Record every execution's slot and actual delay; investigate missing checks rather than adding polling. |
| R2 Processing delay | Timer checks once per second only while idle; a busy worker blocks the other internal job in the same scope. No start-lag SLO exists. | With healthy dependencies, start within 60 seconds when idle; when contended, within 2 minutes after the active worker ends. Measure a separate slot-to-start objective of 45 minutes for NAV and 95 minutes for factsheets. |
| R3 Completion window | Hard subprocess limits: NAV 90 minutes, factsheets 40 minutes, startup preflight 30 seconds. | First-attempt p95 duration: NAV <=30 minutes, factsheets <=20 minutes. Without retry, slot-to-finish <=135 minutes NAV / <=135 minutes factsheets under one competing worker. These are validation gates, not promises for failed runs. |
| R4 Source-to-app delay | Source checks compare committed hashes; downstream metrics run separately. | Under normal measured p95 durations and one competing factsheet run: NAV publication-to-metrics <=175 minutes = 120 polling + 20 contention + 30 work + 5 margin. Factsheet publication-to-database <=26 hours assumes <=24-hour polling + <=95-minute start lag + <=20-minute work + margin. Source release time must be observable to measure either. |
| R5 Freshness | Monitor uses check age: NAV 180 minutes; factsheets 26 hours. Source manifest stale threshold defaults to 1,440 minutes. None is a per-scheme content SLA. | Warn on those existing check-age limits. Add per-scheme NAV-date lag against an agreed trading calendar; add reporting-month age and listing verification per factsheet. Data owner must approve holiday and publisher grace rules before paging on content age. |
| R6 Availability | Scheduler shares API startup, host, CPU, memory, and database. Heartbeat is not an execution guarantee. | Candidate monthly ability-to-check availability >=99.5%, excluding explicitly recorded publisher unavailability, with API availability reported separately. Requires independent polling and an approved definition of eligible checks. |
| R7 Recovery | Latest job state survives application restart in PostgreSQL; retries are capped; historical slots coalesce. | Process-restart RTO <=10 minutes after host/database recovery if attempts remain. Attempt-exhausted cases: operator acknowledgement <=30 minutes and repair/recheck <=4 hours. These require staffing. Database-loss RPO <=24 hours / RTO <=4 hours are provisional targets pending backup and restore proof. |
| R8 Integrity | NAV conditional UPSERTs, source checksums, row validation, transactional source checkpoints; factsheet source hash checks and per-report savepoints. | No false checkpoint advancement, no silent invalid-to-zero conversion, no unreviewed fund identity guess; verify per-scheme completeness and metrics/source agreement before declaring recovery. Partial accepted publication must remain visibly degraded. |
| R9 Resource / cost | One heavy internal worker per scope; API pool default 5, scheduler pool 2; cloud factsheet publisher concurrency defaults to 1. No plan or budget is fixed in `render.yaml`. | Keep one API service and PostgreSQL initially. Proposed benchmark envelope: 1 CPU / 2 GiB, p95 combined memory <70% of limit, no OOM, disk <70%, connections <70% of the approved usable limit, API p95 latency degradation <20% against baseline. Account owner must approve capacity/cost; no price or budget is assumed. |

Sources: [S01–S04, S07, S10, S14–S17]. The R2/R3 contention bounds assume a single replica actively executing under a healthy shared lock, no repeated failures, and promptly enforced child deadlines. They do not hold through outages, lock loss, retries, or multiple scheduler scopes. R4 uses candidate normal durations, not the hard timeout envelope.

**Assumptions / decisions needed:** one intended production writer scope and scheduling owner; an always-running service; accurate host and database clocks; session-affine database connections for session locks and temporary tables; publishers remain re-fetchable; current registry is the expected coverage denominator; relational data is the serving authority; exact PDF retention is not yet a business requirement. Verify each before production acceptance. If reproducibility of historical PDFs is required, ephemeral files are insufficient.

## 3. Current context, deployment, and data flow

### 3.1 System context

```mermaid
flowchart LR
  U[Application users] --> F[Flutter application]
  O[Operators] --> M[Read-only status and private audit tools]
  F -->|HTTPS data and sync status| A[Fastify SIF API]
  M --> A
  T[TIGZIG publisher] -->|Manifest / Parquet / timestamp CSV| P[SIF scheduled pipelines]
  C[Configured AMC and approved source URLs] -->|Listings and PDFs| P
  A -->|Lifecycle starts coordinator| P
  P -->|Source / reports / metrics / audit| D[(One Supabase PostgreSQL database)]
  D -->|Stored domain data and state| A
```

### 3.2 Component and deployment view

The existing [architecture diagram (PNG)](diagrams/scheduler-architecture.png) and [editable SVG](diagrams/scheduler-architecture.svg) show the implemented cloud path. Their startup band separates initialization from recurring scheduling; the lock-lifetime strip separates global NAV exclusion from scoped coordinator exclusion. Proposed hardening remains in the later recommendation sections.

```mermaid
flowchart TB
  F[Flutter clients] -->|HTTPS| API
  subgraph HOST[One Render Docker service - shared CPU / memory / startup / deployment]
    INIT[Configuration and database validation]
    PRE[Python dependencies / browser / required Linux OCR checks]
    REG[Register missing job rows]
    LISTEN[HTTP listen]
    TICK[Start scheduler ticks and heartbeat]
    INIT -.-> PRE -.-> REG -.-> LISTEN -.-> TICK
    API[Fastify - API reader pool: default max 5]
    CO[InternalScheduler - Coordinator writer pool: max 2]
    LISTEN -.-> API
    TICK -.-> CO
    CO -.->|one Python subprocess per tick per scope| ROUTE[run_server_job.py]
    ROUTE -.-> NAV[NAV source-ingestion phase]
    NAV -.->|release global TIGZIG lock before launch| MET[Node metrics child - own database pool]
    ROUTE -.-> FACT[Discovery / PDF extraction]
    FACT -->|publish under local OS output lock| FS[Local PDFs / JSON / coverage - per-file atomicity]
    FS -->|loader reads after discovery - no output lock| LOAD[Factsheet loader - additional DB connection]
  end
  subgraph POSTGRES[One Supabase PostgreSQL database]
    STATE[sif_scheduler_jobs - Latest attempt row per job per scope]
    CL[Scoped coordinator session advisory lock]
    GL[Global TIGZIG ingestion session advisory lock]
    TL[Factsheet loader transaction advisory lock]
    DOMAIN[Source / reports / metrics / pipeline audits - no PDF bytes]
  end
  REG -.->|insert missing rows only| STATE
  CO -.->|read / update / heartbeat - C4 completion| STATE
  CO -.->|acquire before due selection / release after C4| CL
  NAV -.->|acquire / release around source ingestion only| GL
  NAV -->|C2 source commit| DOMAIN
  MET -->|C3 metrics commit - separate transaction| DOMAIN
  LOAD -.->|held through loader transaction| TL
  LOAD -->|report-load commit - PARTIAL accepted| DOMAIN
  DOMAIN -->|SQL reads| API
  FS -->|Sanitized coverage read after worker exit| CO
  TIG[External TIGZIG datasets] --> NAV
  AMC[External official AMC websites / PDFs] --> FACT
```

Dashed arrows show control/lifecycle/coordination; solid arrows show data movement and commits. The coordinator and API are in one Node process; Python and metrics are child processes, not separately deployed workers. Advisory locks and persisted rows belong to PostgreSQL, not the coordinator's memory. The coordinator acquires/releases locks and reads/updates rows over its writer connections. Local `.automation.lock` is an OS filesystem lock, not a PostgreSQL advisory lock. [S01–S05, S10–S11, S14]

**Pool limits:** the API label is **“API reader pool: default max 5.”** The coordinator label is **“Coordinator writer pool: max 2.”** Python workers open additional connections, and the Node metrics child creates its own pool. These are **per-pool limits, not a total database connection budget**; account for worker sessions, metrics, replicas, manual work and rollout overlap separately. [S02, S05, S10, S12, S22]

**Lock lifetimes and current state:** the global TIGZIG lock covers the NAV source-ingestion phase, including its inner retries, and is released before Node metrics runs. The scoped coordinator lock remains held throughout the Python worker, its metrics child, and the scheduler completion update. Under intact cooperative session locking, this permits one active internal heavy worker per scope; it does not serialize all scopes or manual execution modes. `sif_scheduler_jobs` stores the **Latest attempt row per job per scope**, not a complete execution history. `run_token` guards scheduler completion updates only. Lock-loss caveats remain in section 6. [S02–S05, S14]

**Startup:** configuration/database validation → Python dependency, browser and required OCR checks → register missing job rows → HTTP listen → scheduler ticks and heartbeat. In the Render/Linux path the OCR preflight checks for Tesseract. Scheduler initialization failure prevents API startup when internal scheduling is enabled. [S01, S02, S04, S16]

**Timing/recovery:** NAV every 2 hours, IST; factsheets daily at 11:01:59 IST. The coordinator permits up to 3 attempts per slot, retrying 5 minutes after first failure and 10 minutes after the next failure. Missed slots coalesce into the latest applicable source check; a new slot resets attempts. This outer policy is separate from NAV worker internal retries. NAV's 90-minute deadline includes metrics; factsheets have a 40-minute deadline. [S02–S05, S07]

PostgreSQL scheduler state and domain data are logical groups in the **same** database. Source import, metrics and scheduler completion have separate commit boundaries; a `PARTIAL` factsheet load can count as scheduler success. The loader does not store PDF bytes. Filesystem writes provide per-file atomicity, not atomic publication of an entire generation. No persistent disk is declared in `render.yaml`; live deployment storage has not been verified. [S02, S04, S10–S11, S14–S16]

**NAV flow:** acquire global ingestion lock, optionally mark abandoned NAV audits interrupted, fetch manifest, compare three Parquet hashes and the timestamp CSV hash against committed evidence. Unchanged input skips preparation/import but reconciles catalogue and records a successful unchanged audit. Changed input is downloaded and hash/size checked, typed and validated, COPY-staged, classified by business key, then conditionally merged. Source writes, affected analytics, catalogue, rejection rows, successful audit completion, and checkpoints share a transaction. Raw snapshot omissions do not automatically delete historical NAV/AAUM. After `run_sync_job` returns and releases its lock, the router always runs Node scheme metrics, including for unchanged input. [S04–S08]

**Factsheet flow:** configured profiles discover newest retrievable editions using requests or a browser. Requests enforce configured HTTPS prefixes, redirect validation, size limits, and timeouts. Supported adapters and OCR extract fields. SHA and extractor version allow extraction reuse; prior valid schemes may be retained after failed discovery or extraction. Per-file publication uses atomic replacement under an output-directory OS lock, but the set of files is not a generation-level atomic snapshot. The loader checks source PDF hashes, synchronizes identities, replaces report children within savepoints, and commits good reports plus rejections together. The cloud router accepts `SUCCEEDED` **or `PARTIAL`**, provided the discovery report had at least one extracted scheme. It does not require complete coverage. [S04, S09–S11]

**Serving:** NAV tables and canonical mappings feed NAV history, ticker, comparisons, and analytical reads; persisted return/risk caches serve `/api/performance` and `/api/performance/:schemeId`. Factsheet report tables and latest-report selection feed fund details and allocation APIs. `/api/sync/status` returns sanitized monitoring data; the Flutter sync screen consumes it. Source import can therefore be visible through NAV APIs before cached metrics catch up, and a factsheet load can expose a mix of new successful reports and previous good reports for rejected schemes. No system-wide snapshot version is exposed across these endpoints. [S12, S13]

### 3.3 Four scheduling modes that must not be conflated

| Mode | Actual trigger and work | Important differences |
| --- | --- | --- |
| Cloud internal | Fastify starts 1-second coordinator; two logical jobs; router loads both pipelines into DB and runs NAV metrics. | Durable scoped outer attempts, 5/10-minute retry, 90/40-minute child deadlines. Requires API process and worker runtime. |
| Windows tasks | `SIF NAV Sync` invokes `scripts/run_nav_sync.py`; `SIF Factsheet Monitor` invokes `SIF/monitor.py --once`. Daily triggers carry `+05:30`; NAV has 12 triggers. | Interactive limited user, wake/start-when-available, `IgnoreNew` per task; limits 110 minutes NAV / 30 minutes factsheets. NAV invokes metrics; factsheet task publishes local files **without DB load**. Windows NAV wrapper does not reject a returned `skipped` result before metrics. |
| Standalone NAV | `python -m ingestion.tigzig.worker scheduler` uses APScheduler with 12 default cron jobs in Asia/Kolkata, one executor thread, per-job `max_instances=1`, coalesce, default 3,600-second misfire grace. | Default immediate startup recovery; in-memory schedules, not cloud durable slot rows; invokes ingestion only, not the router's Node metrics stage. Per-job coalescing across distinct registrations is not cloud latest-slot coalescing. |
| Factsheet watch | `python -m factsheetDataIngestion.monitor --watch` or `SIF/monitor.py --watch` repeats extraction; default sleep 3,600 seconds **after** cycle completion. | No cloud outer attempts or wall-clock daily schedule. Packaged monitor supports publisher concurrency 1–4 (default 4 outside cloud); SIF monitor fixes 4. Separately, `python -m factsheetDataIngestion scheduler` loops identity/discovery/load but its CLI currently defaults to offline and no-browser; `store_true` flags cannot turn those defaults off. Its catch/log path and return value are not reliable success evidence. |

The installed Windows daily task passes `--once`, not `--watch`. These modes have different files, defaults, failure behavior, and monitoring. Cloud `TIGZIG_SCHEDULE_INTERVAL_HOURS` does **not** change TypeScript slots. Use one scheduling owner per production pipeline; database locks alone do not make coexistence equivalent to one scheduler. [S07, S09–S11, S18–S20]

## 4. Scheduling and execution semantics

### 4.1 Time, startup, and eligibility

**Implemented:** `scheduledSlot` takes host UTC epoch time and applies fixed UTC+05:30 calendar arithmetic. NAV slots are 00:00, 02:00, ..., 22:00 IST. Factsheet slot is 11:01:59 IST (05:31:59 UTC). `next=true` returns strictly the next occurrence, including at an exact boundary. Phone timezone, process `TZ`, server region, and the previous UTC date do not determine the slot. PostgreSQL records `TIMESTAMPTZ`; starts and heartbeats use database clock, while eligibility and most finish/retry times use the Node clock. Clock skew can distort delay and freshness. [S02, S03, S17]

Before HTTP listen: verify the API database, register routes, run Python `--check` (imports, environment, browser launch, and Linux Tesseract presence), and insert missing job rows. Existing rows, including disabled rows and attempt counts, are preserved. Failure in scheduler initialization prevents the API from becoming ready. After listen: tick immediately, then every second when no tick is active. A fresh row has no `scheduled_for`, so the first tick executes the **latest past slot immediately**, even though initial `next_run_at` was inserted as a future time. At 09:00 IST that means NAV 08:00 and factsheets yesterday 11:01:59; the older factsheet slot is considered first. [S01–S04]

### 4.2 Due algorithm and ordering

1. Hold one dedicated coordinator database session and try the scoped advisory lock. A contender returns without a worker or an attempt update.
2. Read all rows for the scope, NAV first. Filter `enabled=false`. Derive latest slot from **current time**, not `next_run_at`.
3. If no recorded slot or recorded slot is older than latest slot: eligible at attempt 1, irrespective of prior success, failure, retry deadline, or exhaustion. Missed historical slots collapse to this latest slot.
4. For the same slot: succeeded, future recorded slot, or attempts >=3 means no work. Otherwise wait for `retry_at` if it is in the future, then increment attempts. A stranded `running` row with attempts remaining is immediately eligible when a new owner acquires the lock; no stale-heartbeat wait is required.
5. Sort eligible candidates by derived slot timestamp, oldest first. Equal timestamps retain the input's NAV-first order. Start only the first candidate, await its entire worker, persist completion, and break. Release lock and re-evaluate on a later tick. This is not a persisted FIFO or a queue of every occurrence. [S02, S03]

`scheduled_for` identifies intended work; `started_at` is actual start. If NAV starts at 10:59 IST and runs until 12:10, the 11:01:59 factsheet job remains eligible and starts around 12:10 after fresh selection. Its slot remains 11:01:59. NAV's latest slot becomes 12:00; it is selected after the older factsheet slot, unless that job is disabled/ineligible. The monitor may show `queued` during the wait, but there is no database queue entry for that wait. `next_run_at` is display/retry guidance and is not the eligibility gate. [S02, S03, S17]

### 4.3 Retries, interruption, and delivery

Outer attempts per slot: initial 1, then wait 5 minutes from failure finish, then 10 minutes from the next failure finish; attempt 3 has no further retry. No outer jitter. A new normal slot supersedes the older failed slot and resets attempt to 1 even when its retry was pending. For NAV, a 90-minute failed first run plus 5-minute wait and another long run can cross the next two-hour slot; “three attempts per slot” is a ceiling, not a promise that three attempts occur. Re-enabling a row retains its history; latest-slot coalescing still applies. Changing `enabled` during a running tick does not cancel the active child or change the already-read row. [S02, S03]

NAV ingestion adds an inner retry loop: default initial attempt plus 3 retries, delays 30/60/120 seconds plus 0–15 seconds jitter, with configured cap applied before jitter. Downloads add their own retries. A cloud slot can launch up to 3 workers and nominally 12 inner ingestion attempts if time permits, with more than 12 network requests. The 90-minute outer deadline includes inner preparation and backoff. Lock contention inside NAV returns `skipped`; the cloud router rejects that result and outer-retries, while standalone worker CLI / Windows wrapper behavior differs. [S04, S05, S07, S08, S18]

Timeout kills the child and resolves code 124; scheduler abort resolves 130; spawn failure resolves 127; other failure defaults to nonzero. On Linux, a detached process group allows killing Python, Chromium, and metrics descendants. Windows kills the direct child only; descendant cleanup is not proven. Normal SIGINT/SIGTERM closes Fastify, aborts active worker, awaits the active tick, then closes pools. Forced host death may prevent the final state write. [S02, S16]

**Delivery guarantee:** best-effort repeated current-source execution with durable latest state, bounded retries, and coalescing. It is neither exactly-once execution nor guaranteed at-least-once delivery of every historical slot. Successful same-slot state suppresses repeats; crashes after data commit but before scheduler success can repeat work. Conditional writes reduce duplicate mutations; they do not provide an end-to-end exactly-once transaction or immutable source version across stages. An attempt-3 crash can leave persisted `running` until the next normal slot. No dead-letter queue or resume-stage checkpoint exists. [S02–S08]

## 5. State, persistence, and transaction boundaries

```mermaid
stateDiagram-v2
  [*] --> not_run: row registration
  not_run --> running: enabled and latest slot eligible / attempt 1
  running --> succeeded: exit 0 and completion saved
  running --> failed: nonzero exit including timeout
  running --> interrupted: exit 130 and completion saved
  failed --> running: same-slot retry due and attempts below 3
  interrupted --> running: same-slot retry due and attempts below 3
  running --> running: restart after lock release / attempts below 3
  succeeded --> running: new latest slot / attempt 1
  failed --> running: new latest slot / attempt 1
  interrupted --> running: new latest slot / attempt 1
  note right of running
    Abrupt death may leave running persisted.
    Attempt 3 waits for a new slot.
    enabled is an orthogonal boolean.
  end note
```

| State or record | Writer / boundary | Durability and limits |
| --- | --- | --- |
| `sif_scheduler_jobs` keyed by `(scope,job_id)` | Coordinator inserts missing rows; independently commits start and completion updates. Includes enabled, state, slot, attempts 0–3, run token, times, exit/error, heartbeat, snapshot. | Latest attempt only; no append-only coordinator history. Survives application and local disk loss if DB survives. |
| `run_token` UUID | New token on every start; completion `UPDATE` checks token. | Prevents an obsolete attempt overwriting a newer scheduler row. Not passed to workers; does not fence domain writes, files, metrics, or a lost-lock process. Completion affected-row count is not checked. |
| `tigzig_sync_runs`, `tigzig_sync_file_versions`, rejections | A running audit is created separately before staging. Source mutation + affected analytics + catalogue + rejection insert + successful audit + checkpoints commit together. Failure audit is attempted after rollback. | Audit survives if separately committed; DB failure can leave `running`. Recovery marks all running NAV audits interrupted while holding the ingestion lock. CSV committed hash is in the successful import's `files_processed`, not a fourth checkpoint row. |
| Unchanged NAV check | Catalogue reconciliation transaction, then a separate terminal audit. | No bulk source import. A successful check does not imply content changed, and this path does not refresh every dataset checkpoint timestamp. Inspect run audit for check age. |
| Scheme return/risk caches | Read NAV series, compute in memory, then persist available schemes together in a distinct transaction under metrics lock. | Return and risk writes are atomic together; independent of source import and coordinator completion. Per-scheme computation errors can leave other schemes committed while CLI exits nonzero. |
| `sif_ingestion_runs/files/rejections`, documents/reports/children | One outer loader transaction contains identity sync, run creation, per-report savepoints, rejection records, finish. | Good reports commit with `PARTIAL`; rejected report reload preserves its prior children. Fatal DB error rolls back the whole load, including its audit; no durable failed audit is guaranteed for that case. |
| PDFs, extracted JSON, source state, manifest, coverage | Discovery writes files before DB load under local OS lock. `atomic_write` replaces individual files. | No disk specified in blueprint; working files and historical PDF bytes have no cross-redeploy guarantee. Old normalized reports, raw JSON/page evidence and provenance can remain in DB; document paths do not restore PDF bytes. There is no verified full PDF archive in the active cloud monitor. |
| Factsheet `data_snapshot` | Coordinator reads coverage/state/manifest after worker exit, including failure; retains prior snapshot if the new read has no `lastCheckedAt`. | Sanitized extraction snapshot survives file loss, but can be older, can describe a failed load's extraction, and is not proof of DB report completeness. |

**Derived monitor states:** `disabled` comes from enabled flag; `queued` from overdue `next_run_at` (>2 seconds) only when persisted state is `succeeded` or `not_run`; `unavailable` from missing row or heartbeat >2 minutes; `interrupted` projects to `failed`. `missing` is used for Windows task absence. Retry time, queued status, and unavailable are not persisted scheduler states. A failed waiting retry is not shown as queued. [S02, S05–S06, S10, S14, S17]

### 5.1 Sequence and commit gaps

```mermaid
sequenceDiagram
  participant C as Coordinator
  participant D as PostgreSQL
  participant P as Python NAV
  participant N as Node metrics
  participant A as API readers
  C->>D: Acquire scoped session lock; read due state
  C->>D: Commit running + slot + attempt + token (C1)
  C->>P: Spawn nav (no run token propagation)
  P->>D: Acquire global NAV session lock on separate connection
  P->>D: Create running ingestion audit
  P->>P: Manifest / verify / validate / stage
  P->>D: Commit source + analytics + catalogue + audit + hashes (C2)
  D-->>A: New source can now be read
  P->>D: Release NAV session lock
  P->>N: Calculate scheme metrics
  N->>D: Commit return and risk results (C3)
  P-->>C: Exit 0
  C->>D: Token-guarded succeeded update (C4)
  C->>D: Release scoped coordinator lock
  Note over C,D: Failure between C2 / C3 / C4 repeats some work on recovery
```

There is no cross-stage transaction. Metrics read their own database snapshot, so another source importer can publish after C2 and before metrics read. Normal metrics write serialization does not bind calculations to C2's manifest version. Proposed: record source fingerprint and stage/run correlation, prove monotonic publication under overlapping computation, and make downstream freshness independently visible before considering a durable resume mechanism. [S04–S06, S12]

## 6. Concurrency, lock scope, and consistency

| Lock | Scope / owner / lifetime | Failure behavior / work it does not protect |
| --- | --- | --- |
| Coordinator | Session advisory key pair `hashtext('sif-internal-scheduler'),hashtext(scope)` on one checked-out scheduler client. Held across due selection, state writes, entire child, completion; released in `finally` or session end. | Same database + scope excludes other internal workers. Different scopes, Windows tasks, CLI imports, and factsheet monitors do not take it. Client error aborts active child, but detection/termination are not instantaneous and no domain fencing exists. |
| NAV ingestion | One bigint derived from SHA-256 of `VB-SIF:TIGZIG:INGESTION`; separate Python session. Held across preparation, inner retries/backoff, import, then released on `run_sync_job` return. | Cooperative wrapper users exclude each other across hosts/scopes. Import uses another connection; lock-connection loss has no explicit watchdog to stop that import. Metrics run after release. Direct `ingestion.tigzig.sync` / importer entry points bypass this wrapper lock. |
| Factsheet loader | Transaction advisory lock `hashtextextended('VB-SIF:FACTSHEETS',0)` on loader connection; waits at load entry, then held through identities, all reports/savepoints, audit, outer commit/rollback. | Serializes participating DB loaders, not discovery or file publication, NAV catalogue sync, separate identity commands, or metrics. Lock wait is subject to configured statement timeout and outer deadline. |
| Filesystem | `.automation.lock`, nonblocking OS byte lock on Windows / flock on Linux, held through one monitor discovery/publish cycle. Released when stream/process closes. | Coordinates the same directory on the same cooperating filesystem. Separate replica disks or output paths do not share it. Loader reads after discovery releases it and does not acquire it; a second monitor may rewrite inputs while a load reads. Deleting the lock file is not a valid unlock procedure. |

There is also a **metrics transaction lock** (`hashtext('sif-scheme-performance-v1')`) with local lock timeout 5 seconds. It serializes return/risk persistence, not the preceding read/calculation or source writes. Older computation could finish after newer computation for the same cache key; the lock alone does not guarantee freshness order. Python `PDF_LOCK` is process-local thread serialization for PyMuPDF operations; publisher thread count is not concurrent PDF parsing count. [S02, S05, S09–S12]

Session locks require session affinity. The configured pooler endpoint on port 5432 is consistent with Supabase session mode, but dashboard/live configuration was not checked. Use a verified session or direct connection for these paths; transaction pooling invalidates the assumed lock/session/temp-table lifetime. PostgreSQL advisory locks are cooperative and automatically released on the owning session/transaction ending. [Supabase connection documentation](https://supabase.com/docs/guides/database/connecting-to-postgres), [PostgreSQL advisory lock documentation](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS).

**Deployment cases:**

- Same-scope rolling deploy: new coordinator waits while old session holds lock. On graceful shutdown old worker is killed, state may become interrupted, then lock releases. On abrupt loss the new owner can repeat the latest slot. Network partitions and delayed error detection leave a period of possible overlap. This is cooperative exclusion with recovery, not a fenced lease.
- Multiple replicas same scope: only one internal heavy worker under intact coordination. Every replica updates **all scoped job heartbeats** even if it never acquires coordinator lock. A healthy peer heartbeat can mask a stalled owner. Replicas can alternate job ownership; each has independent ephemeral factsheet files.
- Different scopes: coordinators are independent, and can run NAV and factsheets concurrently. NAV wrapper and factsheet loader locks still serialize their respective participating DB phases; metrics, discovery, and other catalogue operations can overlap. Scope is a namespace, not tenant isolation or separate data.
- Windows + cloud: global NAV ingestion exclusion helps, but Windows wrapper may calculate metrics after an ingestion `skipped` result. Windows extraction has independent local disk and no cloud coordinator lock. It does not automatically update cloud factsheet DB. Monitor files may refer to different source generations.
- Manual: prefer the lock-aware worker entry point. Direct sync/importer commands bypass coordinator and wrapper locks; manual metric routes calculate in the API and need DB write privileges that a read-only API role may not have. No manual scheduler-run HTTP endpoint exists. [S01–S05, S10, S12, S18–S20]

**Proposed minimal hardening:** ensure NAV lock loss stops writes (prefer same protected connection/transaction or explicit cancellation/fencing with a test); correlate scheduler token to all stage audits; publish an immutable file generation and load that generation; expose loader outcome and metrics freshness. Keep the current one-service topology while these guarantees are tested. Any schema/code work is follow-up scope.

## 7. Failure and recovery matrix

All alert conditions below are **Proposed**; the repository contains status surfaces and logs, not a configured paging system. Owner/escalation is in section 10. Reruns must follow section 12's quiescence and verification steps.

| Failure / detection | Persisted state and data impact | Automatic recovery | Manual recovery | Proposed alert |
| --- | --- | --- | --- | --- |
| DB unavailable at API startup; verification/init fails | API not ready; existing DB data unchanged. Registration may be partially complete. | Hosting restart behavior is external/unverified; next startup inserts missing rows. | Restore connectivity/TLS/roles; inspect readiness; restart existing service after fix. | API/DB probe unavailable >2 minutes; page platform owner. |
| DB outage during tick or completion; generic tick/heartbeat errors | Start may never save, or row may remain running. Domain commit may already have happened. Failed audit write can also fail. | Next idle tick retries connection. Same-slot remaining attempt or new slot repeats after lock release. No continuous worker during coordinator error. | Read source hashes, ingestion audits and metrics first; restore DB then let eligible recovery run; use controlled manual repair if exhausted. | DB errors >2 minutes or execution not progressing within deadline. |
| Coordinator lock connection lost; client error handler | Active child receives abort; final update may fail; old row often running. Commit before abort is retained. | Linux process-group kill on error detection; another owner retries subject to attempt cap. | Verify old process group stopped and DB sessions/transactions ended before rerun; compare C2/C3/C4. | Lock loss during active run immediately; overlapping active workers page. |
| NAV lock-only connection lost while import connection remains live | No explicit cancellation binding. Import may continue after lock release; a second importer can enter. Audit recovery may misclassify running work. | No proven safe automatic recovery; constraints/conditional writes limit some duplicates but do not fence stale writes. | Quiesce competing triggers, inspect both sessions, stop stale worker under incident authority, reconcile source version and data before restart. | Immediate page; integrity investigation. |
| Python crash / spawn failure / nonzero metrics exit | Coordinator usually failed, with exit/error. NAV may be committed while metrics old; factsheet load may rollback or already have committed. | Outer 5/10-minute retries within slot; NAV also has inner retry; attempt 3 waits for new slot. | Identify failed stage via safe logs and DB evidence; fix runtime/input; rerun bounded phase with existing commands. | First failure warn; attempt 3 or stale downstream results page. |
| Host forced termination / OOM | No final coordinator write; running row possible. Active DB transactions rollback on session loss; prior commits remain. Files may disappear. | Lock session releases; eligible latest slot retries. Attempt-3 running can persist until new slot; heartbeat from a peer may look healthy. | Restore host; check memory/children/locks, exact attempt count, inputs and data. Do not treat heartbeat as worker progress. | Any OOM page; running age >deadline+2 minutes page. |
| Child timeout / graceful deployment interruption | 124 => failed, 130 => interrupted if completion saved. Linux kills descendants; Windows descendants uncertain. | Outer retry/new slot. Interrupted state is displayed failed. | Check whether source/load committed; verify no orphan metrics/browser process; repair data/metrics then validate. | Timeout warn immediately; repeated timeout or recovery window breach page. |
| Publisher network / 403 / 429 / changed link / invalid manifest | NAV inner failures create audit where possible; no successful checkpoint advance. Factsheets retain valid saved schemes, source errors and possibly old reporting months. | NAV retries/backoff; factsheet per-request bounded retries, some rate-limit errors deferred to later cycle. Outer factsheet retry only if worker actually fails. | Inspect allowlisted publisher and adapter evidence; do not disable validation or approve arbitrary mirrors; data owner reviews mapping/source change. | Check-age breach or source outage across two expected checks; page on user-visible freshness breach. |
| Hash mismatch / truncated Parquet / schema or row invalidity | Failed download does not promote target. Structural failure blocks import; row-level invalid rows are quarantined while valid rows may commit, with accepted file checkpoint. | Retry download/job. Unchanged hashes can skip future validation of already quarantined rows. | Review rejection reasons and source revision; use lock-aware revalidate only after fixing cause; reconcile counts and values. | Repeated integrity failure immediate page; new rejection signature or count increase warn/data review. |
| Factsheet partial load / missing PDF / bad JSON / unsupported report | Good reports + rejections commit as PARTIAL; rejected reload keeps old report. Scheduler can succeed; public snapshot may show full extraction despite DB rejection. | No outer retry for accepted PARTIAL; next daily load tries files again. Publisher failure can also retain old valid data without process failure. | Inspect `factsheetDataIngestion status`, rejections and `verify`; recover exact PDF by hash or re-extract; load explicit directory; check every expected strategy. | Any new loader rejection warn; expected report missing >26 hours after known retrievable edition page data owner. |
| Fatal DB error midway through factsheet load | Entire outer transaction rolls back including load audit and all good reports from this invocation. Previously committed reports survive. Files may already be newer. | Nonzero worker => outer retry if attempts remain. | Treat absent new audit as possible rollback, not proof job never ran; reconcile file generation and DB before load. | Failure / repeated rollback / stale reports threshold. |
| Filesystem loss / disk full / corrupt monitor JSON | DB domain and prior snapshot survive. Cold start lacks cached PDFs and extraction; failed snapshot read preserves older snapshot. File-set publication can be mixed after interruption. | Next discovery attempts re-fetch; not guaranteed if publisher removed old edition. No automatic restore of original PDF bytes from DB. | Restore verified artifacts if available or rediscover; hash-check; rebuild extraction; load; run storage verification. | Disk >80% 10 minutes warn, >90% page; unavailable artifacts plus failed cycle page. |
| Crash after source C2 before metrics C3 | Committed source and checkpoint; metrics stale or absent; ingestion audit success can coexist with scheduler running/failed. | Next worker sees unchanged hashes but still calculates metrics. Same-slot exhausted case waits or needs manual metrics. | Run existing metrics CLI under writer environment after quiescing stale calculations; compare fingerprints and API results. | Source/metrics mismatch >30 minutes after source commit. |
| Crash after metrics C3 before scheduler C4 | Source and metrics good; scheduler can remain running. | Eligible retry repeats check/metrics with conditional writes; audit repetition possible. | Validate data first; allow recovery or wait for next slot; do not rewrite checkpoints to make dashboard green. | Running exceeds deadline / false failure investigated; no data restore solely for scheduler state. |
| Attempts exhausted, disabled job, or clock jump | Attempt 3 has no retry; disabled flag suppresses eligibility; future recorded slot may suppress work until clock catches up. | New latest slot resets attempts; no dead-letter processing. Disabled does not auto-enable. | Verify actual reason and schedule owner. Restore correct clock/config; controlled manual data repair if waiting violates target. State-reset tooling is proposed, not implemented. | Attempts=3 without success page; unexpected disable page; future timestamps >5 minutes warn. |

## 8. Capacity, resource model, and sequential feasibility

No current production concurrency, p95 duration, RSS, disk use, throughput, API load, or database connection measurement was taken. Deployment documentation records a historical local-container PDF peak of about 574 MB; the HLD treats this as a warning from that document, not a repeatable production benchmark or approved plan. Historical Milestone 3 counts in repository reports concern an older snapshot and are not current capacity commitments. [S15]

| Workload dimension | Growth / bottleneck | Validation required |
| --- | --- | --- |
| Schemes and observations | Full changed snapshots, validation and delta classification scale with source rows; metrics reads all selected NAV series into Node memory, then computes scheme by scheme. | Capture scheme count, observations by series, Parquet compressed/uncompressed size, valid/rejected counts; benchmark current, 2x and 5x rows. |
| Publishers / PDFs / pages / OCR | Multiple editions per scheme, network/browser discovery and raster page count dominate variance. Cloud publisher concurrency 1; packaged range 1–4; process-local PyMuPDF lock serializes protected PDF work. | Cold vs warm cache, all-publisher timeout cases, largest PDF and raster-heavy month; measure browser/process tree peak RSS, CPU seconds, extraction per page. |
| Database connections | API up to 5 + coordinator pool up to 2 = up to 7 per API replica, before Python and metrics. NAV holds lock session plus transient import/audit/prepare sessions; factsheet uses loader connection; metrics child creates its own pool. | Measure peak sessions by process/role including rolling replicas and manual work. Budget `replicas*(5+2) + active Python sessions + metrics sessions + admin/headroom`; do not claim the configured service uses only seven. |
| CPU / memory contention | Separate child processes still share the API host. In-memory Arrow/validation data, browser, OCR, and metric arrays can cause OOM or API latency. | Combined service cgroup memory and process-tree peak, event-loop lag, API p95/p99 during source import and OCR, CPU throttling. |
| Disk | Download targets + temporary replacements + current PDFs + per-publisher staging + extracted JSON/logs; crash leftovers possible. Active cloud monitor is not a verified historical archive. | Measure high-water mark and bytes/day; reserve at least 2x largest replacement working set plus measured runtime overhead; agree retention before adding storage. |
| Database CPU/locks/WAL | COPY, joins, UPSERTs, child replacement, analytics and full cache writes; factsheet lock spans load and file reads. | Observe statements/lock waits/transaction duration/WAL and concurrent read latency; enforce memory/connection guardrails in staging. |

**Sequential feasibility analysis (calculated, not measured):** with candidate normal durations `N=30m`, `F=20m`, nominal daily worker utilization is `(12*N+F)/1440 = 26.4%`. This suggests one worker can fit average work, but does not prove burst deadlines or publisher behavior. At hard caps, `(12*90+40)/1440 = 77.8%` before retry costs. Worst nominal first-attempt contention is NAV waiting 40 minutes behind factsheets, or factsheets waiting 90 minutes behind NAV; plus <=2-minute dispatch margin gives finish envelopes 132 minutes each, rounded to the 135-minute candidate target. Normal p95 durations imply NAV publication delay up to 175 minutes as R4 derives.

A single NAV slot exhausting three 90-minute attempts with outer waits consumes `270+15=285` minutes of potential service time, but intervening new NAV slots reset attempts and supersede old retries. Average utilization cannot bound this failure case. A full backlog is not replayed. Sequential execution meets the proposed normal objectives only if measured durations and contention assumptions hold; current evidence cannot certify it. Preserve serial execution and measure before increasing publisher concurrency or splitting services.

## 9. Architectural decisions and alternatives

**Recommendation (Proposed): retain the API-integrated coordinator for the present two logical jobs**, conditional on an always-running approved host, measured API headroom, and priority integrity/visibility fixes. Existing PostgreSQL already provides coordination and durable state; subprocesses provide some fault separation without another runtime to operate. This is the smallest topology consistent with current scope. It couples readiness, deployments, resource pressure, and schedule availability to the API. [S01, S02, S16]

| Alternative | Complexity and cost | Isolation / recovery / scale | Concrete migration trigger (Proposed) |
| --- | --- | --- | --- |
| Keep current service; harden contracts | Lowest operating surface; existing DB and deployment. Needs instrumentation and tests, not a queue. | Adequate for two serial jobs if benchmark passes. API outage stops schedules; file loss and retry limits remain explicit. | Default until a trigger below is measured or a business requirement changes. |
| Independent always-running worker using same DB locks/state | Additional deployment, secret scope, runtime and monitoring cost; separates writer credentials from API runtime. Needs a standalone coordinator entry point/config, not currently provided. | Independent scaling/shutdown; can preserve scoped semantics if API scheduling is disabled. Still needs lock-loss safety, stage evidence, and artifact policy. | Any job-induced OOM/API incident; or >20% API p95 degradation on 3 representative runs after tuning; or approved schedule availability must survive API deployment/outage. |
| Managed one-shot scheduling | Adds platform job configuration and billing, UTC translation, secrets, logs, deadline controls and overlap tests. Existing router can run a pipeline but does not itself update cloud coordinator state. | Less timer hosting; platform semantics differ. Per-job exclusion does not serialize NAV vs factsheets. Cold files force re-fetch without durable artifacts. | Always-on API cost rejected, or independently owned schedules required, provided end-to-end state/monitoring adapter is built and validated first. |
| Queue / Redis / Kubernetes | New failure domains, cost, delivery semantics and operations. | Useful only with a demonstrated need for durable individual work items, parallelism, or independent backlog processing. | Consider only when approved requirements demand every occurrence/work item, per-scheme replay, or measured volume cannot meet windows with a bounded worker. No such requirement is evidenced today. |

Managed scheduling is not a drop-in replacement for the internal two-job contract. Render cron uses UTC, requires a terminating command, cannot attach a persistent disk, and guarantees one active run only **within one cron service**. Its documented manual trigger cancels the active run. It does not preserve cross-job exclusion or second-level scheduling. [Render cron documentation](https://render.com/docs/cronjobs). A minute-granularity cron cannot exactly express factsheets at 11:01:**59** IST; changing that precision is an owner decision. Also, the deployment guide's alternative `30 */2 * * *` UTC is inconsistent with even IST hours: even IST hours map to **odd UTC hours** at :30, i.e. `30 1-23/2 * * *` (00:00 IST is 18:30 UTC the previous date). This review flags the discrepancy; it does not change any schedule or deployment document.

## 10. Observability, alerts, and ownership

### 10.1 What exists and what it proves

| Dimension | Implemented surface | Limitation / proposed addition |
| --- | --- | --- |
| API/database liveness | `/health`; `/api/sync/runtime` exposes safe release, optional deployed commit, enabled flag. | Does not prove active coordinator or fresh domain data. Add independent probes. |
| Scheduler liveness | Heartbeat writes every 30 seconds; `serverJob` reports unavailable after 2 minutes. | Peer instances refresh same rows; heartbeat can continue during stalled work or exhausted running state. Add coordinator owner and stage progress age. |
| Execution | Latest scheduler state/attempt/exit and safe stages; NAV run history, factsheet ingestion audit. | No coordinator attempt history, no stage resume, no universal execution correlation. Add bounded attempt events and stage durations. |
| Freshness | NAV last attempted check age 180 minutes, source manifest age default 1,440 minutes; factsheet coverage generation age 26 hours. | Attempt can be running/failed and still recently checked. Source timestamp uses newest dataset manifest; global max NAV date hides lagging schemes. Add latest successful completion age and per-scheme dates. |
| Completeness | Extraction numerator/registry denominator, latest-listing-verified count, awaiting extraction, publisher issues; NAV audit counters/rejections. | Public factsheet status does not query loader rejections or per-strategy DB coverage. Add expected/extracted/loaded/verified counts and unresolved reason per scheme. Registry completeness itself needs data-owner review. |
| Correctness | Checksum/schema/row validation, rejection tables, factsheet storage verification, metric fingerprints and reconciliation tooling. | Fresh files and successful processes do not prove correct values. Add field/period/units reconciliation and metrics-to-source comparison with signed-off tolerances. |

The public monitor returns extraction-derived issues, sanitizes publisher failures into fixed messages, and drops raw worker output except recognized fixed stages and bounded exception class markers. NAV structured worker logs contain job/run/source/count/duration details when run directly, but the cloud parent discards those raw JSON lines. Do not assume complete child logs are in cloud logging. `boundedCheck` limits monitor waiting to 12 seconds but does not cancel the underlying SQL promise. Windows task lookup has a 10-second subprocess timeout and 15-second cache. [S02, S05, S14, S17, S21]

### 10.2 Proposed instrumentation contract

Record `scope`, `job_id`, `scheduled_for`, `run_token`, attempt, host/deploy identity, pipeline run ID, stage, result category, start/finish, and duration. Propagate the coordinator token into workers and logs (not implemented). Use source hashes and report month as audit fields; do not expose credentials, raw SQL, filesystem paths, publisher query strings, or raw document content publicly. Keep high-cardinality run tokens/hashes in logs, not metric labels.

Candidate metrics: `scheduler_heartbeat_age_seconds`, `scheduler_start_lag_seconds`, `job_duration_seconds`, `job_attempts`, `job_exit_total`, `stage_duration_seconds`, `source_check_age_seconds`, `successful_completion_age_seconds`, `source_to_metrics_lag_seconds`, `expected/extracted/loaded_scheme_count`, `rejected_rows/reports`, `listing_verified_count`, `artifact_bytes`, process-tree RSS, API latency and pool/session utilization. These names are a proposal, not existing exported metrics.

**Proposed alert routing:** platform/backend owner (named person pending) owns host, readiness, locks, database and timeouts; data-pipeline owner owns publishers, missing reports, rejection and reconciliation; product/data steward approves expected freshness and exceptions. Page platform owner for heartbeat/probe outage >2 minutes, lock-loss overlap, OOM, attempts exhausted, or running age >deadline+2 minutes. Warn on first job failure and promote after two expected checks fail or a freshness target breaches. Warn NAV check age >180 minutes / factsheet check age >26 hours even when latest exit is zero. Warn metrics lag >30 minutes after import; page if still inconsistent after controlled recompute. Check completeness daily and after every load; new rejection alerts immediately to data owner, with paging after the agreed publication grace period. Alert delivery/deduplication needs new integration.

**Proposed escalation:** on-call acknowledges critical incident within 15 minutes; after 30 minutes without acknowledgement/recovery path, escalate to engineering owner; immediately involve data owner for integrity uncertainty. Data owner annotates affected schemes and communication need. No notification channel, responder roster, weekend coverage, or paging implementation was verified. RTO and acknowledgement targets remain unapproved until this ownership is assigned.

## 11. Security and deployment contract

**Implemented credential boundaries:** API config prefers backend role overrides; internal scheduler requires separate writer variables and connects with them. Worker environment replaces both `PG*` and `BACKEND_PG*` user/password with scheduler role to prevent the metrics process falling back to API credentials. Migration 0008 grants backend SELECT and ingestion SELECT/INSERT/UPDATE with RLS, revoking PUBLIC and, conditionally, anon/authenticated. Policies are broad across scopes; scope is not an authorization boundary. Migration grants are conditional on roles existing at migration time. Effective deployed permissions and all other domain grants remain unverified. [S01, S02, S14, S22]

The API process still has writer secrets in its environment. `workerEnvironment` starts with `...process.env`, so child workers inherit additional API/admin or platform secrets unless explicitly removed; role separation is not process isolation. **Proposed:** explicit environment allowlist, least-privilege grants for actual writes, writer removal from API runtime only if worker topology is later separated, secret rotation and a staging permission test. No role or secret change is part of this review.

**TLS and target:** production Node requires `verify-full` and expected database match; bundled CA or configured CA is used. Python accepts `disable` or `verify-full` independent of `NODE_ENV`; cloud explicitly passes verified TLS and CA. Direct manual Python runs must verify their environment rather than assuming production safeguards. Host-specific database names in old local docs are not universal: deployment selects `postgres` with `PGEXPECTED_DATABASE=postgres`, local default is `VB-SIF`. Keep `public` schema and Asia/Kolkata session settings. Verify session-affine pooler mode for scheduler/ingestion connections. [S02, S07, S22]

**Subprocess and source trust:** Node spawns a fixed script/job argument array without shell expansion, ignores stdin, bounds forwarded output, uses configured deadlines and hidden Windows windows. Browser executes remote publisher pages; Linux Chromium uses `--no-sandbox`. Docker's non-root user is useful but is not equivalent to a browser sandbox. Factsheet request allowlists cover requests/redirects, not a demonstrated comprehensive browser-egress sandbox. TIGZIG uses configurable HTTPS base URL, safe filenames, hash/size verification and normal urllib redirect behavior; the inspected code does not enforce the factsheet publisher allowlist on this path. Hashes come from the provider manifest, not a verified digital signature. [S02, S08–S09, S16]

**Artifact access:** no public PDF/file-serving route was found in the inspected scheduler path. DB stores source URLs, local paths, raw extraction and page text; protect detailed DB/audit access. Public status is read-only and sanitized; admin sync and metric write routes require bearer key when configured. Non-loopback API startup requires the key; authorization header logging is redacted. The normal API role is documented as a reader, so admin metrics routes' authorization does not imply database write permission. Flutter must never carry admin/database credentials. [S01, S12, S21–S22]

**Deployment prerequisites (procedure, not changes executed):** maintain dependencies and lockfiles, build metrics entry point, run pending migrations through the existing ledger-based runner before enabling scheduling, ensure read/writer roles exist with intended grants, validate runtime/browser/OCR, approved always-running capacity, trusted certificate, writable output/download/log directories, correct working path, clocks, and scheduling ownership. Docker bundles Node/Python/Chromium/Tesseract/CA, uses `tini`, runs as `node`; the prepared native-runtime alternative is detected through `ready.json` and rewrites Python/data/library paths. A partial native bundle is an error. Do not run migrations or source imports as application build/start side effects. [S04, S15–S16, S22–S23]

**Configuration ownership (Proposed):** backend/platform owner maintains slot constants, scope, worker deadlines, DB/TLS/runtime paths and host resources; data owner reviews publisher profiles, registry, adapters, freshness rules and rejection exceptions; account owner approves billing; credential owner rotates secrets. Changes use reviewed configuration records without printing secrets. Disable flag, scope and effective directory must be recorded with deployment identity to prevent accidental second owners.

**Shutdown / rollback:** graceful shutdown aborts children and awaits the tick; a platform's forced-termination grace is not verified. Rolling replicas share locks only with same scope/database and healthy sessions. Roll back image/config after quiescing the failed owner; keep compatible scheduler tables and data. An older version may ignore durable state or use different files/locks, so verify its semantics before reactivation. Do not drop scheduler tables or edit immutable migrations as an image rollback. A data correction requires separate reconciliation; an image rollback does not undo a committed import. [S02, S14–S16]

## 12. Operator runbook

These are existing commands and procedures for an authorized operator; **none was executed against live data for this review**. New automation is explicitly labeled. Use the existing secret-managed environment for the intended database; do not copy credentials into commands, screenshots, tickets, or source control. Commands below start in `Schedular/`, with its prepared virtual environment or equivalent deployed runtime. On Windows substitute `.\.venv\Scripts\python.exe` for `python`; production image provides Python on PATH.

### 12.1 Investigate and establish authority

1. Record incident time in IST and UTC, deployed commit/release, affected scheme/report, intended scheduler mode, scope, and database target. Read `GET /health`, `GET /api/sync/runtime`, and `GET /api/sync/status` at the configured API origin. These are existing endpoints; HTTP 200 alone does not prove healthy data.
2. Inspect latest slot, actual start, finish, attempts, retry time, exit, heartbeat, source audit and pipeline data. The detailed `GET /api/admin/tigzig/sync/status` needs the existing bearer key; use a secure HTTP client. Read-only `python -m ingestion.tigzig.worker status` and `python -m factsheetDataIngestion status` expose more pipeline detail. No scheduler start/reset HTTP endpoint exists.
3. Read safe worker stage messages, host termination/OOM events, and DB audit/rejection records using approved read access. Correlate by time/job and source identity; there is no propagated universal token today. A missing factsheet run audit can mean rollback. A healthy shared heartbeat can mean a different replica is alive.
4. Identify active workers and DB lock owners through host process tooling and database inspection before deciding a run is abandoned. Do not kill another owner's session, delete lock files, clear audits, or reset attempts merely to make status green. Stop conflicting manual/watch/Windows sources under the operating change procedure before repair.

### 12.2 Recover a failed NAV pipeline

1. Compare latest successful imported hashes/audit to the failed attempt and check metrics separately. If import never committed, old hashes/source should still match. If source committed, avoid restoring old data just because scheduler completion failed.
2. Prefer waiting for the existing outer retry if it is due and meets the recovery window. For urgent controlled repair, first suspend conflicting triggers and verify the prior worker/transaction ended. `python -m ingestion.tigzig.worker sync` runs lock-aware import. `python -m ingestion.tigzig.worker revalidate` deliberately bypasses the unchanged shortcut and can write; use it only after understanding the rejection/source issue. Direct `python -m ingestion.tigzig.sync` is not the safe overlap entry point.
3. The ingestion worker CLI does not run scheme metrics. With the writer environment and built Backend, run the existing `node ../Backend/dist/utils/calculate-scheme-performance.js`; or for the complete cloud route use `python scripts/run_server_job.py nav` after confirming its runtime and metrics entry path. These are manual executions and do not mark `sif_scheduler_jobs` succeeded.
4. Confirm actual worker result (including `skipped`), source audit status, rejected counts, committed hashes, unchanged-repeat behavior, selected scheme NAV dates, and metric fingerprints/as-of dates. Compare representative `/api/nav-history` and `/api/performance` responses. A zero source-write repeat is expected for identical source data, but may still create an audit.
5. Restore the single scheduling owner and watch its next eligible slot; the scheduler dashboard may stay failed until that run. **Proposed tooling:** an authenticated, audited scoped reset/one-shot coordinator command with lock ownership checks. There is no supported state-reset command today; do not invent one in an incident.

### 12.3 Recover partial factsheets or missing artifacts

1. Read `python -m factsheetDataIngestion status`, loader errors/rejections and coverage. Separate expected, extracted and stored schemes; list affected reporting months. `PARTIAL` and a zero exit do not close the incident.
2. Verify the source PDF is the exact SHA recorded by extraction, reporting month and strategy match, and chosen directory contains `manifest.json` and `extraction/`. Do not replace metadata SHA to fit a different PDF. If files vanished, restore hash-verified copies or rerun approved discovery; PostgreSQL's local path is not a backup.
3. For controlled online discovery, the existing command is `python -m factsheetDataIngestion.monitor --once --output-dir data/factsheets`. For an explicit directory load use `python -m factsheetDataIngestion load --dir data/factsheets/latest`. To repair Windows `SIF/output` artifacts, use `--dir SIF/output/latest` explicitly after verification. Do not assume the cloud and Windows defaults point to the same directory.
4. Run read-only `python -m factsheetDataIngestion verify --dir data/factsheets/latest` (use actual directory), inspect its status and differences, and compare all expected strategies' stored report month/holdings/allocation counts. A successful subset verification is not a complete-coverage result. Recheck relevant fund/allocation APIs and public monitoring after the next coordinator completion.
5. If a new JSON/adapter is rejected, retain the previous good report. Review and fix the source/adapter through normal code review, then reload verified input. Do not truncate reports, remove validation, or fill missing fields with zeros. Fatal load rollback differs from committed partial: the former requires repeating the load; the latter requires identifying exactly which reports failed.

### 12.4 Exhaustion, stale running, and liveness failures

Verify whether `enabled=false`, attempts=3, future `scheduled_for`, unavailable DB, held lock, or an active long worker explains delay. Waiting for a new slot is automatic; reactivation after manual repair is not a state reset. For stale running at attempt 3, confirm no surviving writer; repair data separately if needed and let the new normal slot reset attempts, unless a future reviewed recovery tool is available. For a down API, the public monitor itself is inaccessible: host and database checks must be independent. Resume only after source/metrics/report consistency is established, not on heartbeat alone.

### 12.5 Move scheduling ownership between Windows and cloud

**Planned operational procedure, not executed:** inventory both Windows tasks, standalone loops, API replicas/scopes, effective source/output directories and target database. Confirm the cloud runtime, role grants, same intended data target, preflight, capacity, and both end-to-end jobs in staging. For production cutover, choose a quiet interval, suspend old triggers, let existing work finish or stop it under incident authority, verify locks released, then enable the new owner and observe controlled first runs. This avoids relying on overlapping old/new ownership. Keep old task definitions available but disabled for rollback. Windows factsheet extraction alone cannot replace cloud DB loading; the rollback plan must include the existing explicit factsheet load procedure.

The older deployment guide recommends validating cloud before disabling Windows; validation can occur in staging or during a controlled handoff with old triggers suspended. Continuous simultaneous production scheduling is not an acceptance requirement. Observe at least one complete NAV and factsheet cycle plus one retry/restart drill. On rollback, stop the new owner, verify child/lock release, restore the chosen old owner with correct directories and explicit loader/metrics responsibility. Do not activate both to compensate for uncertain state. Installing/disabling tasks or changing environment is a separate authorized operating action, outside this documentation task.

## 13. Validation evidence and incremental rollout

### 13.1 Evidence actually run for this review

On 20 November 2026, offline tests completed with **60 passed, 0 failed**. These used mocks, fixtures and temporary files; no live database tests, migrations, imports, deployed jobs, schedules or credentials were changed.

Documentation verification: all local source links resolve; four Mermaid diagram blocks are present. The updated visual passed local TypeScript checking against the installed Canvas SDK declarations and React types. All eight tabs were rendered in a static preview harness; system/component and sequence/state diagrams were visually inspected and checked for label overflow. The harness is not the Canvas host runtime, so host rendering remains a separate client check.

The architecture-diagram correction was previewed again after separating startup, PostgreSQL ownership and lock lifetimes. Checks found no clipped text, overlapping text labels, connector/text intersections, or nodes outside their declared ownership boundaries. Input and file-read/write arrow endpoints were checked. Application/configuration file hashes were compared before and after this diagram-only revision; none changed. The existing PNG, SVG and canvas component use the same diagram source.

```powershell
# From Backend/
node --import tsx --test tests/internal-scheduler.test.ts tests/pipeline-monitor.test.ts tests/deployment-config.test.ts
# Result: 21 passed

# From Schedular/
.\.venv\Scripts\python.exe -m unittest ingestion.tests.test_change_aware_worker ingestion.tests.test_factsheet_scheduler -v
# Result: 15 passed
.\.venv\Scripts\python.exe -m unittest ingestion.tests.test_scheduler.SchedulerTests ingestion.tests.test_downloader ingestion.tests.test_validation -v
# Result: 24 passed
```

| Requirement / risk | Existing evidence and limit | Remaining validation / pass condition (Proposed) |
| --- | --- | --- |
| R1/R2 timezone and slot selection | Backend clock tests cover exact 11:01:59, UTC/IST midnight; Python SchedulerTests cover regions, midnight, annual/fiscal boundary through factsheet tests. Passed. | Long-running worker crossing day/new slot, clock skew forward/back, blocked job actual-vs-slot timestamp; verify latest-slot coalescing and declared lag. |
| R3/R7 attempts, coalescing, restart | Mock tests prove three-attempt eligibility, new-slot reset, retry timing, one due worker, oldest-first selection. Passed. | Kill at each C1–C4 boundary, including attempt 3; prove durable expected state and documented manual path. Measure RTO instead of asserting it. |
| R8 duplicate prevention / locks | Mock coordinator contention and lock-aware NAV skip tests passed. Python DB lock tests and opt-in `internal-scheduler-live.test.ts` exist but were **not run**. | Disposable DB + two real sessions/processes; same/different scopes; rolling versions; kill coordinator and NAV lock-only connections separately. No silent concurrent writes accepted. |
| R8 source integrity | Downloader atomic promotion/hash/truncation tests and row/schema validation tests passed; unchanged/CSV hash/correct manifest tests passed. | DB integration interruption test in `test_sync.py` verifies checkpoint rollback but was not run here; execute only on disposable DB, then identical rerun, historical correction and rejection reconciliation. |
| R8 partial factsheets | Loader code has savepoints; storage integration tests exist, not run here. CLI scheduler tests cover mocked repeat/recovery, not real partial publication. | Valid + invalid report in one load, child reload failure, shared PDF, malformed manifest, missing PDF, fatal DB disconnect; verify preserved old children, partial audit/counts, outer rollback, and visible degraded status. |
| R4/R5 downstream consistency | Source and cache commit code inspected; worker always invokes metrics after unchanged input. | Interrupt after source commit; introduce per-scheme metric errors; overlap two computations with different source versions. Confirm source fingerprints, all expected schemes and recovery lag; older computation must not silently regress results. |
| R5/R6 monitoring and sanitization | 21-test backend set includes heartbeat aging, queued, Windows unavailable, public error masking, TLS and writer credential configuration. Passed. | Peer heartbeat masking stalled owner, attempt-3 stale running, loader PARTIAL hidden by extraction coverage, DB query continuing after 12s timeout, clock skew, secret-shaped child logs. |
| R9 capacity and isolation | Config limits inspected; historical 574 MB note only. | Current/2x/5x snapshot, cold cache/raster month, publisher timeouts, API load, two rolling replicas; measure section 8 envelope, no OOM or unexpected pool exhaustion. |
| Artifact recovery | Hash/file behavior tests exist; no host-loss restoration executed. | Remove disposable runtime files; restart; preserve DB report/snapshot; recover current artifacts; demonstrate exact historical PDF limitations or approved backup restore. |

Do not run the full integration suite blindly: `internal-scheduler-live.test.ts` writes a unique scheduler scope and cleans it with an administrator connection, while Python DB tests write transactional/test data. A unique scheduler scope does not isolate production domain rows when real workers are used. Use a disposable database plus separate output paths and nonproduction credentials for real ingestion tests. [S24–S26]

### 13.2 Proposed rollout and rollback of improvements

1. **Evidence baseline:** adopt this HLD and visual; assign owners and approve target definitions. Record actual runtime/mode, pooler session behavior, resource limits and backup policy without exposing secrets. Run offline checks and staging DB tests. Rollback: documentation revision only.
2. **Visibility first:** add stage/run correlation, loader vs extraction counts, latest successful check and metrics freshness; configure an existing approved alert channel after ownership assignment. Preserve public response compatibility. Run shadow comparisons for seven days or at least one factsheet publication cycle, whichever is longer. Rollback instrumentation/config while retaining data and audit evidence.
3. **Correctness hardening:** implement NAV lock-loss cancellation/protection, immutable factsheet input generation, and stale metrics publication checks. Each change gets interruption and two-process tests before canary activation. Require zero unexplained reconciliation differences and no secret exposure. Rollback code with one scheduling owner; retain old compatible schema/data and validated inputs. Any schema extension is additive and separate reviewed scope; no migration is supplied here.
4. **Resource validation:** benchmark approved instance and keep publisher concurrency 1 initially. Tune bounded resources only after measurements. Rollback configuration to validated limits if API latency/memory regresses; do not increase concurrency during incident uncertainty.
5. **Topology migration only on section 9 trigger:** prepare a separate worker entry point or managed-job state adapter, retain current DB keys and safe retries, test old/new overlap in staging, then perform a quiescent ownership handoff. Managed jobs must include metrics, factsheet DB load, explicit deadlines, UTC precision decision, monitoring and artifact strategy. Rollback by stopping new owner, verifying process/lock release and restoring old owner; never dual-enable as rollback.

## 14. Prioritized risks, roadmap, and open decisions

| Priority / risk | Impact | Mitigation / follow-up | Decision / accountable role (Proposed) |
| --- | --- | --- | --- |
| P0: unbound NAV lock connection and no domain fencing | Concurrent import or stale state after lock loss; integrity uncertainty. | Couple lock ownership to actual writes/cancellation; prove two-session failure behavior before expanding replicas/manual concurrency. | Backend/platform owner selects protection mechanism and release gate. |
| P0: partial success and freshness blind spots | Green scheduler with rejected reports, missing schemes or stale metrics. | Separate execution, successful check, extraction, load and content signals; reconcile all expected entities; alert on new rejection. | Data steward approves denominators, grace periods and user-visible degraded status. |
| P1: shared API failure/resource domain | OOM/deploy/startup failure prevents API and schedules; no independent uptime guarantee. | Approved always-running capacity; benchmark and preflight failure isolation assessment; split only on measured trigger. | Platform/product approve availability target, capacity and spend. |
| P1: ephemeral files and mutable input set | Historical PDF evidence lost; mixed input generation; cold discovery may not recover removed source. | Agree retention; immutable generation load; use durable artifacts only if business requires exact reconstruction. | Data owner decides historical byte retention/RPO; account owner approves storage if needed. |
| P1: capped recovery and stale running masked by shared heartbeat | Attempt-3 death may look running until next slot; manual recovery ambiguous. | Alert on duration/attempts; runbook and reviewed audited recovery tooling; owner progress signal. | Operations assigns staffed response and approves recovery objectives. |
| P1: uncorrelated stages and out-of-order calculations | Source and metrics diverge; older result can overwrite same cache key after later source. | Propagate run/fingerprint; verify source version at publication and stage status. | Backend/data owner chooses consistency target and acceptable mixed-version interval. |
| P2: duplicated scheduling modes and UTC-guide mismatch | Redundant checks, file divergence, incorrect managed cron hours. | Single owner inventory; test cutover; correct guide in a separate documentation change if authorized; never assume Windows extraction loads cloud DB. | Platform owner confirms authoritative mode and whether second precision is needed. |
| P2: writer secrets inherited by child/API process | Broader credential blast radius than database role split suggests. | Child environment allowlist and effective privilege review; independent worker only if isolation requirement is approved. | Credential/security owner accepts boundary and rotation procedure. |
| P2: missing measured SLO/backup/alert ownership | Recovery expectations cannot be certified or staffed. | Baseline measurements, restore drill, notification configuration and named escalation owner. | Product/platform/data owners sign requirements and operating ownership. |

**Prioritized roadmap:** first close lock-loss integrity and partial-success visibility (P0); then prove interruption recovery, artifact retention policy and capacity (P1); then add audited recovery/correlation and resolve scheduler ownership/configuration discrepancies. Defer new services and durable queues until a concrete migration trigger exists.

**Open decisions:** approve proposed windows and support hours; identify expected scheme universe and publisher grace; confirm active instance/pooler/backup settings; choose PDF retention; choose whether a mixed source/metrics version is acceptable and for how long; assign notification owners; decide if API-independent scheduling is necessary; decide whether an exhausted slot needs audited immediate retry or can wait for next slot.

**Remaining-gap assessment:** the implementation offers useful transactional source publication, bounded retries, cooperative exclusion and durable latest status. Production readiness is conditional on lock-loss safety, visible partial outcomes, measured capacity, artifact/recovery decisions and real interruption/deployment tests. This document makes those limits reviewable; it does not claim the proposals are already deployed or the operating targets are achieved.

## Source index

References point to implementation files and named symbols so they remain useful as line numbers move. Claims use the working tree on the review date; tests marked unrun are evidence of available coverage only.

- **S01** [Backend app lifecycle](../../Backend/src/app.ts): `buildApp`, startup verification, `onListen`, `onClose`, runtime endpoint and header redaction.
- **S02** [Internal coordinator](../../Backend/src/services/internal-scheduler.ts): `workerEnvironment`, `runWorker`, `initialize`, `start`, `heartbeat`, `tick`, `close`.
- **S03** [Cloud clock](../../Backend/src/services/scheduler-clock.ts): `scheduledSlot`, `dueAttempt`, `retryTime`.
- **S04** [Cloud Python router](../scripts/run_server_job.py): `check_runtime`, `run`, accepted outcomes and metrics subprocess.
- **S05** [NAV worker](../ingestion/tigzig/worker.py): `ingestion_lock`, `mark_abandoned_runs`, `run_sync_job`, `run_backfill`, `main`.
- **S06** [NAV transaction](../ingestion/tigzig/sync.py): `sync_prepared`, `execute_sync_transaction`, `_advance_checkpoints`; [import preparation](../ingestion/tigzig/importer.py); [checkpoint reads](../ingestion/tigzig/source_versions.py).
- **S07** [Python config](../ingestion/tigzig/config.py): database, TIGZIG, scheduler defaults and environment loading; [standalone scheduler](../ingestion/tigzig/scheduler.py): `build_scheduler`, `run_scheduler`.
- **S08** [Downloads](../ingestion/tigzig/downloader.py): `download_file`, `verify_file`; [manifest](../ingestion/tigzig/manifest.py): `fetch_manifest`, parsing; [validation](../ingestion/tigzig/validator.py).
- **S09** [Packaged factsheet monitor](../factsheetDataIngestion/monitor.py): `allows`, `Publisher`, `_refresh_house`, `coverage`, `publish_latest_pdfs`, `run_once`, `main`.
- **S10** [Factsheet loader](../factsheetDataIngestion/loader.py): `_load_scheme`, `load_factsheets`, `ingest_factsheet_data`; [config](../factsheetDataIngestion/config.py); [identity manager](../factsheetDataIngestion/strategy_manager.py).
- **S11** [Extractor](../factsheetDataIngestion/extractor.py), [packaged CLI](../factsheetDataIngestion/cli.py): `cmd_scheduler`, load/status/verify; [filesystem lock](../factsheetDataIngestion/automation.py): `output_lock`, `atomic_write`.
- **S12** [Metrics service](../../Backend/src/services/performance.service.ts), [metrics repository](../../Backend/src/repositories/scheme-performance.ts): `persistSchemePerformance`, cache reads; [metrics CLI](../../Backend/src/utils/calculate-scheme-performance.ts); [metrics routes](../../Backend/src/routes/scheme-performance.ts).
- **S13** [NAV/fund reads](../../Backend/src/repositories/funds.ts), [factsheet allocations](../../Backend/src/repositories/allocations.ts), [Flutter sync screen](../../Frontend/lib/features/sync/sync_status_screen.dart), [Flutter API client](../../Frontend/lib/data/sif_api_client.dart): `fetchSyncStatus`; [Flutter data layer](../../Frontend/lib/data/sif_providers.dart).
- **S14** [Scheduler migration](../database/migrations/0008_internal_schedulers.sql); [NAV foundation](../database/migrations/0001_tigzig_foundation.sql); [factsheet domain](../database/migrations/0006_complete_sif_domain.sql); [metrics schema](../database/migrations/0007_scheme_performance_engine.sql).
- **S15** [Deployment documentation](render-deployment.md): existing-service setup, historical memory observation, alternative cron instructions; [project README](../README.md): local commands and historical counts.
- **S16** [Dockerfile](../../Backend/Dockerfile), [blueprint](../../render.yaml), [Docker exclusions](../../.dockerignore), [server shutdown](../../Backend/src/server.ts).
- **S17** [Cloud monitor](../../Backend/src/services/server-monitor.ts): `serverJob`, `getServerMonitor`; [pipeline monitor](../../Backend/src/services/pipeline-monitor.ts): freshness, snapshots, bounded checks and task projection.
- **S18** [Windows NAV wrapper](../scripts/run_nav_sync.py); [NAV task installer](../scripts/install_nav_schedule.ps1).
- **S19** [Windows factsheet installer](../SIF/install_schedule.ps1); [SIF monitor](../SIF/monitor.py), [SIF automation](../SIF/automation.py).
- **S20** [Task-status script](../scripts/read-scheduler-status.ps1); [standalone NAV config](../ingestion/tigzig/scheduler.py).
- **S21** [Public monitoring route](../../Backend/src/routes/pipeline-monitor.ts); [private NAV status route](../../Backend/src/routes/admin-sync.ts).
- **S22** [Backend config](../../Backend/src/config/env.ts), [pool/target verification](../../Backend/src/config/database.ts); [migration runner](../database/migrate.py).
- **S23** [Runtime selection](../../Backend/src/services/worker-runtime.ts); [native build preparation](../../Backend/scripts/prepare-render-workers.mjs); [backend scripts](../../Backend/package.json).
- **S24** [Internal scheduler offline tests](../../Backend/tests/internal-scheduler.test.ts), [opt-in live tests](../../Backend/tests/internal-scheduler-live.test.ts), [monitor tests](../../Backend/tests/pipeline-monitor.test.ts), [deployment config tests](../../Backend/tests/deployment-config.test.ts).
- **S25** [Python scheduling tests](../ingestion/tests/test_scheduler.py), [change-aware worker tests](../ingestion/tests/test_change_aware_worker.py), [factsheet scheduler tests](../ingestion/tests/test_factsheet_scheduler.py).
- **S26** [Downloader tests](../ingestion/tests/test_downloader.py), [validation tests](../ingestion/tests/test_validation.py), [DB sync interruption tests](../ingestion/tests/test_sync.py), [factsheet integration tests](../ingestion/tests/test_factsheet_ingestion.py), [storage verifier](../factsheetDataIngestion/verification.py).

External platform semantics were checked against primary documentation on the review date: [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres), [PostgreSQL advisory locks](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS), [Render cron](https://render.com/docs/cronjobs), and [Render filesystem persistence](https://render.com/docs/disks). Supabase changelog was checked for relevant changes; this design makes no CLI/SDK upgrade. External documentation verifies platform behavior, not this account's live configuration.
