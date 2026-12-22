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

## Services the application can use

| Service | Used for | Data it receives |
| --- | --- | --- |
| Supabase (optional) | Sign-in and synchronization | Email address, password at sign-in, the whole library with progress and study time |
| Azure Speech through Kotoba's own function (optional) | Japanese pronunciation | The text of the word or sentence to speak and the chosen voice, not the account |
| GitHub Pages | Application files | Ordinary web requests |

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
