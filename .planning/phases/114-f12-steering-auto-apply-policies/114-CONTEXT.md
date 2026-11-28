# Phase 114: F12 steering auto-apply policies - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning
**Mode:** Auto-generated (discuss skipped — infrastructure phase)

<domain>
## Phase Boundary

Consent framework moving consented sessions from propose-only to gated auto-apply: allowlisted TODO mutations with size limits, per-application audit with revert, kill-switch halting auto-apply immediately, no self-trigger loops.

</domain>

<decisions>
## Implementation Decisions

### Claude's Discretion
- **Consent modes**: propose-only (default) / gated auto-apply per session, explicit opt-in recorded with session identity.
- **Gates**: allowlisted mutation ops, payload size limits, instruction-injection validation, rate limit per session.
- **Safety**: every applied steer audited with one-step revert; kill-switch stops auto-apply instantly; loop guard blocks steering output that would re-trigger steering.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- Phase 104 steering injection (filters, idempotency, ordering, propose path, revert, rate-limit, kill-switch primitives)

### Established Patterns
- Single operator per session; fail-closed on validation; audit everything

### Integration Points
- Extends F5; consumed by live sessions that opt in

</code>

<specifics>
## Specific Ideas

Completes the steering arc: from propose-only (safe default) to audited auto-apply for consenting sessions.

</specifics>

<deferred>
## Deferred Ideas

None. Cross-session auto-steering stays gated behind explicit consent (no ambient auto-apply).

</deferred>
