# Milestone 2: hosted read API and PostgreSQL library import

Status: **complete (local development only)**. The owner authorized
implementation after directing that M1 parity remain data/search only and UI be
deferred. Hosting, security, and production service decisions remain open. M2
does not implement reader UI, user authoring, synchronization, or production
launch. The M3 reader client is implemented and tested against this API.

See [`../roadmap.md`](../roadmap.md) for the full proposed sequence through
production release.

## Scope

- Implement the Fastify + TypeScript read API using PostgreSQL.
- Import versioned, allowlisted library bundles into normalized hosted tables
  and PostgreSQL search projections.
- Expose versioned contracts for Bible passage reading, study-source retrieval,
  references, interlinear/Strong's lookup, and lexical search.
- Preserve attribution, public/private boundaries, and local-only source policy.
- Verify SQLite/PostgreSQL relevance parity using the shared query contract.

## Out of scope

- Reader UI or PWA implementation (planned for M3).
- User-authored content endpoints or cloud storage.
- Accounts or synchronization.
- Production hosting or public content release.
- Semantic/AI search.

## Starting point

- Milestone 0 architecture and license decisions are in
  [`../milestone-0/README.md`](../milestone-0/README.md) and
  [`../milestone-0/licensing.md`](../milestone-0/licensing.md).
- Milestone 1 bundle/search schema and data/search parity evidence are in
  [`../milestone-1/README.md`](../milestone-1/README.md),
  [`../milestone-1/search-and-storage-schema.md`](../milestone-1/search-and-storage-schema.md),
  and [`../milestone-1/validation.md`](../milestone-1/validation.md).
- PostgreSQL integration tests currently use a disposable local PostgreSQL 15
  container; this is not a hosted service or production configuration.

## Implementation progress

- Added `@ossb/api`, a Fastify + TypeScript read API for catalog metadata,
  translations/books/chapters, commentary, introductions, footnotes,
  cross-references and notes, sermons, interlinear data, and routed lexical,
  passage, and Strong's search.
- Added a transaction-based bundle importer. It verifies bundle hashes and
  schema before replacing the active PostgreSQL library, checks the PostgreSQL
  migration version, imports normalized render payloads, and copies the
  search/interlinear/reference index.
- Imported the current full 10-source public bundle into the local PostgreSQL
  15 test schema: 132,507 search documents, 2,378 Bible chapters, 3,175
  commentary chapters, 1,011,672 cross-reference edges, and 443,625 interlinear
  words.
- Smoke-tested the live local API against that full dataset: library catalog,
  Psalm 119 passage, Genesis commentary, cross-references, interlinear, and
  lexical search returned data.
- Added an end-to-end test that creates a tiny verified bundle, imports it to
  PostgreSQL, and exercises the read API. PostgreSQL 15 and SQLite relevance
  contract tests pass.
- Published the current read contract in [`openapi.yaml`](openapi.yaml).
- Added `.github/workflows/ci.yml` to run the full workspace suite with a
  PostgreSQL 15 service; the workflow still needs its first remote CI run.
- Verified full-bundle PostgreSQL plans on the local container: lexical search
  uses the GIN vector index, passage cross-reference lookup uses its covering
  b-tree index, and Bible chapter lookup uses its primary key.

The full import/API smoke test is local validation only. The importer currently
uses a single transaction and table truncation, so a production availability
strategy and realistic import/load tests remain necessary before hosting.

### Local PostgreSQL plan sample

On this development machine with the full bundle imported:

| Query | Plan | Execution |
| --- | --- | ---: |
| `forgiveness` FTS, limit 20 | GIN bitmap index + heap scan | 0.529 ms |
| Psalm 119:1 cross-references | Covering b-tree index-only scan + small sort | 0.144 ms |
| BSB Psalm 119 chapter | Primary-key index scan | 0.063 ms |

These are smoke measurements, not service-level objectives. Owner-approved
latency, concurrency, and import-downtime budgets are still needed.

## Local development

The API does not start PostgreSQL. Start a PostgreSQL server first, then point
`DATABASE_URL` at it.

```powershell
cp .env.example .env
# Edit .env to set DATABASE_URL to a reachable PostgreSQL database

npm install
npm run build
npm run content:bundle
npm run content:activate -- --bundle-id <bundle-id>
npm run api:import-bundle
npm run api:serve
```

`api:import-bundle` imports the active verified bundle by default; you can pass
an explicit bundle directory. It also creates the PostgreSQL schema/tables.
`api:serve` does not create tables, so run the import first against the same
`DATABASE_URL` the API uses. The API binds to `127.0.0.1:3000` by default. Set
`HOST` and `PORT` to override for local integration testing. This is not a
production deployment recipe.

## Owner decisions required before hosting or staging

- Hosting provider/region, operating budget, and database backup/retention
  targets.
- API authentication and abuse/rate-limit policy for public read endpoints.
- Staging environment and who may approve a production deployment.
- Performance and availability targets.

## Exit checklist

- [ ] Hosting, authentication/abuse policy, staging ownership, and service
  performance targets are approved.
- [x] Bundle-to-PostgreSQL import is repeatable, versioned, transactional, and
  hash-verified.
- [x] Read API contracts and error/pagination behavior are documented.
- [x] PostgreSQL and SQLite pass the same relevance contract on integration
  databases.
- [x] Passage, source, reference, interlinear, and lexical endpoints return
  allowlisted data with release attribution.
- [x] Query plans use documented indexes: verified against the full 10-source
  PostgreSQL import (GIN vector search, covering b-tree cross-reference lookup,
  primary-key chapter lookup). Owner-approved latency/concurrency/import-downtime
  budgets remain to be set.
- [x] The PostgreSQL-backed CI workflow is configured; it still needs its first
  remote run.
- [ ] A staging deployment is accepted; no production release is implied.
