# Phase 97 VERIFICATION — Session retention and memory governance

Branch `gsd/v1-11-97-retention` (stacked on 96). Commit 2cae1bf (+854/-9).

## What shipped

- No-silent-loss, two gaps closed: hook always emits stderr on `failed`/`unrecorded` (was silent without `--verbose`); `writeConsumed` failure now attaches a `hintNote` instead of vanishing. Both with fail-without-fix tests.
- Pointer-vs-record map (checkpoint header doc): file state + omp fork + rollback outcome + session-end lesson = DURABLE; transcript position = POINTER; steering-consumed = CACHE.
- `suspend.ts` (new): full flush session-state → pending journal + event payloads, transient purged only on full success (retained for sync-then-retry otherwise); `WAKE_TRIGGERS = ["attn"]`, no timers/threads/polling in module; host-policy contract + 1s budget in header.
- `retention-status.ts` (new, pure read-only): depth/cap, near-full surfaced at 400/500, unsynced + never-attempted counts, corrupt reported-never-deleted, oldest unsynced age, last-flush sidecar receipt (sibling of journal, never inside it).
- No cap-value changes, no host installs, no new backends.

## Verification

- `tsc --noEmit`: clean.
- Session union `packages/cli/src/session/`: 424/424 (was 418/424: 3 stale-silence trigger tests updated to new behavior + 3 new retention tests fixed to valid `ckpt_` ids and `seq >= 1`).
- Both test-file truncations (dropped braces from unit mis-edits) repaired by owning units; one-token `seq` fix inline, verified.
- U1's trigger-fix assertion matches the real emitted line (proven by the green suite, not by report).
