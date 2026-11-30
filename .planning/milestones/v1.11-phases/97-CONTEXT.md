# Phase 97 CONTEXT — Session retention and memory governance

Worktree `/root/src/worktrees/as-v111-p97`, branch `gsd/v1-11-97-retention`, stacked on 96 (deps installed).

## Inherits (verified, not assumed)

- Write-ahead pending journal (`packages/cli/src/session/pending.ts`): atomic 0600 writes in 0700 dir, strict reads, `MAX_PENDING_ITEMS` cap ("already holds N items; run `substrate session sync`"), `substrate session sync` delivery, commit-pending statuses.
- Checkpoint write-ahead (`session/checkpoint.ts`): journal BEFORE request; unrecorded/conflict outcomes; transcript pointer (opaque id, never path).
- Transcript ports per surface (`session/transcript-port.ts`, rollback TranscriptPort: never rewrites; `unsupported` per surface).
- `substrate session hook` + `substrate drift --idle` (existing trigger surfaces).
- cursor-stop hook flushes session lessons (`collectors/src/cursor-stop.ts` → `flushSessionLesson`).
- Phase 93: brief staleness alert (freshness precedent for visible-loss signaling).

## Scope (program binding)

1. Durable session records: anything said/did survives (records, not just pointers, where the program demands).
2. No silent loss: every drop path emits a visible record (the pending-journal pattern generalized).
3. Queue cap honored + surfaced (near-full alert, not just refusal at full).
4. Operator tooling with NO host installs (CLI-side only; no systemd/unit changes).
5. Suspend+resume under host policy: ATTN + idle wake-ups; wake-up via ATTN trigger only, nothing in background; suspend triggers immediate full memory flush (session state → pending journal + event payloads; transient state gone, proven).

## Non-goals

Host installs (systemd units/timers), changing the journal cap value unilaterally (surface it; owner decides), prod restores, touching existing archive runners.
