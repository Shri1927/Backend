# Research backend API

Run `npm ci`, `npm run build` and `npm start` here. `npm run dev` starts the
TypeScript server directly. Research configuration comes from the private
`../Schedular/.env`, or an explicit `SIF_ENV_FILE` path. Do not commit credentials.

The Docker context is the repository root:

```sh
docker build -f Backend/Dockerfile .
```

The image includes the sibling Python workers from `Schedular/`. Native Render
builds can retrieve those sources from this repository's exact deployment commit.

## AMFI NFO production integration

`GET /api/nfos` and `GET /api/nfos/:id` return synchronized offers from PostgreSQL.
Requests never scrape AMFI, and normal listing, history, search and detail APIs
exclude synthetic fixtures. All thirteen published fields and full subscription
conditions are retained; amounts are exact decimal strings.

Follow [the VPS deployment runbook](../deploy/README.md) to apply migration 0012
and provision the API/worker grants. Production requires verified database TLS,
`AMFI_NFO_SOURCE_MODE=amfi`, `AMFI_NFO_SYNC_ENABLED=true`, and
`AMFI_NFO_ALLOW_PUBLIC_IMPORT=true`. Local fixture flags must remain false.
The existing scheduler runs NFO updates at 01:45, 07:45, 13:45 and 19:45 IST.

`npm run build` checks the TypeScript build. `npm test` runs API/calculation tests;
some NFO tests additionally require a configured isolated local PostgreSQL
database. The historical [local NFO guide](../Schedular/docs/amfi-nfo-local.md)
also describes helper scripts available only in the full application workspace.
