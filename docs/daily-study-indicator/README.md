# Daily study indicator evidence (v0.14.6, D19)

Owner-requested review screenshots of the daily study indicator, captured from the local-only production build with synthetic data (starter collection plus one synthetic ledger row for today). Chromium 1243 headless, device scale 1; desktop 1440×1000, phone 390×844 with touch. Pixel output depends on browser and fonts; the browser regressions are in `e2e/daily-study.spec.ts` and the inventory's “daily study indicator” journey.

| File | Screen | State |
| --- | --- | --- |
| `desktop-dark-home-partial.png` | Desktop Home | 14 / 20 min, accent ring |
| `desktop-light-packs-partial.png` | Desktop Packs (Unfiled packs) | 14 / 20 min |
| `desktop-light-statistics-exceeded.png` | Desktop Statistics | 34 / 20 min, green ring with checkmark; Today reads 34m 12s |
| `desktop-dark-statistics-zero.png` | Desktop Statistics | No time recorded: muted 0 / 20 min |
| `phone-dark-home-partial.png` | Phone Home | 14 / 20 min |
| `phone-light-home-reached.png` | Phone Home | 20 / 20 min, goal reached |
| `phone-dark-packs-exceeded.png` | Phone Packs | 34 / 20 min |
| `phone-light-vocabulary-goal-disabled.png` | Phone Vocabulary | Goal off: 1h 15m without a target |
| `phone-dark-vocabulary-zero.png` | Phone Vocabulary | 0 / 20 min |
| `desktop-light-goal-dialog.png` | Today's study time dialog, desktop | Goal on, 20 min preset selected |
| `phone-dark-goal-dialog.png` | Today's study time dialog, phone | Goal on |
| `phone-light-goal-dialog-disabled.png` | Today's study time dialog, phone | Goal off: time only, no target controls |
| `phone-indicator-states-both-themes.png` | Indicator alone, dark then light | Zero, partial, reached, exceeded, goal off |
| `phone-dark-practice-indicator-absent.png` | Phone practice session | Indicator absent, header at its usual place |
