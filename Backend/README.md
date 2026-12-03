# Backend API

Run `npm run build` and `npm start` here, or use `npm run dev` for development.
The TypeScript API, routes, calculations, tests, and public database CA are in this folder.

The existing shared environment stays in `../Schedular/.env`; `SIF_ENV_FILE` can select a different file relative to `Schedular`, or an absolute path. Existing API role overrides continue to apply. The old, unused `.env` inside this folder is preserved.

Internal scheduling is enabled only by `INTERNAL_SCHEDULERS_ENABLED=true` and the existing dedicated worker credentials. It launches Python entry points in `../Schedular/scripts/`. The standalone Windows tasks use the same scheduler folder. Flutter calls the existing HTTP endpoints; its URLs and Dart package name are unchanged.

After building, `node scripts/verify-layout.mjs` performs read-only checks of worker paths, existing monitor output, database health, and API responses. It requires the existing private environment and access to the database.

The Docker build context is the workspace root: `docker build -f Backend/Dockerfile .`. Render configuration is in `../render.yaml`. See the [workspace instructions](../README.md) for the folder map and runtime paths.

Run `npm test` for the API and calculation suites. Test files run at concurrency two to avoid overwhelming the small database pool. The normal API integration tests work with the existing read-only role. The misconfigured-plan regression overlays a row in read-only SELECT queries; it does not need an UPDATE grant. Live scheduler and calculation-write tests remain explicitly opt-in.
