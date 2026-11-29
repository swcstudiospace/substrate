# Phase 54: Planning observability and migration inventory - Plan

**Goal:** Close out owner-gated Phase 54 with the single operator GreptimeDB rehearsal as the only remaining step.
**Mode:** owner-validation
**Scope:** Only `.planning/milestones/v1.5-phases/54-planning-observability/VERIFICATION.md`, plus stale path/wording fixes in that dir. NO product code (`telemetry.ts`, `observer.ts`, `states.ts`, `read.ts`, `config.ts`, wiring, dashboards), NO tests, NO docs, NO plan edits. No store writes by the agent; no cutover, DNS change, or production deploy.

## Steps

1. **Re-confirm in-repo green:** run `bun test packages/mcp-server/src/planning/states.test.ts packages/mcp-server/src/planning/telemetry.test.ts` (expect 30 pass / 0 fail), `bun test packages/mcp-server/src/planning/observer.test.ts -t "planning.transition"` (expect 10 pass / 0 fail), and `bun test scripts/dashboards.test.ts` (expect 21 pass / 0 fail). Record exact counts; any failure escalates out of this plan.
2. **Operator rehearsal, live write:** operator writes one `applied` and one `refused` row to the `planning.transition` series on a non-production GreptimeDB (metrics-history switch on), then reads both rows back. Expected: one row per transition labelled `outcome=applied` / `outcome=refused` at the record's instant. Record who ran it, which store (existing non-prod vs fresh scratch), and the read-back evidence.
3. **Stdout-fallback expectation:** run the same transition with GreptimeDB disabled/unreachable and confirm it appears as exactly one stdout JSON line. Needs no store; agent may run this half if the operator prefers.
4. **Update the verification record:** in `VERIFICATION.md`, record the operator outcome (rows read back, or an explicit operator refusal), move `status` off `human_needed` (to `passed` on success), refresh `verified` date and `covered_digest`, and keep the F1–F10 follow-ups parked and the Greptile P2 disposition with the orchestrator's Greptile gate.
5. **No-code confirmation:** run `git status --porcelain` scoped to the phase's covered source files and confirm zero product-code delta from this close-out; only `VERIFICATION.md` (plus stale wording) may change.

## Acceptance

- Named bun suites green with recorded counts (states/telemetry 30, observer-transition 10, dashboards 21); `verification.status` honest: `passed` only if the operator confirms both rows read back (or records an explicit refusal with rationale); otherwise `human_needed` carries over with the exact blocking reason.
- Greptile P2 left to the orchestrator gate; F1–F10 stay parked unless a parent decision seeds a future phase.

## AI-SPEC verdict

N/A — no new AI integration; this phase adds deterministic telemetry (GreptimeDB/stdout sinks), a pure session-state derivation, and a static migration-inventory runbook. Do not create AI-SPEC.md.

## Research note

Close-out must confirm: (a) in-repo truths 1–3 still green at current HEAD, (b) operator ran the live `planning.transition` rehearsal on a non-production store and read back one `applied` + one `refused` row (or recorded a refusal), (c) stdout fallback emits one JSON line with GreptimeDB disabled, (d) VERIFICATION.md moved off `human_needed` only on that operator evidence.

## Patterns note

No new code — closest analog is the 2026-11-12 re-verification already in `VERIFICATION.md` (status downgraded `passed` → `human_needed` solely for the unrunnable operator-gated rehearsal; in-repo gates green, no gaps, no regressions).
