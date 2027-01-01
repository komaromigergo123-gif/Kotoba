# Licensing and public documentation

Prepared for owner issue #22, decision 83. This is an inventory and a list of open decisions, not a license, a privacy notice or terms: Kotoba stays private in use and publishes none of those yet. This summary is not legal advice.

- Every shipped package with its version, license and copyright line: [licensing-inventory.md](licensing-inventory.md), generated from the lockfile and the modules a production build contains (`node scripts/licenses.mjs`; `--check` reports a stale file). Run it when dependencies change.

## Data, models and assets that are not npm packages

| Item | Where | Terms | Notice shipped today |
| --- | --- | --- | --- |
| IPADIC 2.7.0 dictionary (NAIST, with ICOT Free Software entries), as compiled by Lindera | `public/furigana/ipadic-7.1.0/` | NAIST and ICOT terms: free use and redistribution with the notice attached | Yes: `NOTICE.txt` beside the files |
| Lindera WebAssembly analyzer 7.1.0 | build asset `lindera_wasm_bg-*.wasm` | MIT | Yes: `public/furigana/lindera-wasm-LICENSE.txt` |
| Starter vocabulary (60 words) and example sentences | `src/domain/starter.ts`, `src/domain/contextExamples.ts` | No external source is recorded in the repository; the owner should confirm the origin | Not applicable |
| Icons, app marks and manifest images | `public/` | No external source is recorded in the repository; the owner should confirm the origin | Not applicable |
| Fonts | None bundled. Inter, Noto and Yu fonts are named only as system fallbacks | Not distributed | Not applicable |
| Benchmark sentences | `docs/furigana/reference.txt` | Test reference in the repository, not shipped in the application | Not applicable |

## JMdict

[JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project) is the property of the Electronic Dictionary Research and Development Group (EDRDG). Kotoba uses the English glosses of JMdict_e under the [Group’s licence](https://www.edrdg.org/edrdg/licence.html) and [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/). The EDRDG retains copyright. The dictionary dialog credits and links these sources.

The 2026-12-24 data comes through [@johnmorrisdotca/jisho 2.14.1](https://www.npmjs.com/package/@johnmorrisdotca/jisho/v/2.14.1) (build tool code under MIT, see its LICENSE and NOTICE.md). Only JMdict word data is redistributed. Kotoba combines the full readings, groups forms, flattens English glosses and indexes by normalized spelling and reading. The resulting JSON files are adaptations shared under CC BY-SA 4.0. Other datasets in the development package are unused. No endorsement is implied.

**Monthly refresh procedure.** Check the package for a newer JMdict_e release at least monthly. Review its NOTICE, licence and data schema. Pin the reviewed version with npm, update the date in `src/dictionary/shard.ts` and this notice, and build from a clean checkout. The generator checks the release and base row count and requires the supplemental data. Run dictionary tests and verify ambiguous kana, written forms, credit links, the installed cache and a cold offline miss before requesting release approval. A changed partition format also requires a fresh URL namespace.

## Services the application can use

| Service | Used for | Data it receives |
| --- | --- | --- |
| Supabase (optional) | Sign-in and synchronization | Email address, password at sign-in, the whole library with progress and study time |
| Azure Speech through Kotoba's own function (optional) | Japanese pronunciation | The text of the word or sentence to speak and the chosen voice, not the account |
| GitHub Pages | Application files and requested dictionary partitions | Ordinary web requests including the numbered dictionary partition, never the literal lookup text |

## Decisions the owner still has to make

None of these blocks private use by the owner. All of them should be settled before anyone else is invited.

1. **Kotoba's own license.** The repository is public but has no license file, so nobody else has permission to reuse the code. Options: add an open-source license, or state that all rights are reserved.
2. **Shipping third-party notices.** Most packages are MIT, ISC, BSD or Apache-2.0 and ask that their copyright and license text accompany copies. The minified build contains only part of them. Options: generate a notices file into the build and link it from About Kotoba (recommended before inviting anyone), or keep the present state for private use.
3. **JSZip's license choice.** It is offered under MIT or GPL-3.0; the project should record that it uses the MIT option.
4. **Packages without a license file.** `react-remove-scroll-bar` and `saxes` state their license only in their package data; a notices file needs their text from the source repositories. ExcelJS ships a prebuilt file that contains further libraries, whose notices have to be collected separately.
5. **Pronunciation recordings.** Generated recordings are cached on the device only. Whether they may be exported, shared or kept after an account ends depends on the Azure terms of the subscription in use and has not been reviewed.
6. **Privacy notice.** There is none. One is needed before an invited person's email address and learning history are stored: what is kept, where the project is hosted, how long, how to export (Download backup) and how to delete it (the isolated account deletion of decision 81).
7. **Region and processor agreements.** The hosting regions of the Supabase and Azure projects and any data-processing agreements are not recorded in this repository.
8. **Service capacity for more people.** The present limits are 100,000 characters of speech per account and 200,000 for the whole project per month, so a third active person already shares the project limit. Whole-snapshot synchronization stores up to 64 MiB per account; database size and transfer limits depend on the Supabase plan. Incremental history (decision 65) lowers transfer but still needs a rollout decision.
9. **Imported and shared packs.** The rights to vocabulary lists and sentences that a learner imports or shares are the learner's responsibility; no wording says so yet.
10. **Public documentation.** The README describes a personal application. A public help page, a contact address for problem reports and an accessibility statement do not exist.
