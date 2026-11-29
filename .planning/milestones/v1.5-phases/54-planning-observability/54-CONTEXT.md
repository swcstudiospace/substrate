# Phase 54: Planning observability and migration inventory - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Owner-gated close-out. Phase 54 shipped (SOTA-10, merged as PR #135): every
phase transition emits a `planning.transition` GreptimeDB metric with stdout
fallback, the session view reports exactly one of LOADING/EMPTY/STALE/DEGRADED/
ERROR/SUCCESS, and `docs/runbooks/railway-migration-inventory.md` separates
disk state from Railway-hosted state. VERIFICATION.md (2026-11-12): 3/3 truths
met in-repo, status `human_needed`. No cutover, DNS change, or production
deploy is in scope — the runbook states this itself.
</domain>

<decisions>
## Recommendations (auto-accepted)

- **Close out with the single operator rehearsal as the only remaining step:**
  write one `applied` and one `refused` row to `planning.transition` on a
  non-production GreptimeDB (metrics-history switch on) and read both back.
  Rationale: unit tests use fake writers only; a live store write is
  operator-gated and no agent may perform it.
- **Keep the stdout-fallback expectation in the rehearsal:** same transition
  with GreptimeDB disabled/unreachable must appear as one stdout JSON line.
  Rationale: it is success criterion 1's second half and needs no store.
- **Leave the Greptile P2 ("Directory failures hide transitions") to the
  orchestrator's Greptile gate.** Rationale: verifier notes `unpublishedOutcome`
  covers the added/changed-paths case; not this phase's call.

### Claude's Discretion

- Whether the rehearsal runs against the existing non-production GreptimeDB or
  a fresh scratch instance, and who reads the rows back.
- Whether F1–F10 inventory follow-ups stay parked or seed a future phase.
</decisions>

<code_context>
## Reusable Assets / Integration Points

- `packages/mcp-server/src/planning/telemetry.ts` (`planning.transition`,
  outcomes `applied`/`refused`, Greptime + stdout sinks, `emitTransition`).
- `packages/mcp-server/src/planning/observer.ts` (transition pipeline,
  single-flight scan, `unpublishedOutcome`); `states.ts` + `read.ts` (session
  view); `planning/config.ts` (`SUBSTRATE_PLANNING_SCAN_INTERVAL_MS`).
- Wiring: `service.ts` (sink selection), `index.ts` (shutdown flush);
  `scripts/dashboards.ts` + `substrate-data-planes.json` (chart panel).
- `docs/runbooks/railway-migration-inventory.md` (4 sections, F1–F10).
- Tests: `states/telemetry/observer/dashboards` suites (all green per report).
</code_context>

<specifics>
## Specifics

- No source, test, doc, or plan edits; no store writes by the agent. Success =
  operator confirms one `applied` + one `refused` row read back (or records a
  refusal), and the phase status moves off `human_needed`.
- Depends on Phase 52 (transition source) and Phase 53 (steering/checkpoint
  states); both precede, no re-verification of them here.
</specifics>

<deferred>
## Deferred

- Live GreptimeDB rehearsal of `planning.transition` (the human item above).
- F1–F10 migration follow-ups; any cutover, DNS, or production deploy work.
- Greptile P2 disposition (orchestrator gate, not this phase).
</deferred>
