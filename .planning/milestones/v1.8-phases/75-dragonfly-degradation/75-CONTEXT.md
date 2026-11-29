# Phase 75: DragonflyDB degradation - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Re-derive the Phase 75 verification at current HEAD (`cafc58e6`). Scope is
`packages/mcp-server` + `packages/observability`: confirm the two ROADMAP
criteria still hold and refresh the stale `75-VERIFICATION.md` (2026-11-20;
its `covered_files` cite `.planning/phases/75-...` paths that do not exist).
No behavior changes, no new flags, no migrations.

</domain>

<decisions>
## Implementation Decisions

### Refresh strategy
- **D-01:** Treat the 2026-11-20 `passed` (2/2) report as the base; prior
  decisions D75-1–D75-4 stand — rationale: all key symbols
  (`breakerPolicyOf`, `staleGenerations`, `sendBudgetRefusal`) intact at HEAD.
- **D-02:** Re-check only the two criteria plus corrected `covered_files`
  paths — rationale: one commit since verification touched phase files.
- **D-03:** Keep live-Dragonfly proof operator-gated, not a repo gap —
  rationale: plan acceptance already marks it outside the tasks.

### Claude's Discretion
- Whether to re-run the three named test files or rely on read-only
  re-derivation during verify (this discuss step runs nothing).
- Exact wording of the corrected `covered_files` list.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `breaker.ts: callPlane`/`BreakerOpenError` — the reused cache-plane signal.
- `admission.ts: admit` + `budgetBody` — per-class `refused`/`bypass` policy.
- `cache.ts: staleGenerations` — refused bumps keep reads on the source.

### Established Patterns
- New `_BREAKER` flags default to fail-open; invalid values refuse boot via
  `ConfigError`; only breaker refusals are policed (timeouts stay `bypass`).

### Integration Points
- `server.ts: sendBudgetRefusal` (503 + `Retry-After`); `slo.ts` excludes
  `refused` from the admission numerator by design (R3).

</code>

<specifics>
## Specific Ideas

- Named tests: `cache-breaker.test.ts`, `admission.test.ts`,
  `http.admission.test.ts` (85 pass at last re-run).
- Residual R1 (cross-process staleness, 5-min brief TTL bound) stays documented.

</specifics>

<deferred>
## Deferred Ideas

- None — discussion stayed within phase scope (live-plane proof already
  operator-gated; durable unconfirmed-bump marker remains a follow-up).

</deferred>

---
*Phase: 75-dragonfly-degradation*
*Context gathered: 2026-11-28*
