# Phase 112: F10 temporal analytics store - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning
**Mode:** Auto-generated (discuss skipped — infrastructure phase)

<domain>
## Phase Boundary

Windowed recency queries, staleness detection, out-of-order event reconcile, retention with explicit archival — TimescaleDB semantics over the event stream.

</domain>

<decisions>
## Implementation Decisions

### Claude's Discretion
- **Facts**: timestamped state versions, recall hit/miss, steer applied/rejected/reverted, lesson reuse; ingested-at vs occurred-at separated for clock skew.
- **Queries**: windowed counts, recency ranking, staleness flags, steering effectiveness; late events upsert by version (no dupes).
- **Retention**: explicit archival markers, never silent disappearance; degraded to non-temporal ranking when analytics path is down.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- Greptime `agent_events` (Phase 102 subscription), TimescaleDB index patterns, Phase 84 episodic records

### Established Patterns
- Idempotent upserts; fail-open reads with degraded flags; fake-only tests

### Integration Points
- F2 graph scoring consumes recency; F6 recall uses temporal boost; F5 steering effectiveness feeds back

</code>

<specifics>
## Specific Ideas

Gives the Fabric a time dimension: what is fresh, what went stale, what worked.

</specifics>

<deferred>
## Deferred Ideas

None. No new databases — TimescaleDB semantics over existing stores.

</deferred>
