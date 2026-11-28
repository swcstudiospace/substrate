# Phase 116: F14 Hindsight self-improvement automation - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning
**Mode:** Auto-generated (discuss skipped — infrastructure phase)

<domain>
## Phase Boundary

Scheduled re-scoring of Hindsight edges on new evidence; contradiction handling keeping both sides with lineage (never delete audit history); decay of disproven relations; bounded traversal with empty-graph fallback.

</domain>

<decisions>
## Implementation Decisions

### Claude's Discretion
- **Scheduler**: interval-based re-score job (durable cursor, idempotent); explicit bounds (max edges per run).
- **Contradictions**: both sides kept with lineage + confidence; decay multiplies disproven edges; audit history immutable.
- **Traversal**: depth limit + visited set; empty graph degrades to direct recall (no expansion), never blocks.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- Phase 101 relations + banks, Hindsight client, scheduler patterns (timers in units, not installed without operator approval)

### Established Patterns
- No silent deletion; lineage everywhere; fake-only tests; live proof with recorded evidence

### Integration Points
- Improves F2 graph continuously; F6 recall consumes updated scores

</code>

<specifics>
## Specific Ideas

Closes the self-improvement loop: the graph learns from use without human babysitting or history loss.

</specifics>

<deferred>
## Deferred Ideas

None. Timer install stays operator-gated (host units pattern).

</deferred>
