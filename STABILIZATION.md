# Kotoba stabilization

## Resume here

Phase 1 is in progress on `stabilization/v0.14.0`. Its production reference is v0.13.5, `3c660759b33297572973d0a3288949c26e4445b3`, deployed by Pages run 47814051834. The original clean workspace was at v0.13.3. The scope checkpoint `48f46d6` is on the remote. Documentation consolidation is complete. Next, finish the baseline, audit evidence and regression repairs.

In a fresh session, inspect `git status --short --branch`, fetch the remote branch, and open it in a separate checkout if local work exists. Compare `git rev-parse HEAD` with `git ls-remote origin refs/heads/stabilization/v0.14.0` and inspect `git log --oneline 3c66075..HEAD`. Read AGENTS.md, this register and the product, architecture and test documentation before editing. Read [PRODUCT_SPEC.md](PRODUCT_SPEC.md), [ARCHITECTURE.md](ARCHITECTURE.md), [TESTING.md](TESTING.md) and [SETUP.md](SETUP.md) as applicable. Release history and historical references are in [CHANGELOG.md](CHANGELOG.md).

Update this section after each completed stage. Record completed work and verification at the relevant ID. At phase closure reconcile every requirement, finding and decision, including explicitly deferred or superseded items, its reason and successor. Preserve history in Git. Future phases require owner authorization.

## Phase 1 acceptance register

| ID | Deliverable and completion evidence | Status |
| --- | --- | --- |
| S01 | Isolated branch from deployed stable SHA, working tree reviewed, staged commits pushed, main and production preserved. | Branch created |
| S02 | Account for every tracked subsystem. Review behavior, dead code, duplication, complexity, dependencies, performance, data integrity, persistence, synchronization and security. Classify confirmed defects, risks and opportunities with evidence. | Open |
| S03 | Inventory all routes, subpages, dialogs, exercises, feedback, results, management, settings and navigation flows. Inspect equivalent controls, copy, typography, spacing, containers, icons, tooltips, audio, focus, touch, forms, progress and state handling across phones, desktops and both themes. Index representative screenshots against the deployed appearance. | Open |
| S04 | Separate current use, mandatory instructions, product decisions, architecture, testing, history, setup and stabilization. Preserve compatibility and unresolved contradictions. Verify links. | Consolidated |
| S05 | Permanent scope control, one-handed mobile practice, application-wide consistency, maintainability, regression and release discipline. Fresh sessions read authoritative instructions first. | Established |
| S06 | Keep F01–F04 approved for subsequent implementation, and decisions D01–D04 protected. | Recorded |
| S07 | Establish initial and final test/build outcomes, investigate every failure and repair stale tests. Map exercise, guided, preparation, difficulty, matching, assessment, editing, controls, IME, transfer, PWA, sync and layout coverage. No production fixes in Phase 1. | Open |
| S08 | Distinguish executed, passed, failed and skipped checks, mocks, browser emulation, physical devices and live services. Use isolated synthetic data. Owner acceptance focuses on experience and physical devices. | Open |
| S09 | Prioritized remediation with evidence, affected files, impact, proposed correction, compatibility and acceptance for each significant finding. | Open |
| S10 | Review the complete diff, reconcile this inventory, rehearse a fresh-session handoff and report hashes, remote status, limitations and next phases. Stop after Phase 1. | Open |

## Owner decisions

| ID | Status | Acceptance or constraint |
| --- | --- | --- |
| F01 | Approved, Phase 2 | Official exam with all targets explicitly answered or skipped can pass at exact 90%. Score skips as incorrect, distinguish them from wrong answers and missing responses. Early finish remains ineligible. Preserve historical records. |
| F02 | Approved, Phase 2 | Classify playback by tested skill for every exercise. Hearing visible Japanese during Meaning recall can retain independent credit. Protect readings, production answers and deferred exam content. |
| F03 | Approved, Phase 2 | Relevant authored sentence-completion content participates in official exam current-content validity. Preserve history, earned access and unrelated progress through any transition. |
| F04 | Approved, Phase 2 | Every score surface respects exact grade thresholds. A below-threshold result such as 188/209 must never display a passing percentage. |
| D01 | Rejected | Corrective retries must never award preparation progress. |
| D02 | Retain | First initial observation eligibility per word, exercise and session. |
| D03 | Rejected | Reducing Mental recall from 20 because it is self-assessed. |
| D04 | Retain | All other current preparation weights and their applicability. |

## Phase order

1. Baseline, audit, documentation, regression repairs, reproducible evidence and branch handoff. Runtime code, visuals, schemas and deployment are outside this phase.
2. Approved functional corrections with compatibility fixtures and exact-boundary regressions.
3. Application-wide UI consistency, shared controls, tokens and CSS consolidation, preserving intentional differences.
4. Proven dead-code removal, architectural simplification and measured performance work with regression coverage.
5. Full verification, device acceptance and release readiness. v0.14.0 may be released only after the project is complete.

Phase 1 commits use the current application version prefix. Use synthetic fixtures exclusively. Never deploy from this branch or merge intermediate changes to main.
