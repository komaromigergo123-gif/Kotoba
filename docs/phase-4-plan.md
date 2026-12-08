# Kotoba v0.14.0 Phase 4 implementation plan

Status: **approved by the owner on 2026-12-08** (Codex plan plus the six approval safeguards below). This file is the authoritative persisted copy. Progress, regression evidence and continuation instructions live in the [checkpoint register](#checkpoint-register) below and in [STABILIZATION.md](../STABILIZATION.md#resume-here). Another agent must be able to resume from the latest committed checkpoint using only this file, STABILIZATION.md and the repository.

Scope boundary: stop after Phase 4. Do not start Phase 5, merge into `main`, deploy, apply live or production migrations or release v0.14.0. Production stays at v0.13.5. Commit subjects use `v0.13.5 — …` while `package.json` stays 0.13.5.

## Starting point

- Verified remote head of `stabilization/v0.14.0`: `d01e4ca17ca93b7669095fb3b4550cea6771f6fb` (Phase 3 closed with review corrections).
- The documentation-only audit commit `4cf9221c9bf1c6fcd91660dd34258b8e9108ed63` ([docs/phase-4-preparation.md](phase-4-preparation.md)) is cherry-picked as the first Phase 4 commit. It reviewed `a9bad2b`; its findings were rechecked against `d01e4ca` during intake (A30/A31 changed confirmation and sync-lock behaviour only; the listed defects remain in the current paths).
- Working branch for this implementation: `claude/kotoba-v0.14.0-phase-4-zarlot`, created from `d01e4ca`. Per the STABILIZATION.md continuation procedure, its commits return to `stabilization/v0.14.0` by fast-forward only, with owner approval.

## Approval safeguards (owner, binding)

1. **Data format and migration safety.** Format 13, Dexie 14 and the server migration are approved in principle. Verify the complete transition: old installed clients, interrupted upgrades, offline devices, existing backups and older server RPC entry points. Enforce the writer barrier server-side on every applicable write path, not only through cooperative clients. An outdated client must never silently overwrite newer-format data. Preserve a recoverable upgrade path; never promise that rolling back to an older build stays safe after adoption. Apply no migration to production.
2. **Study-time generation correctness.** Never decide generation precedence from UUID ordering or device timestamps alone. Use acknowledged sync state, revision history and explicit replacement semantics to distinguish stale generations from independent replacements. Verify concurrent resets, repeated restores, interrupted sync, old offline writers and independently edited libraries. Never silently discard a genuine conflicting ledger.
3. **Lost acknowledgement recovery.** Receipts are bound to the authenticated owner, the operation identity and the committed content. Reusing an operation ID with different content must not acknowledge or apply the wrong operation. Verify atomicity, duplicate dispatch, revision contention, receipt expiry and account switching. Keep the implementation proportionate.
4. **Import receipts and capacity policies.** Pack-import receipts stay correct after pack deletion, movement, editing, restore and sync. An obsolete receipt must never silently prevent a legitimate import. Capacity limits are validated defaults; every supported export must import or restore under its corresponding limit. Never silently drop authored content to satisfy a limit.
5. **Performance and maintainability.** Establish corrected learning calculations before optimizing. Require measured improvements and exact result equivalence. No disproportionate caching architecture or speculative refactor merely to reduce benchmark numbers or file length.
6. **Usage-efficient implementation.** Independently verifiable checkpoints; commit and push after each (subdivide 4A and 4B). Update STABILIZATION.md and this file with completed tasks, evidence, remaining work and precise continuation instructions. Keep intermediate testing focused.

A material flaw that needs a different architectural commitment or product decision is documented and brought to the owner before implementing the deviation.

## Finding identifiers

Permanent IDs continue from A31. Existing IDs are cross-referenced where the audit adds evidence.

| ID | Sev | Finding (audit section) | Checkpoint |
| --- | --- | --- | --- |
| A32 | H | Full backups are written indented and can exceed the 50 MiB restore limit; no shared capacity policy (L09, with A15 sizes). | 4A.1 |
| A33 | M | Backup validation checks only that feedback attempt IDs exist somewhere; feedback can attach to another session, question or target. Live sense-linked examples are not resolved against current senses (L09, L10). | 4A.2 |
| A34 | H | Spreadsheet write can overwrite later word/sense/sentence edits; sentence-ID collisions are replaced without preview (L09). | 4A.3 |
| A35 | H | Linking an existing word in pack import drops general and sense-linked examples; repeat imports create duplicate packs (L09). | 4A.4 |
| A36 | M | Native pack file/paste and XLSX expansion have no byte, entry or inflated-size budgets before parsing (L09). | 4A.5 |
| A37 | H | Study-time reset/replacement reappears after another device syncs; live tracker can write pre-replacement checkpoints (L08–L10). | 4B.1–4B.2 |
| A38 | M | Sticky `failed` sync phase after transient errors or local-edit races; no typed retry policy (L10). | 4B.3 |
| A39 | M | Operations are not pinned to the credential/owner at dispatch; a lost acknowledgement after a committed write leaves ambiguous state (L10, A31 follow-up). | 4B.3–4B.4 |
| A40 | M | Recent per-word knowledge windows slice raw attempts before classification, so corrective/follow-up observations can displace checked failures and promote Strong (L08). | 4C.2 |
| A15, A16 | M | Sync overhead and unbounded recovery copies (existing IDs; owner-approved retention defaults below). | 4B.5 |
| A25, A26 | L/M | Revealed exam targets; reading reveal assistance policy (existing IDs; decided by this plan). | 4C.1 |
| A07, A11–A14, A27 | — | Reachability, startup, reactive analytics, dependencies, complexity, browser support (existing IDs). | 4C.3–4E |

## Checkpoints

Each fix: reproduce, add a regression at the level where it occurred, verify affected integration paths, update STABILIZATION.md **Resume here** and the register below, commit, push, verify the remote SHA.

### Intake

Audit commit, ID assignment, current-head reproductions of the audit defects, production-path baseline measurements (collect the browser baseline before changing performance-sensitive paths in 4C).

### 4A · Backup and import integrity

- **4A.1 Backup capacity (A32).** Shared **128 MiB UTF-8 limit** for local full backups; compact JSON encoder for download, folder backup and recovery export. Accept previously generated indented JSON under the same restore limit. Validate before offering a backup; report capacity errors before writing a file or replacing data. Folder backup verifies readback before retention and preserves earlier copies on failure. Cloud limits stay separate (48 MiB compact client, 64 MiB expanded server JSON). Verify download and folder outputs with the 5,000-word / 50,000-attempt fixture including completed sessions and an interruption; restore into fresh profiles and compare portable records, IDs, accepted answers and exact paused state. Cover older indented files, multibyte boundaries, malformed input and size failures.
- **4A.2 Backup semantics (A33).** Index attempts, questions, targets, sessions and meaning IDs. Active feedback must match the saved attempt's session, current question, target and normalized content. Reuse the indexes for prospective Undo checks. Exercise formats 1–12, manual acceptance, corrections, deleted historical targets, protected exams and interrupted sessions before tightening. Validate live example links against current senses. Older data with dangling sense links keeps the authored sentence, contextual fields and original reference as unresolved, is flagged for relinking in the existing editor and is excluded from new contextual questions until repaired. Historical question snapshots stay intact. Reject new dangling links and inconsistent remote snapshots before mutation.
- **4A.3 Spreadsheet concurrency (A34).** Preview carries word, sense and sentence destination snapshots, including expected absence and visible sentence-ID collisions. Recheck destinations and identity mappings inside the write transaction before mutation. A changed destination requires a refreshed confirmation, retaining still-valid choices. Cover later edits, deletion and ID reuse, new collisions, unrelated concurrent edits and complete rollback of mixed imports.
- **4A.4 Pack examples and repeat imports (A35).** Resolve general and sense-linked examples against the selected live record. Exact normalized matches to an existing primary meaning or accepted alternative that identify a single sense map to it; multiple matches require explicit mapping. Materialize a stable sense ID for a uniquely matched legacy meaning without one. Merge compatible alternatives and examples without duplicates; equality includes contextual targets, blanks and accepted answers. Revalidate and merge transactionally. An exact repeat with the same destination and choices reuses the original pack (owner confirmed), including after reload, through a durable import receipt stored in the same transaction. An edited source or different folder is a separate import. Receipts must stay correct after pack deletion, movement, editing, restore and sync; an obsolete receipt never blocks a legitimate import. Test native and workbook inputs, archived words, homographs, repeats, contextual blanks and export/reimport.
- **4A.5 Input budgets (A36).** Keep 10 MiB spreadsheet and 10,000-row limits. Native files and paste: 10 MiB UTF-8 and 10,000 entries, bytes checked before parse, counts before review or library reads. XLSX: at most 128 archive entries, 64 MiB total and 32 MiB per entry of actual inflated bytes before loading ExcelJS; bound normalized XML output. Preserve workbook layouts, namespace normalization, formula rejection, reversible CSV protection and plain-text Unicode. Test boundary failures before database mutation.

### 4B · Synchronization and recovery

- **4B.1 Study-time generation, format 13, Dexie 14 (A37).** Write portable format 13, read 1–13, Dexie 14 as local writer barrier without rewriting learning history. Unmarked legacy ledgers are one initial generation and keep acknowledgement equality. Intentional reset or full-library replacement creates a fresh generation in the same transaction as the ledger change. Restore uses the file's ledger (including older checkpoints for surviving IDs) and assigns a fresh generation instead of adopting the file's marker. A tracker flush compares its captured generation inside the write transaction; on change, discard stale pending checkpoints and start fresh when foreground learning resumes.
- **4B.2 Reconciliation and server migration (A37).** Greatest-checkpoint merge by stable ID within one generation. Across generations use the authoritative reset/replacement ledger and exclude old-generation rows from automatic merging; precedence comes from acknowledged revision history and explicit replacement (never UUID order or clocks). A returning device with only old-generation time adopts the new ledger. Independent library edits use the existing three-way checks. If both sides independently replaced the ledger, preserve both copies and require a choice; a cross-generation conflict choice states which ledger it keeps and publishes it behind a fresh generation. Format-13 RPC and downgrade guard under existing owner and revision locks; full snapshot for protocol adoption and generation changes; ordinary saves and deltas must match the current generation; a transition carries the expected prior generation and explicit replacement. Server validates envelope, table and delta shapes, identifiers, study-time constraints and final size before replacing the row; grants, RLS and last good revision preserved. Older clients may keep syncing format-12 accounts until the first format-13 write; thereafter every legacy write path fails explicitly server-side. Verify with PGlite and mocked accounts. Release checklist: server-first rollout, client update, recovery export, migration verification; after adoption keep the barrier and ship a compatible fix rather than rolling back.
- **4B.3 Retries and identity (A38, A39).** Classify transient network failures, selected retryable HTTP responses, revision contention and local-edit races separately from terminal errors. One owner-scoped retry schedule with jittered 1, 2, 4 s delays, bounded `Retry-After`, then the existing foreground cadence. Keep the last diagnostic visible. Each retry rereads state; confirmation actions keep their approved scope and need a fresh decision if state changes. Pin the credential per remote operation and recheck identity before local apply, acknowledgement or recovery access. Invalidate account-scoped caches and work on switch.
- **4B.4 Lost acknowledgements (A39).** Persist an owner-scoped pending write with the exact canonical sent content and operation ID before dispatch. The server stores a revision receipt atomically with the write, bound to owner, operation ID and content hash; keep the latest 64 receipts per account. Reuse of an operation ID with different content is rejected and never acknowledged. On lost acknowledgement, use the receipt to acknowledge exactly the sent content, even after newer local or remote edits; if expired, use verified readback equality or preserve the ambiguity for recovery. Test account switch around dispatch and commit, same-owner refresh, loss across reload, later edits, stale confirmations, newer remote conflicts and duplicate dispatch.
- **4B.5 Recovery retention and A15 (A16, A15).** Deduplicate equivalent snapshots per owner; conflicts reference stored copies. Write the necessary pair atomically before a destructive apply; pin the latest necessary pair; export each copy. Owner-explicit pruning after showing what will be removed; automatic cleanup only of exact duplicates. Proposed ceiling: eight distinct copies or 256 MiB per owner; an operation needing new space pauses and shows export and cleanup actions; quota failure preserves all protected copies; existing over-budget copies stay accessible. A15: revision-only reads where appropriate, validate each distinct remote snapshot once, transactional change marker to avoid redundant reads and serialization; keep the final transactional local-state check, delta deletion semantics and exact sent-content equality. Measure idle, warm dirty, cold dirty, time-only, conflict and apply in Chromium.

### 4C · Learning evidence and performance

- **4C.1 A25 and A26.** A25 decided: historical revealed exam targets remain unanswered (verify). Share the tested-skill predicate with F02 for automatic reading and explicit reveals. Meaning-only prompts keep independent meaning credit when reading adds pronunciation alone. Keep restrictions for current meaning-and-reading Mental recall, Japanese production, reading, completion and protected sessions. Test current and historical variants, matching targets and interrupted state without rewriting attempts.
- **4C.2 L08 evidence correction (A40).** Classify evidence before applying recent windows. Exclude corrective, follow-up, introduction and support observations from initial evidence windows. Keep independent checked failures, approved assistance, skips, reveals and self-assessment in their calculations. Same classification for profiles, difficulty and adaptive selection with their documented windows and thresholds. Verify the false Strong promotion, recovery by skill, legacy ratings, manual acceptance and equivalent answers. Review study-time attribution, midnight/period boundaries and totals across consumers. Preserve Mental recall weight 20, first-initial preparation, exam thresholds and distribution, and earned access.
- **4C.3 A12 and A11.** Measure startup, submit-to-feedback, reactive updates, Statistics, Undo, import/replacement and sync/cross-tab on production builds with synthetic 5,000/50,000 collections (cold and warm, CPU conditions, rows read, long tasks, memory). Replace whole-history invalidation with scoped subscriptions and indexed per-word/per-session reads; recompute affected groups with the shared calculation; rebuild on bulk replacement or untracked changes; compare optimized output exactly against from-scratch after each operation. Consolidate the duplicate Statistics study-time query. Profile initial JS, optional routes, Workbox precache and installed offline startup; split only with measured benefit preserving offline and upgrade.

### 4D · Maintainability

- **A07, A13, A14.** Rerun production reachability from current entry points (lazy routes, historical renderers). Remove proven dead code and unnecessary exports; move meaningful assertions to live callers. Clear ownership boundaries from the indexed validator and sync changes. Simplify practice and `ActiveSession` only with cohesive extractions preserving transaction and interaction behaviour. Recheck advisory reachability; keep ExcelJS, no breaking downgrade.

### 4E · Input and browser support

- **L11 and A27.** Review native composition, Latin predictive conversion, selection, caret, deletion, native undo, shortcut capture/dispatch, AltGr, held keys, desktop autofocus and mobile keyboard resizing; fix reproduced defects with browser coverage. Document supported browser versions by feature. Shared cancellable deadline fallback when `AbortSignal.any`/`.timeout` are missing. Explain missing Web Locks for study time and account actions; keep manual export/restore where folder access is unavailable. Physical Android/iOS IME stays with L12.

### Phase closure

Full unit suite, `npm run check`, local-only and synthetic-cloud production builds, full Playwright suite and mocked sync journeys. Historical backup, Dexie and installed-PWA upgrades from v0.13.5 including offline reload and missing-asset recovery. Compatibility fixtures and Phase 2–3 regressions (A28–A31, U17–U18). L13 inventory comparison on desktop and phone, both themes; refresh only approved differences. Record benchmarks, test counts, skips and limitations; reconcile docs; `git diff --check`; commit, push, verify the closing SHA. Physical-device and hosted-service checks go into one Phase 5 release checklist.

## Checkpoint register

| Checkpoint | Status | Commit | Evidence and notes |
| --- | --- | --- | --- |
| Intake | Done | `7cd96eb`, intake commit | Audit commit cherry-picked; IDs A32–A40 assigned; head `d01e4ca` rechecked. Browser performance baseline deferred to the start of 4C.3 (no performance-sensitive path changes before then). |
| 4A.1 | Done | this commit | `src/backup/capacity.ts`: 128 MiB UTF-8 limit, compact `serializeBackup`, `prepareFullBackup` (validate then serialize) used by Download full backup, folder backup and Download recovery copies (oversized copies reported individually); `readBackupFile` checks size before reading and accepts indented files. Unit `capacity.test.ts` (UTF-8 counting incl. surrogates, exact/+1 boundary, indented = compact restore, oversized unread, malformed). Opt-in `KOTOBA_BENCHMARK=1 capacity.large.test.ts`: synthetic 5,000 words / 50,001 attempts / 501 sessions incl. an interrupted session with feedback measured **45,162,552 compact vs 77,214,445 indented bytes**; download and verified folder outputs restored into fresh fake-IndexedDB profiles equal the source (excluding `exportedAt`) with the exact paused feedback. Browser `management.spec.ts` (3 passed, Chrome for Testing 158 headless): downloaded file is compact; an indented copy restores identically. |
| 4A.2 | Done | this commit | `validateBackup` now parses once and runs indexed semantic checks (`checkBackup`); prospective Undo states reuse those checks without re-parsing the whole backup (previously a full Zod parse per checkpoint); attempt, question, correction and checkpoint lookups use maps. Active-session feedback must be the current question's saved attempt for one of its targets with field-order-insensitive equal content; inactive sessions keep the existing existence check. `unresolvedSense` (domain/meanings) marks sense links to removed meanings: backups and sync keep them, contextual exercise eligibility and rotation skip them, Word details and the sentence editor flag them, and saving the editor without a new choice keeps the original reference and contextual fields (previously silently dropped). Spreadsheet preview and commit reject new dangling links; an unchanged existing unresolved sentence may round-trip. Unit `backupSemantics.test.ts` (8): paused restore, manual acceptance, feedback from another session/question/changed content rejected with database unchanged, field order, legacy dangling link restore and exclusion, spreadsheet rejection and round trip. Full unit suite 414 passed / 3 skipped. Browser `sense-links.spec.ts` passed. Known limitation: a spreadsheet export containing a legacy unresolved link must be relinked before importing into a different library (full backups keep it). |
| 4A.3 | Open | | |
| 4A.4 | Open | | |
| 4A.5 | Open | | |
| 4B.1 | Open | | |
| 4B.2 | Open | | |
| 4B.3 | Open | | |
| 4B.4 | Open | | |
| 4B.5 | Open | | |
| 4C.1 | Open | | |
| 4C.2 | Open | | |
| 4C.3 | Open | | |
| 4D | Open | | |
| 4E | Open | | |
| Closure | Open | | |

## Continuation instructions

1. Follow the STABILIZATION.md continuation procedure, but check out the working branch named in **Resume here** (fetch it by name) and confirm its remote SHA.
2. Read this file's register; take the first checkpoint not marked Done. Read only the files that checkpoint names plus their tests.
3. Run focused tests (`npx vitest run <paths>`) during work; full suite and build only at phase closure or when a change touches shared infrastructure.
4. Update the register row (status, commit, evidence), **Resume here** in STABILIZATION.md, commit with a `v0.13.5 — Phase 4 <checkpoint>: …` subject, push, and verify `git ls-remote`.
