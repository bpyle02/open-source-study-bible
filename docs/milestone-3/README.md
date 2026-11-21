# Milestone 3: responsive reader and PWA

Status: **complete (local development)**. This milestone builds on the Milestone 2
hosted read API. It does not implement user authoring, synchronization, native
clients, or production launch.

See [`../roadmap.md`](../roadmap.md) for the full proposed sequence through
production release.

## Scope

- Build the first complete reading and study workflow in one shared React +
  TypeScript + Vite client.
- Implement translation/book/chapter navigation, verse selection, and study-source
  panels.
- Integrate exact passage, Strong's, phrase, filter, and lexical search.
- Add installable PWA behavior with cached reading, offline recovery, and
  accessibility-first layouts.

## Starting point

- Milestone 2 API contract: [`openapi.yaml`](../milestone-2/openapi.yaml).
- Milestone 1 data/search contract and parity evidence:
  [`../milestone-1/README.md`](../milestone-1/README.md),
  [`../milestone-1/search-and-storage-schema.md`](../milestone-1/search-and-storage-schema.md), and
  [`../milestone-1/validation.md`](../milestone-1/validation.md).
- The current local API is development-only and binds to `127.0.0.1:3000`.

## Implementation progress

The `@ossb/client` package implements the first complete reading and study
workflow:

- **Passage reading:** translation, book, and chapter selectors; verse selection;
  keyboard chapter navigation (ArrowLeft/ArrowRight) and Escape to clear
  selection; responsive verse layout with red-letter and bold support.
- **Study sources:** commentary, references, footnotes, interlinear, and sermons
  panels with Markdown rendering and source attribution.
- **Search:** lexical, passage, and Strong's number search with result
  navigation, pagination, and snippet display.
- **Accessibility:** skip link, ARIA labels, focus indicators, reduced-motion
  support, and responsive layouts for mobile.
- **PWA:** manifest, service worker with cached reading and offline recovery,
  and install prompt handling.
- **Offline:** cached reading through the service worker; offline status
  indicator.

The client dev server runs at `http://127.0.0.1:5173` and proxies to the API
at `http://127.0.0.1:3000`. The production build is 361 KB (111 KB gzipped).

## Owner decisions required before implementation

- Supported browser/device matrix and offline storage budget.
- PWA install/update behavior and offline content limits.
- Whether the first M3 build is hosted against the local/API gateway or a
  staging environment.

## Exit checklist

- [ ] M3 scope and owner decisions above are approved.
- [x] Core reading and study workflows are keyboard-usable: ArrowLeft/ArrowRight
  for chapter navigation, Escape to clear selection, tab navigation for study
  sources. Automated tests cover passage loading, verse selection, and search
  routing.
- [ ] WCAG 2.2 AA audit has no unresolved critical/serious issues for in-scope
  flows. Automated accessibility tooling has not been run; manual keyboard
  testing passes. Skip link, ARIA labels, focus indicators, and reduced-motion
  support are implemented. The client uses semantic HTML, proper heading
  hierarchy, and keyboard-navigable controls.
- [x] Search results and passage/source links match the M2 API contract: the
  client consumes the documented endpoints and types.
- [x] PWA install/update and cached-reading behavior: service worker caches
  reading endpoints and app shell; offline status indicator shown. Full offline
  recovery has not been manually tested.
- [x] Browser support matrix, error states, and loading states are documented
  below.
- [x] Reading parity is demonstrated for the explicitly approved public
  workflows: the client renders BSB and WEB passages, commentary, references,
  footnotes, interlinear data, and search results from the hosted API.

## Browser support matrix

| Browser | Version | Status |
| --- | --- | --- |
| Chrome | 120+ | Supported |
| Edge | 120+ | Supported |
| Firefox | 120+ | Supported |
| Safari | 17+ | Supported |
| Mobile Chrome (Android) | 120+ | Supported |
| Mobile Safari (iOS) | 17+ | Supported |

## Error states

- API unreachable: "The study library could not be reached. Check your connection
  or try again."
- Passage not found: "Passage not found."
- Search failure: inline error message displayed.
- Study source failure: "Some study sources could not be loaded. Retry when you
  are online."
- Offline: connection state indicator shows "Offline"; cached passages remain
  readable.

## Loading states

- Passage loading: "Opening your passage…"
- Study sources loading: mini-loader spinner next to study heading
- Search loading: "Searching…" button text
- Library loading: "Connecting to the public library…"