<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/steering (1/2)","sourcesHash":"1d5af34529a79054d8749cb0fa6af9a4fc0b552ecc1aea4a5e50815441011a7b","sourceSha":"be719f13bbfeff71c5560aeace9a615a204a9f2a","sources":["packages/mcp-server/src/dataplane/features/steering/boundary.ts","packages/mcp-server/src/dataplane/features/steering/contention.ts","packages/mcp-server/src/dataplane/features/steering/context.ts","packages/mcp-server/src/dataplane/features/steering/control.ts","packages/mcp-server/src/dataplane/features/steering/delivery.ts","packages/mcp-server/src/dataplane/features/steering/directive.ts","packages/mcp-server/src/dataplane/features/steering/effects.ts","packages/mcp-server/src/dataplane/features/steering/export.ts","packages/mcp-server/src/dataplane/features/steering/fanout.ts","packages/mcp-server/src/dataplane/features/steering/index.ts","packages/mcp-server/src/dataplane/features/steering/kill.ts","packages/mcp-server/src/dataplane/features/steering/lib.ts","packages/mcp-server/src/dataplane/features/steering/liveness.ts"]} -->
# packages/mcp-server/src/dataplane/features/steering (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements live steering of running sessions — queuing directives, pausing, arbitrating, delivering, and auditing them — as dataplane features in `packages/mcp-server/src/dataplane/features/steering/index.ts`.

## Interface

`packages/mcp-server/src/dataplane/features/steering/index.ts` exports `STEERING_MODULES`, aggregating `DIRECTIVE_MODULES`, `DELIVERY_MODULES`, `EXPORT_MODULES`, `BOUNDARY_MODULES`, `EFFECT_MODULES`, `SUPERSEDE_MODULES`, `FANOUT_MODULES`, `CONTENTION_MODULES`, `LIVENESS_MODULES`, `KILL_MODULES`, and `CONTEXT_MODULES`; the `supersede.ts` source was not shown. Each feature is built with `feature`/`creation`/`action`/`query` from the engine and is invoked via creates, actions, queries, `observe` handlers on ledger events, and periodic `sweep` runs.

Exports include `toolCheckpoints` and `pauseGate` in `packages/mcp-server/src/dataplane/features/steering/boundary.ts`, `contention` and `conditional` in `packages/mcp-server/src/dataplane/features/steering/contention.ts`, `contextItems` in `packages/mcp-server/src/dataplane/features/steering/context.ts`, `deliveryReceipts` and `pushDelivery` in `packages/mcp-server/src/dataplane/features/steering/delivery.ts`, `directiveLifecycle` and `durableInbox` in `packages/mcp-server/src/dataplane/features/steering/directive.ts`, `effectEvidence` in `packages/mcp-server/src/dataplane/features/steering/effects.ts`, `exportOutbox` in `packages/mcp-server/src/dataplane/features/steering/export.ts`, `fanout` and `retarget` in `packages/mcp-server/src/dataplane/features/steering/fanout.ts`, `killOrders` in `packages/mcp-server/src/dataplane/features/steering/kill.ts`, and `liveness` and `sessionTail` in `packages/mcp-server/src/dataplane/features/steering/liveness.ts`. Cross-file helpers include `heldByContention`, `controlOf`, `persistDirective`, `pushedDirectives`, `claimForPoll`, and the shared validators and accessors in `packages/mcp-server/src/dataplane/features/steering/lib.ts`.

## Contracts

Most surface creates and actions require `sessionProof` in `packages/mcp-server/src/dataplane/features/steering/lib.ts`; the server actor bypasses it, and a missing live-sessions authority returns a refusal string. `heldByContention` excludes directives in `held` contentions and, when two or more redirects are queued, all redirects; a `pause` is rejected from contention creation and never blocked in the `deliverable` query. `pauseGate` only blocks mutating tools, its `check` query returns `{allowed:true, advisory:true}` on any thrown error, and `violate` caps stored violation ids at 100.

`durableInbox` refuses queueing when `deps.sql` fails a `select 1`, expires records after `DIRECTIVE_TTL_MS`, and distinguishes session answers from plane closures via `sessionAnswer` (acknowledged with a `reason` counts as no answer). `deliveryReceipts` buffers unapplied server notes up to `RECEIPT_BUFFER_MAX` (1000), then increments `dropped`. `exportOutbox` reclaims `dispatched` rows after `EXPORT_CLAIM_TIMEOUT_MS` and exhausts them at `EXPORT_MAX_ATTEMPTS` (5); `commit` writes the `live_facts` row in its guard before transitioning. `conditional` requires a non-past `expires_at` and at least one trigger dimension. `fanout` rejects empty, oversized (>500), or quorum-exceeding selections. `retarget` auto-accepts only non-redirects with attested lineage and exactly one successor. `killOrders` requires a second operator (or HTIL answer from another operator surface) before `start` pauses and `finish` revokes leases and closes the session.

## Connections

Files depend on `planning/steering.ts`, `planning/steering-delivery.ts`, and `planning/steering-sessions-store.ts` for the inbox and directive types; `steering-messaging.ts` for receipt actions; `catalogue/steering.ts` for data shapes; `engine/types.ts` for `feature`, `records`, `walkLedger`, and `writerOf`; `contracts.ts` for `mutatingTool`; `receipts.ts` for `captureOf`; `redact.ts`; `config.ts` for `operatorSurfaces`; and `planes/spacetime-control.ts` via `controlOf` in `packages/mcp-server/src/dataplane/features/steering/control.ts`, which returns `null` when `deps.substrate.spacetimeControl` is absent. `lib.ts` wraps `deps.substrate.steering.inbox`, `liveSessions`, and the ledger.

## Review notes

Check guard ordering where `data` re-reads state the guard already validated and throws on loss (inbox, lifecycle, push, conditional). Check fallback paths that return permissive results on read failure: `pauseGate.check`, `contention.deliverable`, and `contextItems.assemble`. Check `observe` and `sweep` idempotency, since they create and act on records from repeated events. Check state-machine `from` lists against new states, key construction (session-scoped prefixes, hashed contention and retarget keys), and caps on buffered or versioned arrays.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/features/ledger/common.ts`
- `packages/mcp-server/src/dataplane/features/observability/shared.ts`
- `packages/mcp-server/src/dataplane/hooks/steering.ts`

## Files

- `packages/mcp-server/src/dataplane/features/steering/boundary.ts`
- `packages/mcp-server/src/dataplane/features/steering/contention.ts`
- `packages/mcp-server/src/dataplane/features/steering/context.ts`
- `packages/mcp-server/src/dataplane/features/steering/control.ts`
- `packages/mcp-server/src/dataplane/features/steering/delivery.ts`
- `packages/mcp-server/src/dataplane/features/steering/directive.ts`
- `packages/mcp-server/src/dataplane/features/steering/effects.ts`
- `packages/mcp-server/src/dataplane/features/steering/export.ts`
- `packages/mcp-server/src/dataplane/features/steering/fanout.ts`
- `packages/mcp-server/src/dataplane/features/steering/index.ts`
- `packages/mcp-server/src/dataplane/features/steering/kill.ts`
- `packages/mcp-server/src/dataplane/features/steering/lib.ts`
- `packages/mcp-server/src/dataplane/features/steering/liveness.ts`
