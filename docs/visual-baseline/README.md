# Visual baseline

Reference appearance and layout metrics of the deployed v0.13.5 interface. Application code at capture time was identical to production `3c66075`; only tests, tooling and documentation differed. Use it to detect unintended visual change in stabilization phases (deferred review L13 in [STABILIZATION.md](../../STABILIZATION.md)) and ordinary UI updates ([TESTING.md](../../TESTING.md)).

Contents:

- `summary.json`: metrics for every captured screen (32 per device): horizontal overflow, font sizes in use, text under 12 px, touch targets under 44 px (count and first examples) and unnamed buttons, plus console error counts.
- `screens/`: a curated subset of the full capture, listed below. The full set of 64 screenshots and the uncollapsed `inventory.json` are regenerated on demand and stay in ignored `artifacts/`.

## Capture

Phase 3 replaced the capture script with the Playwright inventory described in [docs/ui-audit.md](../ui-audit.md#capture-inventory); its `summary.json` has a wider format and more screens. This baseline keeps the earlier format until the Phase 3 refresh (L13); compare its screens by name.

```sh
npm ci
npm run build    # local-only configuration: no VITE_SUPABASE_* variables
npm start        # serves dist on http://127.0.0.1:4173; keep it running
node scripts/inspect-browser.mjs
```

The script uses fresh synthetic profiles, adds the starter collection, blocks every non-local request, mutes and mocks audio, and writes `artifacts/ui-inventory/`. It captures phone (390×844, touch, mobile) and desktop (1440×1000) at device scale 1, in dark and light themes: Home (empty and with the starter collection), Practice, Vocabulary, Packs, Unfiled packs, Statistics, each Settings category, the first pack's Overview, and the guided introduction before and after Continue (the light-theme pass resumes the same session, so it has no separate "after" screen). Set `KOTOBA_TEST_CHROMIUM` to use another Chromium executable.

This baseline: Chrome for Testing 158.0.8127.88 headless, Playwright 1.65.1, Node 22.23.5, Linux, system fonts. Pixel output depends on browser version and installed fonts, so compare screenshots from the same environment where possible and treat metric differences as the primary signal.

## Compare

```sh
diff docs/visual-baseline/summary.json artifacts/ui-inventory/summary.json
```

Then view the curated screens beside the new capture of the same name, and any screen whose metrics changed. Explain every difference. Refresh the baseline only for intended, approved changes: copy `summary.json` and the files listed below from `artifacts/ui-inventory/` into this directory, update the capture details above, and record the refresh at L13.

## Curated screens

| File | Screen | Check |
| --- | --- | --- |
| `phone-dark-home.png` | Home with the starter collection | Activity cards, bottom navigation |
| `phone-dark-practice.png` | Practice activities | Card layout and actions |
| `phone-dark-vocabulary.png` | Vocabulary list | Row actions and touch sizes (U05) |
| `phone-dark-packs-folders.png` | Unfiled packs | Pack cards, primary and secondary actions |
| `phone-dark-pack-overview.png` | Pack Overview | Stage, progress and breadcrumb (U05) |
| `phone-dark-statistics.png` | Statistics | Summary metrics and sections |
| `phone-dark-settings-learning.png` | Settings → Learning | Section buttons (U07), forms |
| `phone-dark-guided-next.png` | Guided introduction | Rating row, bottom Finish session, one-handed reach |
| `phone-light-home.png` | Home, light theme | Theme tokens |
| `phone-light-guided-activity.png` | Guided introduction (resumed), light theme | Theme tokens in practice |
| `desktop-dark-home.png` | Home | Sidebar, 9 px subtitle (U06), composition |
| `desktop-dark-guided-next.png` | Guided introduction | Desktop practice layout, shortcut badges |
| `desktop-light-statistics.png` | Statistics, light theme | Desktop data layout |

Known findings visible in this baseline: U05–U08. A23 needs long unbroken meanings and is not reached by the starter collection; see its pinned browser test.
