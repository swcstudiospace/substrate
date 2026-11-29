# Phase 62: Soak, runbooks and v1.6 close - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

The milestone is proven for sessions that run for days and documented for operation (SOTA-18). Delivered and merged: 72 h simulated soak (injected clocks), runbook set, ADRs 0004–0007 + `docs/ussr-integration.md`, planning records, `v1.6-MILESTONE-AUDIT.md` — committed on `gsd/v16-int` (soak 8752578, ADRs a8346f7, planning a37a805), merged as PR #130 (2026-10-28); milestone override-closed and archived by owner decision. VERIFICATION status `passed` (3/3). This is a verification-refresh of a stale report, not a rebuild.
**Out of scope:** any behaviour change; real multi-day production run; milestone re-completion; live/operator-gated steps.
</domain>

<decisions>
## Implementation Decisions

### Refresh scope (auto-accepted)
- **D62-C1: No code changes.** Soak tests, runbooks, ADRs stand as merged; planner emits a report-only refresh. Rationale: roadmap Status Complete, verification passed.
- **D62-C2: Record the audit-header staleness as accepted debt, don't rewrite history.** Audit header still describes five unmerged draft PRs; ROADMAP/STATE already record the PR #130 merge. Rationale: owner override closeout 2026-10-28 accepted open items as debt.
- **D62-C3: Simulation limits stay as stated.** Injected clocks/fakes, outage-not-replica-switch failover, ~65 s suite. Rationale: phase deliberately ships simulation; production proof was never in scope.
- **D62-C4: No live steps.** LightRAG deploy, anchor funding/timer, devnet sends, production migrations remain operator-gated. Rationale: not required by this phase's goal.

### Claude's Discretion
- Report wording and path re-resolution only (v1.6 archive layout); no doc rewrites beyond noting stale pointers.
</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/mcp-server/src/soak-multiday.test.ts` + `soak.testkit.ts` (`CAPS`, `SoakClock`, handle tracker, `FakeLedger`/`FakeIndex`, `SoakRedis`/`SoakRpc`/`SoakChain`) — 72 h bounded-memory/resume/failover simulation.
- `packages/cli/src/session/soak.test.ts` — 44 real checkpoints over 73 simulated h, outage journaling, mid-restore kill recovery.
- Runbooks `docs/runbooks/{index-migration-rehearsal,lightrag-storage-topology,anchor-chain-outage,devnet-reset-and-reanchor,session-rollback,anchor-signer-rotation,consistency-verify,memory-capsules}.md`; ADRs 0004–0007 + `docs/ussr-integration.md`.
### Patterns
- Simulation on injected clocks, seeded randomness, no network; caps asserted hourly with two-hour tripwire; handle tracker catches leaked timers (cf. 901c58f `stopRetainDrain`).
### Integration Points
- `.planning/milestones/v1.6-{ROADMAP,MILESTONE-AUDIT}.md` archive; STATE.md Run 8; sibling repos read-only (hooks are proposals).
</code_context>

<specifics>
## Specific Ideas

- Refresh target: `VERIFICATION.md` (passed, read on main at 31a9bb36, nothing executed) in `.planning/milestones/v1.6-phases/62-soak-and-close/`; prior `CONTEXT.md`/`SUMMARY.md` adjacent.
- Pins to cite: commits 8752578 / a8346f7 / a37a805 / 901c58f; PR #130 merge 2026-10-28; audit `v1.6-MILESTONE-AUDIT.md` (104 lines).
- Explicitly carry forward: criterion 1 MET-with-fakes caveat; timeout/file-header residual risks; gap closure of phases 58/59/61 belongs elsewhere.
</specifics>

<deferred>
## Deferred Ideas

- Real multi-day production soak (never in scope).
- Replica-switch failover simulation (outage/recovery only).
- Operator-gated live steps from the milestone audit.
</deferred>
