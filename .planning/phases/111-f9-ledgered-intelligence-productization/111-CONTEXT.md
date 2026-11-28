# Phase 111: F9 ledgered intelligence productization - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning
**Mode:** Auto-generated (discuss skipped — infrastructure phase)

<domain>
## Phase Boundary

Curated promotion flow: explicit promote action records a devnet receipt (tx id, timestamp, verification status); duplicates spend nothing; recall surfaces verified/untrusted/pending badges; outage queues with replay, never silent trust.

</domain>

<decisions>
## Implementation Decisions

### Claude's Discretion
- **Promotion**: explicit API/CLI action with content hash, prior version link, rationale, session identity; fail-closed without devnet authority.
- **Dedup**: content-hash idempotency — duplicate promotion returns existing receipt, no new spend.
- **Verify-on-read**: recall checks receipt status live; unverified/failed shows untrusted badge with reason; secrets can never be promoted (validation rejects).
- **Outage**: pending queue with bounded retries + dead-letter; replay on recovery.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- packages/ledger/src/* (memo, merkle, anchor jobs), Solana devnet anchor-run.ts, memory-recall.ts ledger status plumbing (Phase 105)
- F7 gap-closure proved manual promotion end-to-end (evidence in 106-SUMMARY)

### Established Patterns
- Devnet only; fail-closed config; redaction on write path; fake-only tests + live proof with recorded evidence

### Integration Points
- Recall path (F6) surfaces badges; episodic records (Phase 84) link receipts

</code>

<specifics>
## Specific Ideas

Productizes the F7 manual proof into a first-class promotion flow with verify-on-read everywhere.

</specifics>

<deferred>
## Deferred Ideas

None. Mainnet stays out of scope permanently (devnet-only constraint).

</deferred>
