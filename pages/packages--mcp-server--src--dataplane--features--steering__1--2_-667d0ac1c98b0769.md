<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/steering (1/2)","sourcesHash":"fad4206c30a63fb422463d7530bc684cffa4eb55ae1623e219af68e16199dc6f","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/features/steering/boundary.ts","packages/mcp-server/src/dataplane/features/steering/contention.ts","packages/mcp-server/src/dataplane/features/steering/context.ts","packages/mcp-server/src/dataplane/features/steering/control.ts","packages/mcp-server/src/dataplane/features/steering/delivery.ts","packages/mcp-server/src/dataplane/features/steering/directive.ts","packages/mcp-server/src/dataplane/features/steering/effects.ts","packages/mcp-server/src/dataplane/features/steering/export.ts","packages/mcp-server/src/dataplane/features/steering/fanout.ts","packages/mcp-server/src/dataplane/features/steering/index.ts","packages/mcp-server/src/dataplane/features/steering/kill.ts","packages/mcp-server/src/dataplane/features/steering/lib.ts","packages/mcp-server/src/dataplane/features/steering/liveness.ts"]} -->
# packages/mcp-server/src/dataplane/features/steering (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the dataplane features for steering live sessions, including directive delivery, pauses, contention, conditional triggers, and session termination.

## Interface

`packages/mcp-server/src/dataplane/features/steering/index.ts` exports `STEERING_MODULES`, aggregating the feature modules from the other files. `packages/mcp-server/src/dataplane/features/steering/boundary.ts` exports `toolCheckpoints` (`CF-STEERING-06`), `pauseGate` (`CF-STEERING-07`), `CheckpointData`, `GateData`, and `BOUNDARY_MODULES`. `packages/mcp-server/src/dataplane/features/steering/contention.ts` exports `contention` (`CF-STEERING-13`), `conditional` (`CF-STEERING-14`), `heldByContention`, `LATE_TRIGGER_MS`, and `CONTENTION_MODULES`. `packages/mcp-server/src/dataplane/features/steering/context.ts` exports `contextItems` (`CF-STEERING-18`) and `CONTEXT_MODULES`. `packages/mcp-server/src/dataplane/features/steering/delivery.ts` exports `deliveryReceipts` (`CF-STEERING-03`), `pushDelivery` (`CF-STEERING-04`), `RECEIPT_BUFFER_MAX`, `pushedDirectives`, `claimForPoll`, and `DELIVERY_MODULES`. `packages/mcp-server/src/dataplane/features/steering/directive.ts` exports `directiveLifecycle` (`CF-STEERING-01`), `durableInbox` (`CF-STEERING-02`), `persistDirective`, and `DIRECTIVE_MODULES`. `packages/mcp-server/src/dataplane/features/steering/effects.ts` exports `effectEvidence` (`CF-STEERING-08`) and `EFFECT_MODULES`; `packages/mcp-server/src/dataplane/features/steering/export.ts` exports `exportOutbox` (`CF-STEERING-05`), `EXPORT_MAX_ATTEMPTS`, `EXPORT_CLAIM_TIMEOUT_MS`, and `EXPORT_MODULES`; `packages/mcp-server/src/dataplane/features/steering/fanout.ts` exports `fanout` (`CF-STEERING-10`), `retarget` (`CF-STEERING-11`), and `FANOUT_MODULES`; `packages/mcp-server/src/dataplane/features/steering/kill.ts` exports `killOrders` (`CF-STEERING-17`) and `KILL_MODULES`; `packages/mcp-server/src/dataplane/features/steering/liveness.ts` exports `liveness` (`CF-STEERING-15`), `sessionTail` (`CF-STEERING-16`), `LIVENESS_GRACE_MS`, `TAIL_BUFFER`, and `LIVENESS_MODULES`. `packages/mcp-server/src/dataplane/features/steering/lib.ts` exports shared validators and helpers including `ID`, `BINDING`, `BODY`, `PROOF`, `DIRECTIVE_TTL_MS`, `inboxOf`, `held`, `queueDirective`, `answerDirective`, `sessionProof`, `liveSessions`, `readLedger`, `records`, and `isMutation`; `packages/mcp-server/src/dataplane/features/steering/control.ts` exports `controlOf` and `ControlPlanePort`. Features interact through `context.features.create`, `act`, `get`, and `list`, plus `observe` handlers and periodic `sweep` runs defined in each feature.

## Contracts

Surface actions that act for a session call `sessionProof` in `packages/mcp-server/src/dataplane/features/steering/lib.ts`, which returns `null` for server actors and otherwise requires the live-session authority to accept the binding. `injectable` in `packages/mcp-server/src/dataplane/features/steering/boundary.ts` excludes directives blocked by `heldByContention`; that function blocks directives in held contentions and blocks every redirect when two or more redirects are queued. A pause is excluded from contention creation and from the `deliverable` contended marking. `pauseGate` returns `allowed: false` for a mutating tool while `pausedBy` finds a queued or gated pause, and its `check` query catches errors and returns `allowed: true, advisory: true`. Checkpoint `hold` requires a pending pause, `inject` refuses when a pause is pending, `resume` requires a live session in `RESUMED` state, and `acknowledge` requires no pending directive to remain `queued`. Conditional directives require a non-past `expires_at` and at least one trigger component, fire only for matching events inside the armed-to-expiry window, and queue only when the target session is live. Receipt actions restrict delivery and read reports to the recipient surface unless the actor is the server with a matching ledger note; resolution requires a session answer. Push delivery creates rows only for queued directives with matching sequence, and `confirm` records `via` as `push` or `poll` depending on the actor. Export commit checks the payload hash, reclaim and exhaust apply after `EXPORT_CLAIM_TIMEOUT_MS`, and `exhaust` requires attempts to reach `EXPORT_MAX_ATTEMPTS`. Kill approval by a non-server actor refuses the record owner; server approval requires an HTIL verdict from another operator surface. Liveness keeps `lastProofAt` monotonic via `newest`, and tail polling returns at most `TAIL_BUFFER` entries.

## Connections

The module depends on `../../../planning/steering.ts` and `../../../planning/steering-delivery.ts` for directive records, inbox types, priorities, and queued-action names; on `../../catalogue/steering.ts` for catalogue data types; on `../../engine/types.ts` for `feature`, `creation`, `action`, `query`, ledger and record walking, and actor types; and on `../../contracts.ts` for `mutatingTool`. `packages/mcp-server/src/dataplane/features/steering/lib.ts` reads `deps.substrate.steering.inbox`, `deps.substrate.liveSessions`, and the ledger through engine helpers. `packages/mcp-server/src/dataplane/features/steering/control.ts` reads `deps.substrate.spacetimeControl`; delivery, directive, and liveness features call it when non-null. The export feature writes through `deps.sql` when present, fanout and retarget read live sessions and the session registry, kill reads the HTIL bus and revokes node leases through the substrate, and liveness reads presence, ledger events, and the SpacetimeDB board session when available.

## Review notes

Check that every new surface action or query keeps a `sessionProof` or equivalent actor guard, and that operator-only creates and actions retain their role. Check state transitions against their `from` lists, especially checkpoint `clear`/`pending`/`held`/`released`, contention `contended`/`held`/`resolved`, and inbox `queued`/`restored`/`acknowledged`/`expired`. Check `observe` and `sweep` paths for duplicate effects: receipt buffering in `packages/mcp-server/src/dataplane/features/steering/delivery.ts` is a per-substrate `WeakMap` capped at `RECEIPT_BUFFER_MAX`, push injection is distinguished by `via`, and retarget creates a new directive id before answering the original as declined. Check fallback branches that return success-shaped results, notably the pause-gate `check` catch branch and the context `assemble` catch branch. Check redaction in `packages/mcp-server/src/dataplane/features/steering/context.ts` and tail entry construction in `packages/mcp-server/src/dataplane/features/steering/liveness.ts` when bodies, summaries, or argument keys change.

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
