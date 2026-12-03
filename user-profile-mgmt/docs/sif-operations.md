# Superadmin SIF operations

After signing in as a permitted `SUPER_ADMIN`, open **System health → SIF backend & schedulers**. Identity database, Redis, and SMTP checks remain under **Identity services**.

The SIF view refreshes every 30 seconds and uses IST timestamps. It shows research API uptime and recent request events, database connectivity and query latency, database size/connections when the API role can read those statistics, and local API pool usage. It also shows the factsheet, NAV, and benchmark schedulers with last/next runs, exit codes, check freshness, heartbeat/data metrics, and publisher/extraction issues. Dataset rows distinguish source-manifest freshness, source-check freshness, and successful import times. A successful unchanged-manifest check refreshes check freshness without changing the last import time. Missing checks display unknown or unavailable rather than healthy. Publisher issues flag the scheduler summary as needing attention even when the process exited successfully.

## Configuration

Configure the same random `SIF_MONITOR_API_KEY` on both servers. Keep it in private server environment variables.

Research API (`Schedular/.env` locally, or the research service environment):

```dotenv
SIF_MONITOR_API_KEY=<random-server-to-server-secret>
```

Identity API (`user-profile-mgmt/.env` locally, or the identity service environment):

```dotenv
SIF_API_BASE_URL=http://127.0.0.1:3000
SIF_MONITOR_API_KEY=<same-random-server-to-server-secret>
```

Staging and production require an HTTPS `SIF_API_BASE_URL`. Supply the origin only, without a path, query, or credentials. Restart both services after changing environment variables. Never use a `VITE_` prefix for the monitoring key. No browser or mobile client receives this credential. The research API can also use its existing `ADMIN_API_KEY` as the fallback monitor credential.

The identity API's `GET /api/v1/super-admin/system/sif` requires an active admin session, the live `SUPER_ADMIN` role, and `system.monitor`. It calls the research API's `GET /api/admin/operations` with a server credential. That endpoint fails closed when no key is configured. Both responses disable HTTP caching. Concurrent research checks share a snapshot, cached for 15 seconds after completion to protect the small database pool.

## Logs and history

The event viewer retains the most recent 300 structured API, database, and internal worker events in the current research API process. API events include registered route templates, status codes, and response durations, not raw URLs, bodies, headers, database exception text, or credentials. It excludes monitoring polls. Windows/external job state changes appear as **observed** scheduler events; they are not represented as captured worker stdout.

The NAV sync history separately displays the latest attempt, latest success, and up to ten failed/interrupted attempts already stored in the database, with record counts and import outcomes. It is not a complete chronological job archive. Scheduler state and snapshots use the existing durable records or Windows task checks and existing report files. Restarting the API clears its in-memory event window, not stored sync attempts. Logs from multiple API replicas are not combined.

This integration does not read hosting-provider or Supabase platform logs, or arbitrary files from the server. Those remain in their provider consoles. It does not trigger jobs, change schedules, repair data, apply migrations, or modify database grants. Restricted statistics are displayed as unavailable; normal connectivity may still be healthy.

## Verification

Research route tests cover credential rejection, fail-closed configuration, shared concurrent checks, partial failures, database statistics, and bounded sanitized events. Identity tests cover origin validation, credential handling, upstream failures, and real admin middleware role/permission/session enforcement. UI tests cover separate execution/freshness states, log filtering, sync history, identity service tabs, partial data, and failed refreshes retaining a visibly dated snapshot.
