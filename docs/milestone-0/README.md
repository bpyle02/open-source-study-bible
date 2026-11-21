# Milestone 0: product, architecture, and baseline

Status: **complete**. This milestone establishes decisions and evidence for
the rebuild; it does not replace the current reader or change its source data.

The working decisions below follow the architecture discussed with the project
owner. They can be revisited before Milestone 1 if a requirement or content
license makes them unsuitable.

## Scope

- Record the cross-platform, privacy, offline, accessibility, and search
  decisions that guide implementation.
- Establish a repeatable, read-only baseline for the current SQLite cache and
  public source archives.
- Inventory redistribution terms and distinguish verified evidence from
  assumptions.
- Identify blockers that must be resolved before public hosting or app-store
  distribution.

Milestone 0 does **not** implement the new client, migrate user content, deploy
a service, or modify the existing database schema.

## Working architecture decisions

| ID | Decision | Consequence |
| --- | --- | --- |
| M0-001 | Use one responsive React + TypeScript + Vite interface for web, Tauri desktop, and Capacitor mobile. | One accessible UI is maintained. A separate Expo/React Native UI is not part of the initial rebuild. |
| M0-002 | Provide an installable PWA, with online library access first and cached reading as the initial web-offline scope. | The complete library is not downloaded to every browser. Full offline library bundles target installed apps first. |
| M0-003 | Use Fastify + TypeScript for the hosted API and PostgreSQL for hosted data. | API contracts and domain logic can be shared with TypeScript clients. The current Flask app remains the migration reference. |
| M0-004 | Use SQLite + FTS5 for installed/offline search and PostgreSQL full-text search for hosted search. | No separate search cluster is required initially. Search implementations share contracts and relevance tests, not SQL. |
| M0-005 | Build immutable, versioned library bundles ahead of time. | Clients do not decompress the entire source library or construct a database at startup. Bundles have content hashes and schema versions. |
| M0-006 | Keep immutable public library content separate from private user data and derived indexes. | Private notes, markup, and user-authored documents never enter public source archives or public search indexes. |
| M0-007 | Preserve local-only use. Optional accounts and synchronization are part of the rebuild, but reading and authoring remain possible without an account. | A user can read and author locally without creating an account. Export and backup precede synchronization. |
| M0-011 | Include an optional account and synchronization model for user content. | Stable IDs, revisions, tombstones, conflict handling, and export/backup are required before sync is enabled. |
| M0-008 | Implement reference-aware lexical search before semantic/AI search. | Exact passages, Strong's numbers, phrases, filters, and typo handling are the initial relevance contract. External embedding of private content is prohibited without explicit consent. |
| M0-009 | Target WCAG 2.2 AA and test keyboard and assistive-technology workflows throughout implementation. | Accessibility is an acceptance criterion, not a final polish task. |
| M0-010 | Keep the existing application usable until the replacement demonstrates feature and migration parity. | Development can proceed incrementally without a destructive big-bang migration. |

## Initial product boundaries

### In scope for the rebuild

- Existing passage reading, study sources, markup, and user authoring.
- Search across Bibles, commentaries, sermons, footnotes, introductions,
  cross-reference notes, interlinear data, and supported private user content.
- Installed desktop/mobile offline bundles.
- Stable source IDs, complete passage ranges, source provenance, and
  reproducible migrations.

### Deferred

- A separate fully native mobile UI.
- Full-library offline storage in every web browser.
- Collaborative editing and real-time multi-user presence.
- Semantic/AI search unless lexical relevance testing demonstrates a need.
- Modular per-source downloads until complete bundle sizes are measured.

### Explicit privacy boundary

Existing `user-*.json.gz` archives and `markup/*.json.gz` are private local
content. They must not be committed into a public library release, uploaded
during inventory or benchmarking, or included in public search results. The
baseline report includes only aggregate private-file counts and byte totals.

## Current baseline

Generated evidence is stored in [`baseline.json`](baseline.json). Reproduce it
from the repository root with:

```sh
python scripts/milestone0_baseline.py --runs 5
```

For a faster run that skips gzip expansion and source SHA-256 hashes:

```sh
python scripts/milestone0_baseline.py --fast
```

The benchmark uses only the Python standard library, opens SQLite with a
`mode=ro` URI and `PRAGMA query_only=ON`, and never imports `app.py`. Timings
are warm-OS-cache, single-process local measurements, not production SLAs.
Run-to-run comparisons should use the same machine, database, source manifest,
and run count.

### Snapshot from the checked-in report

| Measurement | Current value |
| --- | ---: |
| Generated SQLite cache | 269,238,272 bytes |
| Non-user source archives | 21 files |
| Non-user compressed source bytes | 132,083,599 |
| Non-user expanded gzip bytes | 662,810,475 |
| Bible chapter rows | 2,378 |
| Commentary chapter rows | 10,334 |
| Sermon rows, including local user rows in the cache | 816 |
| Cross-reference edges | 1,011,672 |
| Cross-reference notes | 30,557 |
| Cache schema version | 11 |
| Cache manifest matches current discovered sources | Yes |

The source inventory excludes private user archives from per-file details. The
SQLite table counts describe the current local cache and therefore include its
local user commentary and sermon rows.

### Query-plan findings

All three sampled passages (`GEN 1`, `PSA 119`, and `JHN 3`) currently produce:

- `SCAN cross_references` plus a temporary B-tree for ordering.
- `SCAN cross_reference_notes` plus a temporary B-tree for ordering.
- Indexed primary-key lookup for compressed Bible chapter payloads.
- Indexed commentary-book and sermon-reference lookup paths.

In the recorded five-run sample:

| Operation | Passage | Results | p95 |
| --- | --- | ---: | ---: |
| Cross-references by chapter | Psalm 119 | 5,801 edges | 58.235 ms |
| Cross-reference notes by chapter | John 3 | 36 notes | 10.134 ms |
| Commentaries fetch and decode | Psalm 119 | 10 source rows | 17.463 ms |
| Bible chapter fetch and decode | Psalm 119 | 176 verses | 0.336 ms |

These values are a baseline for comparison, not guarantees. The query plans
are the stronger evidence: chapter requests scan the full cross-reference
tables even when few rows are needed.

## Content and redistribution gate

See [`licensing.md`](licensing.md) for the source-by-source inventory. Public
hosting and bundled application releases are limited to content whose
redistribution terms are documented and whose attribution obligations are
carried into the product. Unresolved sources remain local-only or excluded;
they are not presumed distributable because their original authors are
historical or because a scraper/converter was able to obtain them.

This is an engineering provenance review, not legal advice. Ambiguous or
conflicting terms require owner review and, where necessary, permission from
the rights holder or qualified legal review.

## Owner decisions recorded

- Guzik and NET translation notes remain in the owner's local build and are
  excluded from public releases and public search indexes.
- Treasury of Scripture Knowledge, Calvin, commentary-critical /
  Jamieson-Fausset-Brown, and Luther Galatians are treated as public domain and
  must not be replaced.
- Barnes, Gill, Luther selected passages, Poole, Ryle, Spurgeon commentary,
  Treasury of David, Wesley, and Spurgeon sermons remain unresolved until their
  digitization provenance is verified or they are replaced.
- Optional accounts and synchronization are included in rebuild scope.
- Milestone 1 scope approved: implement the content pipeline, immutable versioned
  library bundles, and reference-aware lexical search for allowlisted public
  sources only; unresolved historical sources remain local-only; Guzik and NET
  notes remain excluded from public releases and public search indexes.

## Exit checklist

- [x] Working stack and product decisions recorded.
- [x] Read-only repeatable baseline script added.
- [x] Database counts, source sizes, source hashes, query plans, and timings captured.
- [x] Public/private content boundary documented.
- [x] Source redistribution inventory completed for local repository evidence.
- [x] Official-source verification completed for Guzik, OpenBible, TSK, and NET; remaining historical sources are marked unresolved.
- [x] Verify the remaining historical-source digitization provenance or replace those sources. (Verified: no durable redistribution terms found; sources remain unresolved and local-only.)
- [x] Public-release allowlist and required attribution text reviewed by the project owner.
- [x] Owner decisions recorded for Guzik, NET notes, TSK, Calvin, commentary-critical, and Luther.
- [x] Milestone 1 scope approved after open decisions and licensing blockers are reviewed. (Approved: proceed with allowlisted public sources only; unresolved sources stay local-only.)
