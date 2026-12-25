# Open Source Study Bible

A local-first Bible study application with passage reading, commentaries,
sermons, cross-references, footnotes, interlinear data, and persistent verse
markup. The project is being rebuilt as a cross-platform TypeScript application
with a Fastify API, PostgreSQL hosting, SQLite offline bundles, and a React
client.

## Current status

- **Milestone 0** (product, architecture, baseline): complete.
- **Milestone 1** (content pipeline, bundles, lexical search): complete for
  local development.
- **Milestone 2** (hosted read API and PostgreSQL import): complete for local
  development.
- **Milestone 3** (responsive reader and PWA): complete for local development.

See [`docs/roadmap.md`](docs/roadmap.md) for the full proposed sequence through
production release.

## Project layout

| Path | Contents |
| --- | --- |
| `packages/` | TypeScript workspaces: `domain`, `content-pipeline`, `search`, `api`, `client`. |
| `docs/` | Milestone documentation, schemas, validation evidence, and roadmap. |
| `scripts/` | Read-only baseline and utility scripts. |
| `esword/` | e-Sword modules (`.bblx`, `.bbli`, `.cmtx`, `.cmti`, `.refx`, `.refi`, `.lexx`). See [esword/README.md](esword/README.md). |
| `deprecated/` | Data from the previous setup (JSON `.gz` Bibles, commentaries, sermons, cross-references, footnotes, interlinear, and markup). See [deprecated/README.md](deprecated/README.md). |
| `legacy/` | Archived Flask application and old reader UI. Kept for reference and migration. |
| `cache/` | Generated SQLite reader database (Git-ignored). |
| `content-output/` | Generated bundles and validation reports (Git-ignored). |

## Run the rebuild (M2/M3)

### Prerequisites

- Node.js 20+ and npm.
- A running PostgreSQL server (local install or Docker). The API does not start
  PostgreSQL for you; it connects to the database named by `DATABASE_URL`.

### 1. Configure environment

Copy `.env.example` to `.env` and set `DATABASE_URL` to a reachable PostgreSQL
database:

```sh
cp .env.example .env
```

PowerShell:

```powershell
Copy-Item .env.example .env
```

Example local connection string (matches `.env.example`):

```text
DATABASE_URL=postgres://user:password@localhost:5432/study_bible
```

### 2. Start PostgreSQL

Use any PostgreSQL 15+ server that is reachable from your machine. With Docker
(and Docker Desktop running):

First time only - create the container:

```sh
docker run --name ossb-pg \
  -e POSTGRES_PASSWORD=password \
  -e POSTGRES_USER=user \
  -e POSTGRES_DB=study_bible \
  -p 5432:5432 \
  -d postgres:15
```

PowerShell:

```powershell
docker run --name ossb-pg -e POSTGRES_PASSWORD=password -e POSTGRES_USER=user -e POSTGRES_DB=study_bible -p 5432:5432 -d postgres:15
```

If the `ossb-pg` container already exists (from an earlier setup), do **not**
run `docker run` again - it fails with a name conflict. Start the existing
container instead:

```sh
docker start ossb-pg
```

```powershell
docker start ossb-pg
```

Check that PostgreSQL is listening before continuing:

```powershell
docker ps --filter name=ossb-pg
Test-NetConnection localhost -Port 5432
```

`Test-NetConnection` should report `TcpTestSucceeded : True`.

The user, password, and database in `DATABASE_URL` must match the container's
`POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` values. If port 5432 is
already taken by another PostgreSQL, map a different host port
(`-p 5433:5432`) and update `DATABASE_URL` accordingly.

#### "Database connection refused"

This means the API could not open a TCP connection to the host/port in
`DATABASE_URL`. Check, in order:

1. Docker Desktop (or your PostgreSQL service) is running.
2. The container is running: `docker ps --filter name=ossb-pg`. If it is listed
   as `Exited`, run `docker start ossb-pg`.
3. Nothing else is expected on the port: `Test-NetConnection localhost -Port 5432`.
4. `DATABASE_URL` uses the right host and port (`localhost:5432` in the example).

After the database is reachable, restart `npm run api:serve` (or just reload the
API page) - it reconnects on its next request. If the API then reports a missing
schema, run `npm run api:import-bundle`.

### 3. Install and build

```sh
npm install
npm run build
```

### 4. Build and activate a public content bundle

The API serves data imported from a verified public bundle. Build one from the
allowlisted sources, then activate it:

```sh
npm run content:bundle
npm run content:activate -- --bundle-id <bundle-id>
```

Use the bundle ID printed by `content:bundle` (it is also the directory name
under `content-output/bundles/`).

Current note: the public bundle contains only sources with a recorded
license/provenance and an allowlist entry. Other readable e-Sword modules can be
made available locally with `npm run content:local-bundle` and
`npm run api:import-local-bundle`; these bundles are explicitly marked local and
are not public releases. Product-key encrypted `.bblx`/`.cmtx` modules are
detected and skipped; use an unlocked copy from the publisher. See
[esword/README.md](esword/README.md).

### 5. Import the bundle into PostgreSQL and start the API

Import first (this creates the PostgreSQL schema/tables and loads the active
bundle). `api:serve` does **not** create tables.

```sh
npm run api:import-bundle
```

Then start the API:

```sh
npm run api:serve
```

`api:import-bundle` imports the active bundle by default. You can also pass an
explicit bundle directory:

```sh
npm run api:import-bundle -- content-output/bundles/<bundle-id>
```

### Local-only modules

To read modules that are readable but not allowlisted for public release, use
the local bundle workflow instead of steps 4–5:

```sh
npm run content:local-bundle
npm run content:activate -- --bundle-id <bundle-id>
npm run api:import-local-bundle
```

`content:local-bundle` includes readable local-only/unresolved sources and skips
encrypted ones with a warning. `api:import-bundle` deliberately refuses local
bundles; `api:import-local-bundle` passes the required explicit flag. The public
bundle workflow and release gate are unchanged.

The API listens on `http://127.0.0.1:3000` by default (`HOST`/`PORT` in `.env`).

### Module management

Open **Settings → Manage modules** to see every e-Sword module in `esword/`:

- **Active** modules are the ones the imported library uses.
- **Inactive** modules show the reason: product-key encryption, a duplicate
  RTF file superseded by its HTML variant, a format with no importer yet,
  public-release gating, or simply not being in the imported bundle.
- Selecting a module shows its metadata, SQLite database information, tables
  with columns and sample rows, and the database schema (DDL) when available.

The API reads the folder from `OSSB_ESWORD_DIR` (default `esword/` in the
working directory). The Docker Compose API service mounts `esword/` read-only.

If the API returns `relation "active_library" does not exist` (or the client
shows "Database schema is missing"), the import was not run against the same
`DATABASE_URL` the API is using. Re-run `npm run api:import-bundle` with the
correct `.env`, then restart/refresh.

### 6. Start the client

In another terminal:

```sh
npm run client:dev
```

Then open [http://127.0.0.1:5173](http://127.0.0.1:5173). The Vite dev server
proxies `/api` requests to `OSSB_API_PROXY_TARGET` (default
`http://127.0.0.1:3000`).

### Run everything with Docker Compose

Instead of steps 2-6, the database, API, and client can run as containers:

```sh
docker compose up -d
```

This starts PostgreSQL, then an import step that only writes what changed
(restarts with an unchanged library are a no-op), and serves:

| Service | URL |
| --- | --- |
| App | [http://localhost:5173](http://localhost:5173) |
| API | [http://localhost:3100](http://localhost:3100) |
| PostgreSQL (optional host access) | `localhost:5433` |

The import service watches `esword/`:

- If the folder is unchanged since the last build, the bundle is not rebuilt
  and nothing is imported.
- If modules were added, removed, or replaced, it rebuilds the local bundle
  (unchanged modules come from a normalized cache, so only new files are
  parsed) and imports **only the new or changed sources** into PostgreSQL.

`content-output/` is mounted so the bundle, its cache, and the active pointer
persist between runs. This compose stack is for local use.

Useful commands:

```sh
docker compose ps                  # status
docker compose logs -f import      # see what the import step did
docker compose logs -f api         # API logs
docker compose up -d --build       # rebuild after code changes
docker compose run --rm -e OSSB_FORCE_IMPORT=1 import  # force a reimport
docker compose down                # stop (keeps the database volume)
docker compose down -v             # stop and delete the database volume
```

Ports and credentials can be overridden with `OSSB_CLIENT_PORT`,
`OSSB_API_PORT`, `OSSB_DB_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and
`POSTGRES_DB`.

### Client UI (shadcn/ui)

The client uses [shadcn/ui](https://ui.shadcn.com) components (Radix UI
primitives styled with Tailwind CSS v4). Components live in
`packages/client/src/components/ui/` and are owned by this repo, so edit them
directly. Theme colours are CSS variables in `packages/client/src/styles.css`.
To add another component from packages/client:

```sh
npx shadcn@latest add <component>
```

Then replace any `from "cn"` import with `from "@/lib/utils"` and check that
Radix data attributes (`data-[state=active]`, `data-[orientation=…]`) are used
in the component classes.

## Run the legacy Flask app

The legacy Flask reader has been moved to `legacy/`. Python 3.9 or newer is
recommended. Install Flask if it is not already available:

```sh
python -m pip install Flask
```

From the `legacy/` directory, start the app:

```sh
cd legacy
python app.py
```

Then open [http://127.0.0.1:5000](http://127.0.0.1:5000).

## Testing

```sh
npm test
```

For PostgreSQL integration tests (requires a running PostgreSQL instance):

```sh
$env:OSSB_TEST_POSTGRES_URL = "postgres://user:password@host:port/database"
npm run test:postgres
```

## Data and contributions

Bible and commentary content is imported from e-Sword modules in `esword/`.
Modules are read in place and stay local-only until their licence is confirmed
and their ID is allowlisted. See [esword/README.md](esword/README.md) for the
supported formats and the release steps. The data in `deprecated/` is no longer
imported. Check the source and applicable license before redistributing or
modifying Bible, commentary, sermon, or reference content.

## Documentation

- [Milestone 0](docs/milestone-0/README.md) — product, architecture, baseline
- [Milestone 1](docs/milestone-1/README.md) — content pipeline, bundles, search
- [Milestone 2](docs/milestone-2/README.md) — hosted read API and PostgreSQL import
- [Milestone 3](docs/milestone-3/README.md) — responsive reader and PWA
- [Roadmap](docs/roadmap.md) — full proposed sequence through production release