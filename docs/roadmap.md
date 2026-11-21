# Rebuild roadmap: from data/search foundation to production

This roadmap describes the remaining work to deliver a fully working,
production-ready application. It is a plan, not authorization to deploy,
publish content beyond the current allowlist, or incur hosting/store costs.

## Status and scope

- **Milestone 0 — product, architecture, baseline:** complete.
- **Milestone 1 — content pipeline, bundles, lexical search:** engineering exit
  work is complete for the owner's narrowed data/search scope. It has one
  documented BSB footnote difference; see
  [`milestone-1/validation.md`](milestone-1/validation.md).
- **Milestone 2 — hosted read API and PostgreSQL import:** complete for local
  development; hosting/security/performance decisions and staging acceptance
  remain open; no production deployment is authorized.
- **Milestone 3 — responsive reader and PWA:** complete for local development;
  the React client provides reading, study sources, search, keyboard navigation,
  and PWA offline caching. Owner approval and accessibility audit remain open.
- **Milestones 3–7:** proposed and require owner approval before their scope is
  treated as committed.
- Reader UI, authoring workflows, markup, native clients, and synchronization
  have not been implemented. Keep the current Flask application available as
  the comparison/reference system until the relevant replacement flows pass
  acceptance.

The owner has limited the current parity gate to **allowlisted data and search
behavior**. UI and other product features are planned for later milestones.
Semantic/AI search, collaborative editing, and complete-library browser
downloads remain deferred.

## Proposed sequence

| Milestone | Proposed outcome | Depends on |
| --- | --- | --- |
| M2 | [Hosted read API and PostgreSQL library import](milestone-2/README.md) | M1 data/search artifacts; hosting and licensing decisions |
| M3 | Responsive React reader and installable PWA | M2 API contracts; M1 bundle/search contracts |
| M4 | Local-first user content, backup/export, and migration | M3 reader flows; private-data schema |
| M5 | Tauri desktop and Capacitor mobile clients with installed offline libraries | M3/M4 shared client and local storage contracts |
| M6 | Optional accounts and user-content synchronization | M4 stable IDs, export, revisions, tombstones, conflict rules |
| M7 | Production hardening, beta, and staged release | Accepted M2–M6 deliverables; owner release approval |

Milestones can overlap only when their contracts and exit criteria are stable.
No milestone may make accounts or hosting mandatory for local reading or
authoring.

## M2 — hosted read API and PostgreSQL library import

**Goal:** expose the approved public library to the future web client while
preserving the content pipeline as the release source of truth.

### Work

- Implement the approved Fastify + TypeScript API and PostgreSQL schema/migrations.
- Import versioned bundles into normalized hosted tables and search projections;
  avoid startup-time decompression and database construction.
- Define versioned API contracts for library metadata, Bible passages, study
  sources, passage references, interlinear/Strong's lookup, and lexical search.
- Enforce the public-source allowlist, attribution metadata, and private/local-only
  boundaries at the import and API layers.
- Add pagination, validation, structured errors, request limits, and API
  documentation.
- Keep server search and SQLite search behind the same relevance fixtures and
  query contracts.

### Exit checklist

- [ ] Bundle import is repeatable, transactional, versioned, and rejects invalid
  hashes/schema versions.
- [ ] Public API integration tests run against a supported PostgreSQL version.
- [ ] SQLite/PostgreSQL relevance contract passes on the same fixtures, including
  exact phrases, filters, references, Strong's IDs, and pagination.
- [ ] Every public endpoint returns only allowlisted content and carries
  attribution/license metadata needed by clients.
- [ ] Query plans use the documented indexes; performance budgets are agreed
  before API launch.
- [ ] API contract and migration compatibility policy are documented.
- [ ] A staging deployment is tested; production deployment remains a separate
  owner-approved gate.

## M3 — responsive reader and PWA

**Goal:** provide the first complete reading and study workflow in one shared
React + TypeScript + Vite client.

### Work

- Implement passage navigation, translation selection, chapter/verse rendering,
  and deep links.
- Add commentary, sermons, footnotes, cross-reference, introduction, and
  interlinear panels backed by M2 contracts.
- Integrate exact passage, Strong's, phrase, filter, and lexical search.
- Implement cached reading for the PWA; do not silently download the complete
  library to browsers.
- Establish accessible interaction patterns, keyboard navigation, focus
  behavior, reduced-motion support, and responsive layouts from the start.

### Exit checklist

- [ ] Core reading and study workflows are usable by keyboard and tested with
  representative screen readers.
- [ ] WCAG 2.2 AA audit has no unresolved critical/serious issues for in-scope
  flows.
- [ ] Search results and passage/source links match M2 API contracts.
- [ ] PWA install/update behavior and cached-reading behavior work offline and
  recover cleanly when connectivity returns.
- [ ] Browser support matrix, error states, and loading states are documented.
- [ ] Reading parity is demonstrated against the Flask reference for the
  explicitly approved public workflows.

## M4 — local-first authoring, backup, and data migration

**Goal:** restore account-free personal workflows without mixing user data into
public library bundles or indexes.

### Work

- Add local private schemas and UI for markup, quick notes, user commentaries,
  and user sermons.
- Scope private search documents by owner/device; exclude them from public
  bundles, hosted public indexes, diagnostics, and telemetry.
- Provide versioned export/import and backup/restore before introducing sync.
- Build a non-destructive importer for existing `user-*.json.gz` and markup
  archives; preserve stable IDs and source attribution where available.
- Provide rollback and recovery for schema/content migrations.

### Exit checklist

- [ ] A user can read and author without an account or network connection.
- [ ] Existing private archives import with row/content verification and a
  recoverable backup.
- [ ] Export → fresh-profile import preserves content, references, and markup.
- [ ] Private content cannot be queried by another owner or added to a public
  release/index.
- [ ] Data deletion, backup retention, and recovery behavior are documented.

## M5 — installed desktop/mobile clients and full offline bundles

**Goal:** deliver the approved shared client through Tauri desktop and Capacitor
mobile with complete installed-library access.

### Work

- Package the shared client for agreed desktop and mobile OS/version targets.
- Add platform storage adapters for SQLite + FTS5, atomic bundle activation,
  schema upgrades, interrupted downloads, and rollback.
- Decide whether the current approximately 596 MB SQLite index plus normalized
  source files is acceptable for each target; measure install/download/storage
  budgets. Add compression or modular delivery only after owner approval.
- Implement signed/verified update metadata and safe bundle replacement.

### Exit checklist

- [ ] Install, upgrade, downgrade/rollback, and interrupted-update scenarios pass
  on each supported platform.
- [ ] Full offline reading, study sources, and search work after a cold start
  without constructing the library database at startup.
- [ ] Device storage use, download size/time, battery behavior, and minimum OS
  versions meet owner-approved budgets.
- [ ] Desktop/mobile accessibility and platform interaction checks pass.
- [ ] Store signing, privacy disclosures, and review assets are ready before
  submission.

## M6 — optional accounts and synchronization

**Goal:** make synchronization opt-in and additive to the complete local
experience.

### Work

- Select the identity provider, account recovery, hosting/data residency, and
  privacy model before implementation.
- Add stable document IDs, revisions, tombstones, idempotent change feeds, and
  retry behavior.
- Specify conflict resolution per content type; never silently discard edits.
- Make sync status, pause/resume, account disconnect, remote deletion, and
  local-only mode understandable and testable.
- Protect user content in transit and at rest; decide whether stronger
  client-side encryption is required through a threat-model review.

### Exit checklist

- [ ] Sync is explicitly opt-in; local reading and authoring remain complete
  when signed out.
- [ ] Two-device create/edit/delete/conflict/offline/retry tests pass.
- [ ] Duplicate delivery is idempotent and deleted content remains deleted after
  subsequent sync.
- [ ] Account export/deletion and disconnect behavior are verified end-to-end.
- [ ] Security/privacy review accepts the data flow and retention model.

## M7 — production hardening, beta, and release

**Goal:** establish operational, security, legal, accessibility, and support
readiness before public production release.

### Work

- Create isolated development/staging/production environments and documented
  deployment/rollback automation.
- Add secret management, least-privilege service/database roles, TLS, dependency
  and container scanning, SBOM generation, and security-response ownership.
- Configure structured logs, privacy-preserving metrics, error reporting,
  availability/latency alerts, and a user-facing status/incident process.
- Set and measure service objectives, capacity/load limits, rate limits, abuse
  protections, and retention/deletion rules.
- Test database backups and restoration, bundle recovery, release rollback, and
  incident procedures through drills.
- Complete content licensing/attribution review for every shipped source.
  Unresolved historical sources remain excluded unless rights are verified.
- Complete privacy policy/terms, accessibility sign-off, support documentation,
  onboarding, and staged beta feedback.

### Exit checklist

- [ ] Production runbooks, owners, on-call/escalation, SLOs, and rollback
  procedures are approved and rehearsed.
- [ ] Backup restore and disaster recovery meet owner-approved recovery
  objectives.
- [ ] Security review and vulnerability triage have no unaccepted critical
  findings.
- [ ] Load/performance tests meet agreed budgets on production-like
  infrastructure.
- [ ] Privacy, data deletion/export, telemetry, licensing, and attribution
  disclosures are approved.
- [ ] WCAG 2.2 AA and supported platform acceptance evidence is complete.
- [ ] Beta exit criteria pass; production rollout is staged, observable, and
  reversible.
- [ ] Owner explicitly approves public launch.

## Decisions needed before the corresponding milestone

These are intentionally not guessed in this roadmap:

- Hosting provider/region, budget, backup retention, and availability targets
  (M2/M7).
- API authentication/abuse policy and identity provider (M2/M6).
- Browser, desktop, and mobile support matrix and minimum OS versions (M3/M5).
- Acceptable download/install/storage budgets for the measured library bundle
  (M3/M5).
- Sync conflict policy, account deletion/retention, and encryption threat model
  (M6).
- Public launch regions, support model, legal review, and rollout criteria (M7).

## Production-ready definition

The product is production-ready only when the owner-approved platform matrix
passes its milestone exit checklists; reading and account-free authoring work
locally; public content passes licensing and attribution gates; private data is
isolated and recoverable; migration/export paths are verified; accessibility,
security, backup/restore, monitoring, and operational drills pass; and a staged
release can be rolled back safely. Completion of code or a successful local
build alone is not a production-readiness claim.
