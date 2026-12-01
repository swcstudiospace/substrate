# Phase 97 PLAN — Session retention and memory governance

Context: 97-CONTEXT.md. Worktree `/root/src/worktrees/as-v111-p97` (stacked on 96). Edit only; skip ALL gates/formatters/tests (orchestrator verifies). Do not commit. No merges. No live token handling; redact everything.

File ownership (one owner each, no overlap): U1 owns record-capture paths; U2 owns flush/suspend paths; U3 owns ONLY new operator-command files (read-only elsewhere).

## Wave 1 (3 parallel units)

### U1 — durable session records + no-silent-loss audit

Targets: `packages/cli/src/session/` (record/capture paths), `packages/collectors/src/cursor-stop.ts` (read-only reference).
- Map every "said/did" capture path (transcript refs, lesson flush, checkpoint metadata): what is a POINTER vs a DURABLE RECORD. Close the gap where the program demands records: extend capture so suspend/crash loses nothing observable (follow existing write-ahead pattern; no new storage backend).
- Audit every drop path (journal full, write failure, corrupt entry, unsupported surface): each must emit a VISIBLE record (log line + pending entry + test), never silent. Add missing ones with co-located tests.
- Acceptance: pointer-vs-record table (doc comment or co-located doc); every drop path has a failing-without-fix test proving visibility; no host installs; no cap-value changes.

### U2 — suspend flush + wake triggers

Targets: `packages/cli/src/session/` (flush/suspend paths ONLY), hook + drift idle surfaces (read-only reference).
- Implement suspend path: immediate FULL memory flush — session state → pending journal + event payloads; transient state explicitly purged (prove with test: post-flush transient reads return empty, journal holds the state).
- Wake-up ONLY via ATTN trigger (nothing polls in background): wire ATTN + idle as the two wake sources through existing hook/drift surfaces; document the host-policy contract (who suspends, who wakes, what "immediate" means in ms budget).
- Acceptance: flush test (state→journal→events, transient gone), wake-source test (ATTN wakes, no background timer exists — assert no interval/timer in the path), no host installs.

### U3 — operator tooling, no host installs

Targets: NEW files under `packages/cli/src/session/` (e.g. `retention-status.ts` + test) ONLY; everything else read-only.
- CLI-readable retention posture: pending-journal depth vs cap (with near-full warning threshold surfaced, not just full-refusal), unsynced count, oldest unsynced age, last flush outcome. Pure/read-only commands; no daemons, no units, no timers.
- Acceptance: new command file(s) + co-located tests proving read-only (no writes outside test tmp), output includes depth/cap/near-full flag/oldest-age; zero edits to existing source.

## Wave 2 (orchestrator integration)

Reconcile U1/U2/U3, wire the three into one coherent `session retention` surface if they fit (else document the seam), full union verification, commit, closeout.
