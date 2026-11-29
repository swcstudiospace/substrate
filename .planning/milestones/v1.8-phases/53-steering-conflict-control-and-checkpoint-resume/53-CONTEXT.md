# Phase 53: Steering, conflict control and checkpoint/resume - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Verification-refresh of shipped work (merged PR #136; re-verified
2026-11-18: 4/4 criteria passed, no blocking gaps). No new code: confirm
directives stay queued→acknowledged→audited with hold-on-audit-failure,
same-id conflicts emit events without auto-resolve, watcher gaps mark the
view unknown until rescan, and plan-step restart yields exactly one
completion record. Refresh stale refs (branch `357d6b15` pin) only.
</domain>

<decisions>
## Implementation Decisions

- **D-01:** Re-verify, don't rebuild; refresh stale report refs —
  rationale: 4/4 criteria pass, gaps summary is clean.
- **D-02:** Keep audit-hold and no-auto-resolve semantics untouched —
  rationale: both are the phase's safety invariants.
- **D-03:** Leave residuals as operator decisions (migration 33 opt-in,
  live delivery, real kill-and-restart) — rationale: explicitly out of
  scope per roadmap status line.

### Claude's Discretion
- Exact wording of the refreshed verification report; which archived
  v1.5 artifacts to cite vs. re-quote.
</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `planning/steering{,-store}.ts` (+ tests) — directive queue/ack/audit; audit table env-gated (default off).
- `planning/conflicts.ts` (+ test) — conflict events; `gateConflictSensitiveWrite` has no production caller yet.
- `planning/observer.ts`, `report.ts` — watcher gap → unknown view until full rescan.
- `planning/checkpoint{,-store}.ts` (+ tests) — fsync/rename atomicity, keyed by phase id + step + file hash.

### Established Patterns
- Targeted `bun test` per criterion; gates (tsc, Biome, full suite) out of scope.

### Integration Points
- Needs Ph.52 index/presence, Ph.20 client identity; audit table in `index-store.ts`; executor outside repo.
</code_context>

<specifics>
## Specific Ideas

- Prior record: v1.8 `53-VERIFICATION.md` (passed 2026-11-18); design in v1.5 `53-steering-conflict-control/`.
- Proof stays isolated: per-criterion test selections; no live stack.
</specifics>

<deferred>
## Deferred Ideas

None — migration 33 apply, live delivery, real kill test stay operator-gated.
</deferred>
