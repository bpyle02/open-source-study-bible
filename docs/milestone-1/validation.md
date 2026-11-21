# Milestone 1 public-source validation evidence

The public-source validation imports only sources on the Milestone 0 release
allowlist. Private user archives are not emitted in the report.

Reproduce the report from the repository root:

```sh
npm run content:validate-public -- --output content-output/public-validation-report.json
```

`content-output/` is generated and Git-ignored. The validator opens the current
SQLite cache read-only. It compares row counts for archive kinds represented in
the legacy cache, and reports explicit exceptions where the old schema cannot
prove parity.

## Current result

Validation completed on 2026-11-13:

| Result | Count |
| --- | ---: |
| Allowlisted sources | 10 |
| Cache count matches | 5 |
| Count mismatches | 0 |
| Documented cache/schema exceptions | 5 |

The matching cache comparisons are BSB, World English Bible, Matthew Henry,
OpenBible cross-references, and TSK cross-references. Bible comparisons cover
books and chapters; commentary comparison covers books and chapters;
cross-reference comparisons cover edges and notes.

Documented exceptions:

- Calvin, Jamieson-Fausset-Brown, and Luther Galatians are owner-confirmed public
  sources, but the legacy cache does not load these `.gz` archives.
- BSB footnotes and interlinear data are successfully normalized, but the legacy
  cache has no standalone tables for these data kinds.

Therefore the result is **pass with documented exceptions**.

## Bundle evidence

The full local allowlisted bundle was built and activated using:

```sh
npm run content:bundle -- --output content-output/bundles
npm run content:activate -- --bundle-id <bundle-sha256> --output content-output/bundles
```

The generated directory contains normalized per-source JSON, `library.sqlite`,
and `bundle.manifest.json`. The manifest records source and artifact SHA-256
hashes, sizes, schema version, provenance, license status, and attribution.
Build outputs are local/ignored and are not source-controlled releases.

The current local bundle ID is
`1cabd3ab7c0de6048dc1626a5da23ca0925be199912c7bb5f4f468b829c3baa9`.
Its `library.sqlite` artifact is 595,779,584 bytes. The bundle has 62,184 Bible
search documents, 34,782 commentary entries, 131 book introductions, 30,557
cross-reference notes, 4,853 footnotes, 443,625 interlinear words, and
1,011,672 structured cross-reference edges. User-owned and unresolved sources
are absent.

## Data/search migration parity

Reproduce the parity report from the repository root:

```sh
npm run content:parity -- --output content-output/migration-parity-report.json
```

This opens the current Flask cache and active bundle database read-only. It
compares searchable Bible verse tokens, Matthew Henry entry text,
OpenBible/TSK edges and notes, BSB footnote coverage, and interlinear/Strong's
index counts.

Current result: **8 matches, 0 mismatches, 1 documented exception**.

- BSB and WEB: all nonempty searchable verse tokens match. Five empty or
  footnote-only WEB verses are intentionally omitted from FTS.
- Matthew Henry: all 4,124 commentary entries match.
- OpenBible and TSK: all 1,011,672 edges and 30,557 notes match. The old cache
  uses `NAM` for Nahum in 3,192 edges and 47 notes; parity maps this legacy ID
  to canonical `NAH`.
- Interlinear: all 443,625 word rows and 437,587 Strong's links match the source
  archive. The legacy cache has no interlinear tables, so the source archive is
  the comparison reference.
- BSB footnotes: the old rendered cache contains 4,817 attached note references,
  while the standalone archive and new index contain 4,853 notes. The 36
  additional source notes are not attached in legacy verse payloads and remain a
  documented data-model difference.

## PostgreSQL relevance integration

The shared relevance cases, owner isolation, passage routing, and Strong's
lookup passed against PostgreSQL 15 in a disposable Docker test database. The
test container listens only on loopback port 54329 and uses temporary
memory-backed storage; it is a development test service, not a production
database. Rerun the integration suite with:

```powershell
$env:OSSB_TEST_POSTGRES_URL = "postgres://ossb_test@127.0.0.1:54329/ossb_search_test"
npm run test:postgres
```

The integration test creates and drops only a uniquely named test schema. The
`test:postgres` script requires the environment variable to be set.

## Remaining exit gates

- Milestone 2 scope approval remains an owner decision. The owner has directed
  that UI, authoring, markup, and broader feature parity be deferred; confirm
  the next milestone's exact scope after reviewing Milestone 1 and the measured
  596 MB SQLite index size.
