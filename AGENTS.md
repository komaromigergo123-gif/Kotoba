# Working on Kotoba

## Before planning or changing anything

Read [PRODUCT_SPEC.md](PRODUCT_SPEC.md) and [STABILIZATION.md](STABILIZATION.md) first, including its **Resume here** section, current authorization and outstanding decisions. Read [ARCHITECTURE.md](ARCHITECTURE.md) for affected data or code, [TESTING.md](TESTING.md) for verification, and [SETUP.md](SETUP.md) for origin, deployment or migrations. Inspect the actual branch, remote revision, working tree, relevant callers and tests. Release history belongs in [CHANGELOG.md](CHANGELOG.md).

## Scope and compatibility

- Implement only changes explicitly authorized by the owner. Preserve approved behavior, appearance, navigation, labels, control locations and learning workflows. Simplicity, consistency, readability and usability do not authorize unrelated changes.
- A new instruction does not implicitly cancel a permanent requirement. Identify conflicts before implementing an affected change. Report unrelated defects separately unless an authorized audit or remediation covers them.
- Preserve vocabulary identity, settings, progress, interrupted sessions, backups and synchronization compatibility. Use isolated synthetic data for verification. Never write to the owner's learning database.
- Keep the implementation readable. Reuse shared logic when it preserves semantics. Prove a superseded implementation has no current caller or historical compatibility obligation before removing it. Avoid speculative abstractions, dependencies and functionality retained for hypothetical use. Line counts are secondary to correctness and maintainability.
- Keep current documentation aligned with the product. Replace superseded instructions and retain useful history in the changelog or Git. Maintain stable finding and decision IDs during stabilization.

## Interaction and visual requirements

- Prioritize one-handed mobile exercise use. Eligible Undo, Reveal answer and confirmed Finish session stay directly accessible near the bottom. Keep inputs, submission, continuation and frequent actions within thumb reach. Keep ordinary content toward the middle without excessive space above it or compressing it into the upper half. Never relocate these controls to a top overflow menu.
- Preserve natural scrolling for long content, keyboard and native IME behavior, safe areas, stable matching boards, word-building tiles and exercise positions. Maintain the separate desktop layout and keyboard workflow. Protect these behaviors with regression tests.
- Inspect every affected usage of a shared issue across the application. Use shared tokens and components where practical, and correct shared CSS at its source. Equivalent controls should look and behave consistently. Preserve intentional functional differences. Available actions must appear enabled. Keep visible language concise, natural and functional. The approved appearance remains the visual reference.

## Verification, commits and release

- Follow TESTING.md for every ordinary update. Use npm and the checked-in lockfile. Prefer simple feature-local TypeScript, local assets and the existing stack.
- Inspect the complete staged and unstaged diff before committing. Revert unauthorized changes introduced by the task, preserve unrelated user edits, and run `git diff --check`. Exclude credentials, personal data and transient artifacts. Explicitly requested curated evidence may be committed.
- Commit each completed stage with `vX.Y.Z — Description` and a body describing behavior, compatibility, checks and limitations. Documentation and test-only stages use the current application version. Push the authorized branch and verify its remote SHA. Never force-push.
- For an authorized application release, update version and changelog, verify required migrations and protections, promote to the deployment branch under its protections, and verify the Pages run at the released SHA. During stabilization keep production at the stable release. Phase completion alone does not authorize implementation of the next phase or a release.
- At each phase boundary reconcile scope, decisions, open findings, evidence and next authorized action in STABILIZATION.md. Report commit hashes, branch status and verification limits. A fresh session must be able to resume using the repository alone.
