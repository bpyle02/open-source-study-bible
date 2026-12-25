# e-Sword modules

This folder holds the e-Sword module files the content pipeline imports. Place
modules here unchanged; the pipeline reads them directly with SQLite and does
not decompress or convert them first.

| Extension | Module type | Imported as |
| --- | --- | --- |
| `.bbli` | Bible, HTML text (e-Sword 11+) | Bible translation |
| `.bblx` | Bible, RTF text (e-Sword 9 and 10) | Bible translation |
| `.cmti` | Commentary, HTML text (e-Sword 11+) | Commentary source |
| `.cmtx` | Commentary, RTF text (e-Sword 9 and 10) | Commentary source |
| `.refi`, `.refx` | Cross-reference books | Discovered; importer not yet connected |
| `.lexi`, `.lexx` | Lexicon / dictionary | Imported; definitions are looked up by Strong's or morphology code |
| `headings.en` | Shared section headings (`Headings` table) | Imported; merged into Bibles that lack their own headings |
| `tsk*.cmti` | Treasury of Scripture Knowledge | Imported as reference notes for the References tab of the verse popup |

When both the `.bblx` and `.bbli` (or `.cmtx` and `.cmti`) forms of the same
module are present, the HTML `.bbli`/`.cmti` form is used and the RTF form is
skipped.

## Unlocked modules from an e-Sword installation

Some e-Sword installs contain unlocked modules that are not in this folder. Copy
the readable ones in with:

```sh
npm run content:import-esword-modules -- --from "C:\Program Files (x86)\e-Sword"
```

Encrypted/premium modules are listed as skipped; they cannot be imported without
the publisher's unlocked copy. The copy helper never overwrites an existing
module unless `--overwrite` is given.

## Module IDs

A module's ID is its file name without the extension, in lower case. For
example, `kjv.bbli` has the ID `kjv`. IDs are how a module is released (see
below), so keep them short and stable.

## Expected layout

The readers were checked against the modules in this folder.

- Commentary modules: `Details` plus either `BookCommentary`/`ChapterCommentary`/
  `VerseCommentary` (`.cmti`) or `Books`/`Chapters`/`Verses` (`.cmtx`). Book
  numbers follow the standard order. Comments are HTML or RTF text. A single
  `Commentary` table with the verse columns is also accepted.
- Bible modules: a `Bible` table (`Book`, `Chapter`, `Verse`, `Scripture`) and a
  `Details` table. Verse 0 rows are chapter headings.

## What imports today

| Module | Result |
| --- | --- |
| `calvin_john_complete_commentary.cmti`, `charles-spurgeon…cmti`, `Early Church Fathers Commentary.cmti`, `dickson.cmti`, `matthew_pool_commentary.cmti` | Imported and public. |
| `BSB_1-2.bbli`, `world_english_bible_red_letter_webr_2003.bbli` | Importable as Bibles. |
| `BSBHebGrkINTPC++.bbli` (interlinear Bible) | Importable. Strong's numbers and Hebrew/Greek words appear inline. |
| Unlocked `.bblx`/`.cmtx` modules (for example `NETBible_ref.bblx`) | Importable as RTF text. |
| `bsb`, `kjv`, `esv`, `net` (and `+` variants) `.bblx` | Product-key encrypted (`sqliteplus_license`). Not decodable here. |
| `gill`, `guzik`, `henry`, `meyer`, `sbc`, `spurgeon`, `tsk`, `wesley` `.cmtx` | Some are encrypted BLOB text; use an unlocked copy from the publisher. |
| `.lexx`, `.lexi`, `.refx` | Discovered; importers not yet written. |

Encrypted modules are detected by the `sqliteplus_license` table and by BLOB
text columns. They are skipped when building a local bundle and stop an
individual import with an error that identifies the module. They are never
imported as empty text. The project does not attempt to bypass e-Sword's product
key access control; obtain an unlocked copy from the publisher instead.

To make readable local-only modules available in the reader (including modules
without a public licence entry), build and activate a local bundle:

```sh
npm run content:local-bundle
npm run content:activate -- --bundle-id <bundle-id>
npm run api:import-local-bundle
```

Local bundles are marked in their manifest. `api:import-bundle` refuses them
unless `--allow-local` is supplied, so the ordinary public workflow stays
gated by the allowlist in `packages/content-pipeline/src/sources.ts`.

If a required table or column is missing, the import fails with the module path
and the missing column names.

## Markup

Scripture and comment text is converted from RTF or HTML, along with e-Sword
inline codes: `<FB>`/`<Fb>` bold, `<FI>`/`<Fi>` italic, `<FR>`/`<Fr>` red
letters, `<TS>`/`<Ts>` headings, `<RF>`/`<Rf>` footnotes, `<CM>` paragraph
breaks, and `<BR>` line breaks.

## Releasing a module

Modules are imported as **local-only** until they are released. A module is
included in a public bundle only when its ID is listed in
`PUBLIC_ALLOWLIST` and given a licence status in `LICENSE_STATUS` and an
attribution in `ATTRIBUTION` in `packages/content-pipeline/src/sources.ts`.
Confirm each module's licence before adding it. Unlisted modules fail closed.
