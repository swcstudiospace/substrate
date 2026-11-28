# Phase 113: F11 ephemeral cache service - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning
**Mode:** Auto-generated (discuss skipped — infrastructure phase)

<domain>
## Phase Boundary

Version-keyed recall cache with TTL + explicit invalidation, stampede protection via single-flight, bulk invalidation API, chunked oversized entries, outage fallback to source of truth.

</domain>

<decisions>
## Implementation Decisions

### Claude's Discretion
- **Keys**: scope + queryHash + stateVersion (+ generation counters); stale versions never masquerade as fresh.
- **Single-flight**: concurrent identical loads share one backend call; losers wait, none duplicate work.
- **Bulk ops**: per-worktree/per-graph invalidation API; oversized entries stored by reference + chunked fetch.
- **Fallback**: cache loss is never data loss; bypass counts as metric, degraded flag on responses.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- ReadThroughCache (`packages/mcp-server/src/cache.ts`), Dragonfly gate (DG-1a/DG-1b), generation-counter invalidation, recordReplay-friendly seams

### Established Patterns
- Cache-aside, TTLs, fail-open on down; never authoritative; fake-only tests

### Integration Points
- Serves F6 recall path and F5 steering proposals; invalidated by F1/F2 state-version advances

</code>

<specifics>
## Specific Ideas

Extracts and hardens the ad-hoc caching already spread across recall/brief paths into one version-keyed service.

</specifics>

<deferred>
## Deferred Ideas

None. No new infrastructure — DragonflyDB semantics over the existing cache plane.

</deferred>
