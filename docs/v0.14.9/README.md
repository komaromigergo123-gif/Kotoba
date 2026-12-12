# Kotoba v0.14.9 review: contextual furigana and sessions completed

Synthetic library in a fresh browser profile (the furigana fixture of `e2e/furigana-fixture.ts`: 食べる, 話す and the context words 今日, 友達, 日本, 料理, 雨, 駅, 大人). Readings come from the bundled analyzer in context (D22), so 昨日, 降, 近, 店, 子供, 一緒, 予定 and 長い間 outside the library are read too; the sentence's own words keep their authored readings and the blank and tested word stay unread. **Loading** shows the state before the analyzer is ready: library readings, with an empty reading row held over the other kanji. Captured with `KOTOBA_GALLERY=1 npx playwright test e2e/gallery.spec.ts` against a local-only build. Each link opens an unmodified Chromium viewport capture at device scale 2: desktop 1440 × 1000, tablet 820 × 1180 (touch), phone 390 × 844 (touch). Longer pages scroll below the viewport.

| Screen | Desktop | Tablet | Phone |
| --- | --- | --- | --- |
| Sentence completion | [Light](completion-1440-light.png) · [Dark](completion-1440-dark.png) | [Light](completion-820-light.png) · [Dark](completion-820-dark.png) | [Light](completion-390-light.png) · [Dark](completion-390-dark.png) |
| Long sentence | [Light](long-1440-light.png) · [Dark](long-1440-dark.png) | [Light](long-820-light.png) · [Dark](long-820-dark.png) | [Light](long-390-light.png) · [Dark](long-390-dark.png) |
| Introduction example (after the reveal) | [Light](introduction-1440-light.png) · [Dark](introduction-1440-dark.png) | [Light](introduction-820-light.png) · [Dark](introduction-820-dark.png) | [Light](introduction-390-light.png) · [Dark](introduction-390-dark.png) |
| Answer feedback | [Light](feedback-1440-light.png) · [Dark](feedback-1440-dark.png) | [Light](feedback-820-light.png) · [Dark](feedback-820-dark.png) | [Light](feedback-390-light.png) · [Dark](feedback-390-dark.png) |
| Official exam sentence completion | [Light](exam-1440-light.png) · [Dark](exam-1440-dark.png) | [Light](exam-820-light.png) · [Dark](exam-820-dark.png) | [Light](exam-390-light.png) · [Dark](exam-390-dark.png) |
| Long sentence while the analyzer loads | [Light](loading-1440-light.png) · [Dark](loading-1440-dark.png) | [Light](loading-820-light.png) · [Dark](loading-820-dark.png) | [Light](loading-390-light.png) · [Dark](loading-390-dark.png) |
| Statistics summary (Sessions completed) | [Light](statistics-1440-light.png) · [Dark](statistics-1440-dark.png) | [Light](statistics-820-light.png) · [Dark](statistics-820-dark.png) | [Light](statistics-390-light.png) · [Dark](statistics-390-dark.png) |
| Home Today summary | [Light](today-1440-light.png) · [Dark](today-1440-dark.png) | [Light](today-820-light.png) · [Dark](today-820-dark.png) | [Light](today-390-light.png) · [Dark](today-390-dark.png) |

## Phone: sentence completion and a long sentence

![Phone sentence completion with furigana](completion-390-light.png)

![Phone long sentence with furigana](long-390-dark.png)

## Phone: Today summary

![Phone Today summary with Sessions completed](today-390-dark.png)

## Desktop: Statistics with Sessions completed

![Desktop Statistics summary](statistics-1440-dark.png)
