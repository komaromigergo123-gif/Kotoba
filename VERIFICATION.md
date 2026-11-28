# Verification · Kotoba v0.2.2 · 2026-11-28

Verified on Windows with Node.js 24.18.0, npm 12.0.2 and installed Google Chrome. Unit/integration tests use fake IndexedDB. Playwright and the inspection script use fresh isolated browser contexts. Normal user storage was never reset, read into fixtures or modified.

## Final comprehensive pass

| Check | Result |
| --- | --- |
| Windows install, `npm.cmd ci --cache .npm-cache --no-audit --no-fund` | Passed; lockfile retained |
| `npm.cmd test` | 84 passed in 9 files |
| `npm.cmd run build` | Passed: strict TypeScript and Vite production build |
| `npm.cmd run test:e2e` | 31 passed in 45.3 seconds, production app in installed Chrome |
| `node scripts/inspect-browser.mjs` | Passed: 18 route/viewport layout checks at 1440px and 390px |
| Uncaught browser / console errors during inspection | None |
| Horizontal document overflow | None in the 18 inspected layouts or the new mobile import preview |
| Non-loopback requests with external traffic blocked | None |
| Package, lockfile and visible app version | 0.2.2 |
| `git diff --check` | Passed |

Focused transfer regressions and three new Chrome journeys were run during implementation. One initial browser test used an exact button label that omitted its keyboard-help text; that selector was corrected. The final complete unit/build/browser pass includes every functional/layout refinement. No practice engine behavior was expanded.

Build output retains the existing upstream Zod annotation warnings. The locally loaded ExcelJS bundle is 936.82 kB before compression; the additional ZIP/XML compatibility chunk is 126.32 kB (38.61 kB gzip); the main bundle is 1,224.95 kB. JSZip and Saxes were already ExcelJS dependencies and are now declared directly at the existing compatible versions. No spreadsheet-library replacement, breaking downgrade or remote runtime dependency was introduced. npm reported esbuild's postinstall script blocked by its installation policy; the installed platform binary completed builds/tests. This install omitted an audit request; no new audit result is claimed.

## Vocabulary lifecycle and backup regressions

Permanent deletion now removes the vocabulary library entry rather than repeatedly archiving it. Archive and Restore remain separate operations, including bulk controls. Confirmation explains sentence removal/detachment, retained attempts and historical vocabulary text, and termination of affected active sessions.

Regression tests verify:

- Deletion of an archived word with a real submitted answer; other vocabulary, sessions and attempts stay intact.
- Removal of sentences targeting the deleted word, removal of orphaned legacy sentences, and detachment from shared sentence references without deleting another target's sentence.
- Preserved question/answer/example snapshots and saved progress; affected active sessions become abandoned and reject subsequent submissions.
- An interrupted matching round retains its whole immutable snapshot and other targets, without being rewritten into a one-pair round.
- Full backup/restore after deletion, with retained attempts and no resurrected library entry. Missing historical declarations, older-format missing references, and active sessions with deleted targets are rejected.
- Version 1 and 2 backups still validate and restore; version 3 explicitly represents deleted historical vocabulary. The Dexie schema remains version 3 with an optional session metadata field, requiring no destructive migration.

Overall attempt statistics retain historical evidence, including archived/deleted words. Current active vocabulary, pack counts, rankings and practice eligibility use the surviving library. This behavior is documented in the interface and README.

## Import regressions and actual large-workbook journeys

Unit/integration coverage verifies bulk overwrite/skip/separate creation; new and invalid rows remain unaffected by bulk duplicate actions. A single candidate is automatically linked; ambiguous candidates remain unresolved until individually selected or imported separately. Planned counts follow chosen actions, and unresolved rows block confirmation.

Overwrite preserves stable ID, creation date, immutable history and existing pack memberships, adds incoming pack memberships, and restores archived entries by default. The explicit keep-archived option is tested. Skip changes none of the existing vocabulary content, memberships or archive state. Incoming sentence references remap transactionally for overwrite, linked skip and separate creation. Unresolved/invalid references roll back words, packs and sentences together.

The new Chrome journeys use explicitly synthetic data and real file upload/import controls:

1. Import existing vocabulary, submit an actual practice answer and archive its word. Import a 220-word/220-sentence contextual workbook with ten duplicate rows, including an archived entry and a two-candidate ambiguity. Bulk overwrite, filter unresolved rows, explicitly choose the ambiguous candidate, and override one row to Skip. Verify 210 new entries, nine overwrites, one skip, preserved history/packs, restored archive state, and all ten remapped contextual targets. Verify the imported pack's actual 219 active memberships. Permanently delete the practiced archived word, then download and restore its full backup while retaining its attempts and snapshots.
2. Bulk skip two archived duplicates during another 220-row contextual import. Verify unchanged existing words, all 220 imported sentences and mapped targets, then bulk restore and permanently delete the two selected words. Restore the resulting backup and verify 218 surviving words/sentences and the active Statistics count.
3. Resolve an ambiguous row by creating a separate entry and verify that its sentence points to the new vocabulary ID.

Desktop/mobile import screenshots and deletion statistics screenshots were reviewed. Bulk controls wrap, the archive option and filter use separate labeled rows, and wide preview tables scroll internally. Preview renders at most 50 rows at a time. The retained 28 existing journeys also pass, including interrupted practice, input/IME behavior, protected assessments, sentence authoring, CSV/XLSX round trips, backups, and the isolated 5,000-word/50,000-attempt collection.

## Excel compatibility investigation

ExcelJS 4.4's workbook transform compares literal `workbook`/`sheets` names and constructs its model on the literal closing `workbook` tag. A valid namespace-prefixed workbook does not construct that model; the next access throws the reported `Cannot read properties of undefined (reading 'sheets')`. Prefixing worksheets can fail earlier at `sheetNo`. This is reproduced against unadapted ExcelJS in the regression suite, then the same file successfully imports through the adapter. See the [upstream namespace report](https://github.com/exceljs/exceljs/issues/1437).

The adapter parses actual namespace URIs and canonicalizes recognized XML names before ExcelJS loads the workbook. Literal cell text, Unicode, entities, foreign namespace scopes and relationship-prefix collisions are preserved; DTDs and formula cells remain rejected. Corrupt/unreadable/encrypted workbook parsing receives an actionable .xlsx/CSV message, while missing-sheet and row/formula errors retain specific messages.

Compatibility tests include:

- ExcelJS-generated workbooks, with a separate regression for formula rejection in prefixed sheets.
- The untouched upstream openpyxl 3.1 workbook from [ExcelJS issue 2663](https://github.com/exceljs/exceljs/issues/2663), verifying its original sheet names, inline-string cell and absolute worksheet relationships. Fixture provenance and SHA-256 are in `src/transfer/fixtures/README.md`.
- A 220-word contextual derivative populated with JavaScript ZIP/XML edits while retaining that openpyxl-produced container, styles, inline-string representation and relationships; it is never resaved through ExcelJS. Both ordinary and namespace-prefixed derivatives are imported in Chrome. No Python is executed or added to the application.

The user's original failed workbook was not attached, so its exact internal cause cannot be independently confirmed. The reported exception is reproduced with a valid namespace variation and fixed, and standard openpyxl layout compatibility is independently covered. This is not a claim that every third-party Excel feature is supported.

## Measured performance and artifacts

The existing memory-only synthetic benchmark uses 5,000 words and 50,000 attempts. This v0.2.2 run measured pool selection **0.62 ms**, grouped word analytics **76.09 ms**, and generation of 12 manual questions **106.80 ms**. Raw local output is `artifacts/performance-v022.json`. These are single local observations, collected while browser verification was running, not controlled averages or a claimed performance improvement. Synthetic attempts never enter normal user storage.

Reproduce with:

```powershell
$env:KOTOBA_BENCHMARK = 'v022'
npm.cmd test -- src/performance.test.ts
```

Browser inspection writes screenshots and `artifacts/browser-checks.json`. Import journeys write screenshots under `test-results`; Playwright refreshes that directory for each run. Artifacts, generated reports, personal data and browser profiles remain excluded from Git. The tiny upstream workbook is an intentional source test fixture, documented separately from generated artifacts.

## Remaining limitations

- Permanent deletion removes library entries and relevant live sentence links, while deliberately retaining historical vocabulary text/attempts in sessions and backups. It is not an erasure of all historical text.
- Version 3 full backups require v0.2.2 or newer; old version 1/2 backups remain readable.
- XLSX parsing, XML normalization and backup validation run on the main thread. Large files can pause the interface; existing 10 MB/10,000-row import and 50 MB restore limits remain.
- Compatibility covers ordinary tabular vocabulary/context workbooks; encrypted workbooks and formulas are unsupported. The original reported file was unavailable for direct verification.
- Native IME coverage uses composition-event automation, not every physical Windows IME. Japanese-only disambiguation and accepted conjugations still require explicit authoring.
- Very long unlimited sessions retain growing historical snapshots. Browser storage remains local and browser-controlled; separate full backups are still needed.
