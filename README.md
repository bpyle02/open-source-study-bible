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
| `bibles/` | Gzip-compressed Bible translation JSON files. See [bibles/README.md](bibles/README.md). |
| `commentaries/` | Gzip-compressed commentary sources. See [commentaries/README.md](commentaries/README.md). |
| `sermons/` | Gzip-compressed sermon archives. See [sermons/README.md](sermons/README.md). |
| `cross-references/` | Compressed JSON cross-reference sources. See [cross-references/README.md](cross-references/README.md). |
| `footnotes/` | Per-translation footnote data. See [footnotes/README.md](footnotes/README.md). |
| `interlinear/` | Interlinear source data. |
| `book-introductions/` | Reserved for book introduction data. |
| `markup/` | User verse markup (private, Git-ignored). |
| `legacy/` | Archived Flask application and old reader UI. Kept for reference and migration. |
| `cache/` | Generated SQLite reader database (Git-ignored). |
| `content-output/` | Generated bundles and validation reports (Git-ignored). |

## Run the rebuild (M2/M3)

Copy `.env.example` to `.env` and adjust the values for your environment:

```sh
cp .env.example .env
```

From the project root:

```sh
npm install
npm run build
```

Start PostgreSQL and import the public bundle:

```sh
npm run api:import-bundle
npm run api:serve
```

In another terminal:

```sh
npm run client:dev
```

Then open [http://127.0.0.1:5173](http://127.0.0.1:5173). The Vite dev server
proxies API requests to `http://127.0.0.1:3000`.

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

The `.json.gz` files are gzip-compressed UTF-8 JSON. Keep the schemas and IDs
described in the README files inside each data folder. Check the source and
applicable license before redistributing or modifying Bible, commentary,
sermon, or reference content.

## Documentation

- [Milestone 0](docs/milestone-0/README.md) — product, architecture, baseline
- [Milestone 1](docs/milestone-1/README.md) — content pipeline, bundles, search
- [Milestone 2](docs/milestone-2/README.md) — hosted read API and PostgreSQL import
- [Milestone 3](docs/milestone-3/README.md) — responsive reader and PWA
- [Roadmap](docs/roadmap.md) — full proposed sequence through production release