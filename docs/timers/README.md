# Kotoba v0.14.7 review

These synthetic sessions show the live Today indicator and a new official final exam. Each link opens an unmodified Chromium viewport capture. The desktop is 1440 × 1000, the tablet 820 × 1180 and the phone 390 × 844. Longer pages scroll below the viewport.

| Screen | Desktop | Tablet | Phone |
| --- | --- | --- | --- |
| Vocabulary introduction | [Light](introduction-1440-light.png) · [Dark](introduction-1440-dark.png) | [Light](introduction-820-light.png) · [Dark](introduction-820-dark.png) | [Light](introduction-390-light.png) · [Dark](introduction-390-dark.png) |
| Ordinary practice | [Light](practice-1440-light.png) · [Dark](practice-1440-dark.png) | [Light](practice-820-light.png) · [Dark](practice-820-dark.png) | [Light](practice-390-light.png) · [Dark](practice-390-dark.png) |
| Revealed answer | [Light](feedback-1440-light.png) · [Dark](feedback-1440-dark.png) | [Light](feedback-820-light.png) · [Dark](feedback-820-dark.png) | [Light](feedback-390-light.png) · [Dark](feedback-390-dark.png) |
| Exam entrance | [Light](entrance-1440-light.png) · [Dark](entrance-1440-dark.png) | [Light](entrance-820-light.png) · [Dark](entrance-820-dark.png) | [Light](entrance-390-light.png) · [Dark](entrance-390-dark.png) |
| Section transition | [Light](transition-1440-light.png) · [Dark](transition-1440-dark.png) | [Light](transition-820-light.png) · [Dark](transition-820-dark.png) | [Light](transition-390-light.png) · [Dark](transition-390-dark.png) |
| Both timers | [Light](active-1440-light.png) · [Dark](active-1440-dark.png) | [Light](active-820-light.png) · [Dark](active-820-dark.png) | [Light](active-390-light.png) · [Dark](active-390-dark.png) |
| Final minute | [Light](warning-1440-light.png) · [Dark](warning-1440-dark.png) | [Light](warning-820-light.png) · [Dark](warning-820-dark.png) | [Light](warning-390-light.png) · [Dark](warning-390-dark.png) |
| Timeout | [Light](timeout-1440-light.png) · [Dark](timeout-1440-dark.png) | [Light](timeout-820-light.png) · [Dark](timeout-820-dark.png) | [Light](timeout-390-light.png) · [Dark](timeout-390-dark.png) |
| Passed retake | [Light](passed-1440-light.png) · [Dark](passed-1440-dark.png) | [Light](passed-820-light.png) · [Dark](passed-820-dark.png) | [Light](passed-390-light.png) · [Dark](passed-390-dark.png) |
| Timed and untimed history | [Light](history-1440-light.png) · [Dark](history-1440-dark.png) | [Light](history-820-light.png) · [Dark](history-820-dark.png) | [Light](history-390-light.png) · [Dark](history-390-dark.png) |

The exam clock uses simulated timestamps. In the active question, Today includes eight seconds of foreground study. The final-minute capture advances the clock while the tracker is suspended. Today remains at eight seconds, while the exam has 37 seconds left. The unanswered questions earn no credit on timeout. A completed retake and the earlier untimed pass appear separately in history. Different generated plans may have different budgets even for the same pack.

The phone captures of ordinary pages (entrance, timeout, passed retake and history) predate a 2 px increase of the space below the Today bar on phones (A64); everything else is unchanged.

## Desktop

![Active final exam with Today and remaining time](active-1440-light.png)

## Phone

![Phone in the final minute](warning-390-dark.png)
