# SIF application workspace

The application is organised into three source folders:

- `Frontend/`: the Flutter application, assets, platform projects, and Flutter tests. Its Dart package name remains `sif_research`.
- `Backend/`: the Fastify/TypeScript API, calculations, API tests, certificates, and Docker build. The internal scheduler lifecycle stays integrated with the API and starts the workers in `Schedular/`.
- `Schedular/`: NAV ingestion, factsheet extraction, scheduled worker entry points, Windows task installers, the Python environment, shared database schema/migrations, ingestion documentation, and existing local data and logs. `Schedular/SIF/` contains the installed daily factsheet monitor.

## Run the application

From `Backend/`, run `npm run build` and `npm start` (or `npm run dev`). The API continues to load the existing private `Schedular/.env`, including the read-only API role overrides and certificate configuration. `SIF_ENV_FILE` still selects another environment file relative to `Schedular/`; an absolute path also works. The pre-existing `Backend/.env` was not previously loaded and is retained unchanged.

From `Frontend/`, run `flutter run -d chrome`. Development still uses `http://127.0.0.1:3000`; production still uses `https://sif-vb.onrender.com`. `APP_ENV` and `API_BASE_URL` work as before. Folder names do not change the Dart package name or public API routes.

From `Schedular/`, a single NAV check is `.\.venv\Scripts\python.exe scripts\run_nav_sync.py`. A single installed-monitor check is `.\.venv\Scripts\python.exe SIF\monitor.py --once`. Existing Windows tasks retain their daily 11:01:59 IST factsheet and two-hourly NAV schedules. `scripts/update_task_paths.ps1` updates only the actions of already-installed tasks; each existing installer also supports a fresh installation.

## Render

The repository root is now this workspace. `render.yaml` uses `Backend/Dockerfile` with build context `.`. For a manually configured Docker service use an empty Root Directory and Dockerfile Path `Backend/Dockerfile`. A native Node deployment uses Root Directory `Backend`, build command `npm ci && npm run build`, and start command `npm start`. The worker preparation script can bundle `Schedular` from the same commit when Render excludes sibling folders.

The current Render deployment is unchanged until these files are committed, pushed, and redeployed. No new service or paid plan is created by this reorganisation. Environment variables, credentials, API URLs, and schedule times retain their existing meaning. See `Schedular/docs/render-deployment.md` for worker enablement and always-on instance requirements.

## Project references and history

Use `Frontend/`, `Backend/`, and `Schedular/` directly. The old folder aliases and diagnostic profiles have been removed. Windows tasks and Python launchers use the new locations. The Flutter prototype is in `Frontend/design/`; reference documents are in `Backend/docs/reference/`, and the original metadata CSV is in `Schedular/data/reference/`.

The former `Backennd/.git` is now the workspace `.git`, with its commits, remotes, and uncommitted changes preserved. The older nested `db-test` repository history is retained at `.git/legacy-db-test`; inspect it with `git --git-dir=.git/legacy-db-test log`. The move is not committed automatically. Private environment files, downloaded data, caches, and logs remain ignored.
