# Milestone 1: content pipeline, bundles, and lexical search

Status: **in progress**. This milestone implements the approved Milestone 0
scope: the content pipeline, immutable versioned library bundles, and
reference-aware lexical search for allowlisted public sources only. It does not
deploy a hosted service or migrate user content destructively.

The remaining proposed milestones through production release are in
[`../roadmap.md`](../roadmap.md).

## Scope

- Implement the TypeScript content pipeline for importing, validating, and
  manifesting source archives.
- Build immutable, versioned, content-hashed library bundles for allowlisted
  public sources.
- Implement reference-aware lexical search (exact passages, Strong's numbers,
  phrases, filters, typo handling) over normalized content rows.
- Provide SQLite + FTS5 for installed/offline search and PostgreSQL full-text
  search for hosted search, sharing contracts and relevance tests.
- Keep immutable public library content separate from private user data and
  derived indexes.

Milestone 1 does **not** implement semantic/AI search, collaborative editing,
a separate native mobile UI, or full-library offline storage in every browser.

## Working architecture decisions

| ID | Decision | Consequence |
| --- | --- | --- |
| M1-001 | Reuse the Milestone 0 decisions (M0-001 through M0-011) as the baseline. | No conflicting stack or product decisions are introduced. |
| M1-002 | Content pipeline runs ahead of time to produce bundles; clients never decompress the entire source library or construct a database at startup. | Bundles carry content hashes and schema versions; activation is atomic. |
| M1-003 | Searchable text is stored in normalized rows, not compressed chapter BLOBs. | Search uses GIN/FTS indexes rather than scanning BLOBs. |
| M1-004 | Private user documents live in separate tables with owner scoping and never enter public bundles or public search indexes. | Privacy boundary from Milestone 0 is preserved. |
| M1-005 | Lexical search is implemented before any semantic/AI search. | Exact passages, Strong's numbers, phrases, filters, and typo handling are the initial relevance contract. |

## Initial product boundaries

### In scope for the milestone

- Content pipeline importers for Bible, commentary, sermon, cross-reference,
  footnote, interlinear, and book-introduction archives.
- Manifest generation with source IDs, paths, sizes, hashes, license status, and
  release scope.
- Validation comparing imported counts against the current SQLite cache.
- Immutable bundle format with content hashes and schema versions.
- Reference-aware lexical search and FTS projections.
- Relevance tests shared between SQLite FTS5 and PostgreSQL full-text search.

### Deferred

- Semantic/AI search.
- Collaborative editing and real-time multi-user presence.
- Full-library offline storage in every web browser.
- Modular per-source downloads until complete bundle sizes are measured.
- Hosted service deployment and user-content migration.

### Explicit privacy boundary

Existing `user-*.json.gz` archives and `markup/*.json.gz` are private local
content. They must not be committed into a public library release, uploaded
during inventory or benchmarking, or included in public search results. The
baseline report includes only aggregate private-file counts and byte totals.

## Current baseline

Milestone 1 builds on the Milestone 0 baseline captured in
[`../milestone-0/baseline.json`](../milestone-0/baseline.json). Reproduce it from
the repository root with:

```sh
python scripts/milestone0_baseline.py --runs 5
```

The current cache remains the migration reference. Milestone 1 does not modify
the existing database schema.

Search and storage schema details are in
[`search-and-storage-schema.md`](search-and-storage-schema.md).

## Implementation progress

The `@ossb/search` package now contains:

- A SQLite normalized search-document schema, passage index, FTS5 projection,
  interlinear and cross-reference tables, and insert/update/delete
  synchronization triggers.
- SQLite FTS5 and PostgreSQL full-text query adapters, including safe filters,
  owner-scoped private results, snippets, and score/document-ID keyset cursors.
- Reference-aware routing for Bible passages and Strong's numbers, exact
  interlinear lookup, and bounded one-edit typo suggestions on SQLite.
- A shared relevance contract and fixtures, exercised against SQLite FTS5 and
  PostgreSQL 15.
- Bundle-time search-document generation for Bible verses, commentary entries
  and introductions, sermons, footnotes, and cross-reference notes.

The content pipeline now builds deterministic allowlisted bundles containing
normalized source files and a prebuilt `library.sqlite`; bundle manifests hash
both source data and generated artifacts. A versioned `active.json` pointer is
replaced atomically. Current validation evidence and cache exceptions are
recorded in [`validation.md`](validation.md).

The owner has limited the Milestone 1 parity gate to allowlisted data and search
behavior; reader UI, authoring, markup, and broader feature parity are deferred
to a later milestone.

The first full local bundle measures 595,779,584 bytes for the SQLite database.
Separating structured cross-reference edges from FTS documents reduced the
index substantially. Bundle modularization and compression remain deferred
pending review of this measurement.

## Content and redistribution gate

Public hosting and bundled application releases are limited to the allowlist in
[`../milestone-0/licensing.md`](../milestone-0/licensing.md). Unresolved
sources remain local-only or excluded; they are not presumed distributable.

Milestone 1 ships only allowlisted public sources:

- BSB, BSB interlinear, World English Bible, Matthew Henry, OpenBible
  cross-references, Treasury of Scripture Knowledge, Calvin,
  commentary-critical / Jamieson-Fausset-Brown, and Luther Galatians.

Local-only, excluded from public releases and public search indexes:

- Guzik / Enduring Word, NET translation notes, and all private user content.

Unresolved for public release (local-only):

- Barnes, Gill, Luther selected passages, Poole, Ryle, Spurgeon commentary,
  Treasury of David, Wesley, and Spurgeon sermons.

## Owner decisions recorded

- Milestone 0 owner decisions (Guzik, NET notes, TSK, Calvin,
  commentary-critical, Luther) remain in force.
- Milestone 1 parity is limited to data and search behavior. UI and other
  application features are deferred to a later milestone.
- Unresolved historical sources stay local-only until their digitization
  provenance is verified or they are replaced.
- Optional accounts and synchronization remain in rebuild scope, but reading and
  authoring remain possible without an account.

## Exit checklist

- [x] Content pipeline importers implemented for all allowlisted source kinds.
- [x] Manifest generation produces stable IDs, paths, sizes, hashes, license
  status, and release scope.
- [x] Validation passes for allowlisted sources (imported counts match or
  documented exceptions).
- [x] Immutable versioned bundles produced with content hashes and schema
  versions.
- [x] Bundle activation is atomic and versioned.
- [x] SQLite FTS5 and PostgreSQL full-text search schemas implemented.
- [x] Reference-aware lexical search passes the current SQLite relevance tests.
- [x] Private user content excluded from public bundles and public search
  indexes.
- [x] Relevance tests shared between SQLite and PostgreSQL.
- [x] Data/search migration parity demonstrated against the current application,
  with the BSB footnote-count difference documented.
- [ ] Milestone 2 scope approved after Milestone 1 review.
