# Phase 115: F13 recall eval harness - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning
**Mode:** Auto-generated (discuss skipped — infrastructure phase)

<domain>
## Phase Boundary

Judge-based recall scoring, regression suite, and per-plane coverage matrix for recall quality: graded query set, relevance + provenance scoring, regressions fail the gate, coverage tracked over time.

</domain>

<decisions>
## Implementation Decisions

### Claude's Discretion
- **Eval set**: graded queries with expected docs/entities; deterministic judge (rules-based first, no LLM dependency for the gate).
- **Gate**: regressions fail `bun run verify`-adjacent script or dedicated eval command; per-plane coverage matrix in SUMMARY.
- **Tracking**: coverage recorded per run; drift visible across milestones.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- Recall path (F6), verification harness conventions (`bun test` focused files), docs-golden fixtures pattern

### Established Patterns
- Deterministic, fake-first; live spot-checks recorded as evidence, never required for green

### Integration Points
- Scores F6 recall and F2 graph expansion; feeds milestone audit evidence

</code>

<specifics>
## Specific Ideas

Makes recall quality measurable and regression-proof instead of anecdotal.

</specifics>

<deferred>
## Deferred Ideas

None. LLM-judge scoring stays out (deterministic rules judge for the gate).

</deferred>
