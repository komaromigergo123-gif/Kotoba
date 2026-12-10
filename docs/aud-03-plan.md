# AUD-03 follow-up plan: long-session write and sync growth (owner decision D17)

Status: **awaiting owner decision.** v0.14.5 makes no change to Undo or session storage. The
v0.14.5 task requires a stop before a new portable format, migration, protocol change,
incompatible Undo representation or writer barrier. Every correction below needs at least one
of these.

## Finding

The audit diagnostic `docs/audit/diagnostics/long-session-growth.test.ts` still passes on
v0.14.5 (the behavior is unchanged). Each answer rewrites:

- the whole session row (questions, feedback and history);
- the Undo checkpoint, which holds two more full copies of the session: `session` (the state
  before the answer) and `expectedSession` (the guard that the session has not changed since).

`sessions` and `undoCheckpoints` are portable tables, so all three copies enter every sync
delta. The audit measured a per-answer delta of about 1.6 KB × the answers so far: 170,932 B
after 100 answers and 634,413 B after 400.

## What v0.14.5 already changes

AUD-02 no longer re-uploads the whole library on the first sync of each app load. The
long-session cost therefore now comes only from the per-answer delta above, not from repeated
full uploads.

## Options

| Option | Change | Saving | Compatibility cost |
| --- | --- | --- | --- |
| A | Replace `expectedSession` with a compact guard (a session revision or a hash of its canonical content). | About one third of each per-answer delta. | Undo representation change. Older readers (v0.14.4) parse checkpoints with a non-strict schema, so they drop the new field and lose Undo for such a checkpoint. They can also write the checkpoint back without the guard. This needs format 16 with a server writer barrier (the D11/D15 pattern) and a migration. |
| B | Keep Undo checkpoints on the device (not portable). | About two thirds. | Sync format change: Undo no longer follows a session to another device, and older clients keep uploading checkpoints. Needs format 16, a writer barrier and a migration; backups keep or drop checkpoints explicitly. |
| C | Store per-answer session state incrementally, or bound the questions retained from unlimited batches. | The remaining linear part (the session row itself). | Session representation change, affecting Session history, resume and backups. This is the largest change and needs format 16. |
| D | Defer. Rely on AUD-02 and document the exposure. Reopen when a long session's delta exceeds an agreed size. | None per answer. | None. |

## Recommendation

**D for v0.14.5, then A + B together as one format-16 release.** A and B share a single writer
barrier, migration and rollout, removing about two thirds of the per-answer sync cost. C would
follow only if long unlimited sessions remain costly afterwards. The format-16 release would
reuse the D11/D15 procedure:

- a server-first migration and a pre-adoption revert;
- hosted verification on the test project;
- the same-device residual-risk decision, as for D12 and D16.

## Tests for the eventual change

- A size-regression test bounding the per-answer delta (audit gap T3).
- Undo across a reload and across devices.
- An older-reader round trip.
- The writer-barrier refusal.
