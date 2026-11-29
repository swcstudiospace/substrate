# Phase 50: Dragonfly Pub/Sub for Real-time Events - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Dragonfly pub/sub carries wake-up hints so Greptime events reach planes in real time; the ledger stays the source of truth. Hint-driven cache invalidation is out of scope (owner-narrowed D50-e). Only the operator-gated live proof remains.

</domain>

<decisions>
## Implementation Decisions

### Hint contract and publish semantics
- Keep bus in new `event-bus.ts`, never in `cache.ts` — preserves the cache conformance lock.
- Keep channel `substrate:v1:events` and six-field hint (`v,id,kind,surface,graph_id,ts`) — no summary, payload, or text on the wire.
- Keep publish-after-ledger-write, fire-and-forget, counted and never throwing — emit result stays unchanged.
- Keep 1024-byte oversize drop (not truncate) and malformed-ignore with counters — bounded, observable failure handling.

### Stream wake-up and resilience
- Keep hint-wakes-idle-reader in `/events/stream`, unsubscribe on close — missed hint costs latency, not data.
- Keep 1 s doubling to 30 s reconnect backoff plus publisher drop-and-rebuild with identity guard — one blip cannot silence publishing.

### Configuration and docs
- Keep `SUBSTRATE_EVENT_BUS` off by default; bad value refuses boot; on-but-no-endpoint is off with logged reason — fail-open.
- Keep `docs/data-planes.md` "Event wake-up hints" wording: hints only, ledger authoritative, no hint-driven invalidation — docs match tests.

### Claude's Discretion
- Live Dragonfly proof setup (endpoint, stream timing harness) — operator-gated, planner defers to human runbook.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `event-bus.ts` (`createEventBus`, `EVENT_BUS_CHANNEL`, backoff/counters); `service.ts` (`publishHint`, `eventBusHealth`); `server.ts` stream `wake()`/`tick()` + cleanup.
### Established Patterns
- Fire-and-forget counted publish, fail-open when off; fake-client bus tests and long-idle stream wake tests.

### Integration Points
- Emit path after ledger write; `/events/stream` idle loop; `/healthz.eventBus` counters; `config.ts loadEventBusSettings` + `flag-registry.ts` row.

</code_context>

<specifics>
## Specific Ideas

No specific requirements — preserve shipped behavior; live subscription plus wake-up latency timing is the operator-run human step.

</specifics>

<deferred>
## Deferred Ideas

- Hint-driven cache invalidation — explicitly out of scope (D50-e); generation counters remain authority.
- Silent-drop detection after resolved subscription; measured wake-up latency gain — operator-gated follow-ups.

</deferred>
