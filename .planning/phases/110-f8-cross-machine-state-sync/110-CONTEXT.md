# Phase 110: F8 cross-machine state sync - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning
**Mode:** Auto-generated (discuss skipped — infrastructure phase)

<domain>
## Phase Boundary

State snapshots replicate across linked machines: pair/link/unlink/status/list/revoke with expiry and revocation; deterministic conflict resolution; offline queue with replay on reconnect; explicit disconnected mode.

</domain>

<decisions>
## Implementation Decisions

### Claude's Discretion
- **Transport**: extend tools/substrate-link (pair/status/unlink/revoke exist); add snapshot push/pull over the same channel; outbound-only.
- **Identity**: stable machine id (no host PII, established pattern); short-lived codes with TTL; revocation list enforced both ends.
- **Conflicts**: same version → dedupe; divergent versions → last-writer-wins with lineage note + human-visible conflict record; never silent overwrite.
- **Offline**: durable outbox per peer (reuse event-dead-letter pattern); replay in order on reconnect; disconnected status explicit.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- tools/substrate-link/{link,revoke}.sh + SPEC.md (pair/status/unlink/revoke, machine id, TTL codes)
- packages/mcp-server/src/session-registry.ts (Phase 103 snapshot reads), event-dead-letter store (Phase 76)
- Live windows granted for cross-machine drills

### Established Patterns
- Fail-closed auth; redacted logs; fake-only unit tests; live proof with recorded evidence

### Integration Points
- SessionRegistry snapshots are the payload; F4 read API is the local counterpart

</code>

<specifics>
## Specific Ideas

Implements the Wave 9 F8 deferral: cross-machine state sync over the link layer.

</specifics>

<deferred>
## Deferred Ideas

None. Multi-primary mesh topologies stay out of scope (pairwise links only).

</deferred>
