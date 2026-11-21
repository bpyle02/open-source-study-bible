# Milestone 0 content redistribution inventory

This is an engineering provenance review, not legal advice. It records evidence
found in the repository and, where marked, official source pages. Ambiguous or
conflicting terms require owner review and, where necessary, permission from the
rights holder or qualified legal review.

## General findings

- There is no root `LICENSE`, `COPYING`, or `NOTICE` file in the repository.
- Many archives contain only title, author, and date metadata, with no embedded
  license terms.
- Archived acquisition scripts and raw source manifests are under
  `legacy/old files/`. They are useful provenance evidence but
  are not durable for other checkouts.
- The three commentary archives `calvin.gz`, `commentary-critical.gz`, and
  `luther.gz` are not discovered by the current application because they do not
  match `*.json.gz`; they also lack the required `metadata` object.
- Public release, hosted web access, and bundled mobile/desktop releases should
  be limited to the allowlist in this document. Unresolved sources remain
  local-only or excluded.
- Private local archives (`user-*.json.gz`) and `markup/*.json.gz` are user-owned
  data and must never be redistributed.

## Status key

- **Documented public-domain candidate**: embedded or official source terms
  state public-domain use, but the official URL should still be checked before
  release.
- **Attribution-required**: redistribution is permitted under the stated
  license only with the required attribution.
- **Permission-required**: redistribution beyond quotation/linking is not
  permitted without permission or would exceed the stated limits.
- **Unresolved**: no durable, verifiable redistribution terms were found for
  the exact repository archive.

## Source inventory

| Source | Repository files | Embedded or locally found evidence | Official/external evidence | Status | Action |
| --- | --- | --- | --- | --- | --- |
| Berean Standard Bible | `bibles/bsb_translation.json.gz`, `footnotes/bsb_footnotes.json.gz` | Every chapter translation record includes `licenseUrl: https://berean.bible/` and `attribution: not-required`. | Official terms page states the BSB and Majority Bible texts are dedicated to the public domain under CC0 as of April 30, 2023. | Verified public domain (CC0) | May be included freely; retain the source URL and attribution notice. |
| BSB interlinear | `interlinear/bsb_interlinear.json.gz` | Every dataset record includes `licenseUrl: https://berean.bible/terms.htm` and `licenseNotes` stating that the BSB and interlinear tables are in the public domain. | Official terms page covers Berean Bible texts as public domain under CC0. | Verified public domain (CC0) | May be included freely; retain source URL and transformation note. |
| World English Bible | `bibles/engwebp_translation.json.gz` | Every chapter translation record includes `licenseUrl: https://ebible.org/Scriptures/details.php?id=engwebp` and `attribution: not-required`. | Official page states the WEB is public domain, while "World English Bible" is a trademark of eBible.org. | Verified public domain | May be included freely; do not alter the text and call it WEB. |
| Matthew Henry | `commentaries/henry.json.gz` | Every chapter commentary record includes `licenseUrl: https://creativecommons.org/publicdomain/mark/1.0/`. | Creative Commons Public Domain Mark 1.0 URL is embedded. | Documented public-domain candidate | May be included; retain the license URL. |
| OpenBible cross-references | `cross-references/open-bible_cross_references.json.gz` | Archive top-level source is `open-bible`, label `OpenBible`; no license field is present. Archived raw TSV begins with `#www.openbible.info CC-BY 2026-10-12`. | Official OpenBible page states: "Unless otherwise indicated, all content is licensed under a Creative Commons Attribution License." Third-party references identify the data as CC BY 4.0. | Attribution-required | Include only with OpenBible attribution, preferably CC BY 4.0 attribution text. Add the license notice to the UI and release metadata. |
| Treasury of Scripture Knowledge | `cross-references/tsk_cross_references.json.gz` | Archive top-level source is `tsk`, label `Treasury of Scripture Knowledge`; no license field is present. | Project owner confirms this archive is the original public-domain TSK. | Owner-confirmed public domain | May be included in public releases; retain source attribution and provenance. |
| Enduring Word / Guzik | `commentaries/guzik.json.gz` | Metadata only; no license field. Archive source is `null`. | Official permissions page states free sharing only under limits: no alteration, maximum 20% of source material, no fees, required attribution, and permission required for profit-related use or broader redistribution. | Permission-required, local-only | Keep in the owner's local build. Exclude from public releases and public search indexes unless permission is granted. |
| NET translation notes | `commentaries/net-translation-notes.json.gz` | Metadata only; no license field. Archive source is `null`. | Official Bible.org permissions page states that site resources are copyrighted and may not be reposted on other websites or duplicated electronically without permission. | Permission-required, local-only | Keep in the owner's local build. Exclude from public releases and public search indexes unless permission is granted. |
| Spurgeon sermons | `sermons/spurgeon.json.gz` | Archive metadata only. | No durable official terms found in the repository. Historical text is widely treated as public domain, but the repository's digitization provenance is archived and Git-ignored. | Unresolved | Verify the specific digitization and conversion chain before public release. |
| Calvin | `commentaries/calvin.gz` | No metadata; not discovered by the current importer. | Project owner confirms this source is public domain. | Owner-confirmed public domain | Repair importer metadata, then include in public releases. Do not replace. |
| Commentary-critical / Jamieson-Fausset-Brown | `commentaries/commentary-critical.gz` | Top-level `source` points to `https://bible.helloao.org/api/c/jamieson-fausset-brown`; no metadata. | Project owner confirms this source is public domain. | Owner-confirmed public domain | Repair importer metadata, then include in public releases. Do not replace. |
| Luther Galatians | `commentaries/luther.gz` | No metadata; not discovered by the current importer. | Project owner confirms this source is public domain. | Owner-confirmed public domain | Repair importer metadata, then include in public releases. Do not replace. |
| Other historical commentaries | `barnes.json.gz`, `gill.json.gz`, `luther-selected-passages.json.gz`, `poole.json.gz`, `ryle.json.gz`, `spurgeon.json.gz`, `treasury-of-david.json.gz`, `wesley.json.gz` | Metadata only, except Gill and commentary-critical source URLs pointing to HelloAO. No license fields. | No durable official terms found in the repository. Author dates suggest public-domain status for many works, but modern digitization, editing, and formatting can have separate terms. | Unresolved | Do not assume redistribution rights from author dates. Verify each source's digitization and conversion provenance, or replace with clearly licensed datasets. |
| User-authored content | `commentaries/user-*.json.gz`, `sermons/user-*.json.gz`, `markup/verse-markup.json.gz` | Local-only and Git-ignored. | Not applicable; private user data. | Private | Never include in public releases or public search indexes. |
| Archived provenance | `legacy/old files/scrapers and tools/` | Archived scripts identify acquisition routes such as HelloAO, StudyLight, Enduring Word, SWORD module conversion, and EPUB conversion. | `legacy/` is now tracked, so provenance is durable in the repository. | Evidence only | Move any needed provenance into tracked documentation or remove reliance on it. |

## Release allowlist for the first public build

Include initially:

- BSB, verified public domain under CC0.
- BSB interlinear, verified public domain under CC0.
- World English Bible, verified public domain, subject to the WEB trademark.
- Matthew Henry, with the Creative Commons Public Domain Mark notice.
- OpenBible cross-references, with CC BY attribution.
- Treasury of Scripture Knowledge, per owner confirmation.
- Calvin, per owner confirmation.
- Commentary-critical / Jamieson-Fausset-Brown, per owner confirmation.
- Luther Galatians, per owner confirmation.

Local-only, excluded from public releases and public search indexes:

- Guzik / Enduring Word.
- NET translation notes.
- All private user content.

Unresolved for public release:

- Barnes, Gill, Luther selected passages, Poole, Ryle, Spurgeon commentary,
  Treasury of David, Wesley, and Spurgeon sermons, until their digitization
  provenance is verified or they are replaced.

## Open questions

1. Does the project owner want to request permission for Guzik and NET notes, or replace them?
2. Are archived scraping/conversion records sufficient provenance for the historical commentary digitizations, or should they be replaced with explicitly licensed datasets?
3. Should the first public release ship only the allowlisted sources, or should all non-allowlisted sources remain available in local-only builds?
4. Which official terms URLs should be verified and recorded in release metadata?

## Historical source verification

Verification pass completed for the remaining historical sources (Barnes, Gill,
Luther selected passages, Poole, Ryle, Spurgeon commentary, Treasury of David,
Wesley, and Spurgeon sermons):

- Each archive contains only title, author, and date metadata. No embedded
  license or redistribution terms were found in any of the archives.
- StudyLight.org terms of use state that its content is copyright-protected and
  that copying or storing content for reproduction, redistribution, or
  publication to third parties is prohibited without prior written permission.
  StudyLight's rights-and-permissions page directs reuse requests to the
  copyright holder. Therefore the StudyLight-sourced historical commentaries
  (Barnes, Calvin, Luther selected passages, Poole, Ryle, Spurgeon commentary,
  Treasury of David, and Wesley, where applicable) cannot be treated as
  redistributable on the basis of StudyLight hosting alone.
- CrossWire SWORD modules carry per-module `DistributionLicense` values. The
  modules used here (barnes, gill, poole, ryle, luther-selected-passages,
  spurgeon commentary/sermons) were not accompanied by their `.conf` files in
  this repository, so their distribution terms could not be verified from
  repository evidence. CrossWire documentation states that modules are only
  redistributable when their `DistributionLicense` explicitly permits it;
  otherwise they are licensed to CrossWire for distribution only.
- HelloAO-sourced archives (Gill, commentary-critical / JFB) carry source URLs
  but no license field; HelloAO's terms were not verified as granting
  redistribution of the derived commentary archives.

Conclusion: no durable, verifiable redistribution terms were found for the
remaining historical sources. They are therefore kept **unresolved** and
excluded from the public-release allowlist. They remain available in local-only
builds. To include them publicly they must either obtain permission from the
rights holder or be replaced with a clearly licensed dataset.

## Verification status

External source-page verification was completed for BSB, BSB interlinear, WEB,
Guzik, OpenBible, TSK, and NET. Historical commentary digitization provenance
was reviewed for the remaining sources and remains unresolved (not redistributable
without further permission or replacement).
