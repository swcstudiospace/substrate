<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/steering (1/2)","sourcesHash":"984f88386f716508c9ff16f02d623a34fd7f57e00d343cb01d1d67f14d118ed9","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/steering/boundary.ts","packages/mcp-server/src/dataplane/features/steering/contention.ts","packages/mcp-server/src/dataplane/features/steering/context.ts","packages/mcp-server/src/dataplane/features/steering/control.ts","packages/mcp-server/src/dataplane/features/steering/delivery.ts","packages/mcp-server/src/dataplane/features/steering/directive.ts","packages/mcp-server/src/dataplane/features/steering/effects.ts","packages/mcp-server/src/dataplane/features/steering/export.ts","packages/mcp-server/src/dataplane/features/steering/fanout.ts","packages/mcp-server/src/dataplane/features/steering/index.ts","packages/mcp-server/src/dataplane/features/steering/kill.ts","packages/mcp-server/src/dataplane/features/steering/lib.ts","packages/mcp-server/src/dataplane/features/steering/liveness.ts"]} -->
# packages/mcp-server/src/dataplane/features/steering (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements live-session steering features in the dataplane, covering directive lifecycle, delivery, pause enforcement, contention, conditional triggers, context fitting, effect checks, export, fan-out, retargeting, kill orders, and session liveness.

## Interface

- `packages/mcp-server/src/dataplane/features/steering/index.ts` exports `STEERING_MODULES`, aggregating the `*_MODULES` arrays from the sibling files.
- `packages/mcp-server/src/dataplane/features/steering/directive.ts` exports `directiveLifecycle` (`CF-STEERING-01`), `durableInbox` (`CF-STEERING-02`), `persistDirective`, `UnifiedData`, `InboxData`, and `PendingDirective`.
- `packages/mcp-server/src/dataplane/features/steering/delivery.ts` exports `deliveryReceipts` (`CF-STEERING-03`), `pushDelivery` (`CF-STEERING-04`), `pushedDirectives`, `claimForPoll`, `RECEIPT_BUFFER_MAX`, `ReceiptData`, and `PushData`.
- `packages/mcp-server/src/dataplane/features/steering/export.ts` exports `exportOutbox` (`CF-STEERING-05`), `EXPORT_MAX_ATTEMPTS`, `EXPORT_CLAIM_TIMEOUT_MS`, `OutboxData`, and `ExportedCommand`.
- `packages/mcp-server/src/dataplane/features/steering/boundary.ts` exports `toolCheckpoints` (`CF-STEERING-06`), `pauseGate` (`CF-STEERING-07`), `CheckpointData`, and `GateData`.
- `packages/mcp-server/src/dataplane/features/steering/effects.ts` exports `effectEvidence` (`CF-STEERING-08`) and `EffectData`.
- `packages/mcp-server/src/dataplane/features/steering/fanout.ts` exports `fanout` (`CF-STEERING-10`), `retarget` (`CF-STEERING-11`), `FanoutData`, and `RetargetData`.
- `packages/mcp-server/src/dataplane/features/steering/contention.ts` exports `contention` (`CF-STEERING-13`), `conditional` (`CF-STEERING-14`), `heldByContention`, `LATE_TRIGGER_MS`, `ContentionData`, and `ConditionalData`.
- `packages/mcp-server/src/dataplane/features/steering/kill.ts` exports `killOrders` (`CF-STEERING-17`) and `KillData`.
- `packages/mcp-server/src/dataplane/features/steering/liveness.ts` exports `liveness` (`CF-STEERING-15`), `sessionTail` (`CF-STEERING-16`), `LIVENESS_GRACE_MS`, `TAIL_BUFFER`, `LivenessData`, and `TailData`.
- `packages/mcp-server/src/dataplane/features/steering/context.ts` exports `contextItems` (`CF-STEERING-18`) and `ContextData`.
- `packages/mcp-server/src/dataplane/features/steering/control.ts` exports `controlOf` and `ControlPlanePort`; `packages/mcp-server/src/dataplane/features/steering/lib.ts` exports shared schemas, constants, and helpers including `queueDirective`, `answerDirective`, `held`, `inboxOf`, `liveSessions`, `sessionProof`, `readLedger`, `records`, `isMutation`, `pathsOf`, and `pathMatches`.

## Contracts

- Most surface actions and queries require `sessionProof` unless the actor is the server; some paths explicitly skip that proof for operators, notably inbox acknowledgement and contention delivery.
- `heldByContention` excludes directives in held contention records and excludes all queued redirects when at least two are queued; pauses are excluded from contention creation and from the deliverable-query fallback marking.
- Pause enforcement applies only to mutating tools: checkpoint creation computes `hold` from a paused state or queued pause, and the pause-gate `check` query returns `allowed: false` only when a mutating tool is paused.
- The pause-gate `check` query catches read failures and returns `allowed: true` with `advisory: true`; the contention `deliverable` query catches contention-read failures and returns queued directives with non-pauses marked contended; the context `assemble` query catches record-read failure and returns a fallback notice or `null`.
- Receipt records are readable only by an operator or the sender/recipient surfaces; out-of-order delivery/read notes are buffered per substrate up to `RECEIPT_BUFFER_MAX`, with further drops counted.
- Directive and inbox expiry use `DIRECTIVE_TTL_MS`; a plane-closed acknowledgement is distinguished from a session answer by the presence of a reason.
- Export claims lapse after `EXPORT_CLAIM_TIMEOUT_MS`; commit requires the committed payload hash to equal the claimed hash, reclaim requires fewer than `EXPORT_MAX_ATTEMPTS`, and exhaustion requires attempts to be exhausted and lapsed.
- Kill approval requires a second operator: a non-server approver must not be the record owner, while a server approver requires an HTIL approve verdict from another operator surface.
- Retarget acceptance by the server requires proven or attested lineage, exactly one live successor of the same surface and repo, and a non-redirect action; a directive that already moved cannot move again through that path.

## Connections

- Feature definitions use `feature`, `creation`, `action`, and `query` from `packages/mcp-server/src/dataplane/features/steering/lib.ts`'s imported engine types via `../../engine/types.ts`.
- Directive state depends on the steering inbox and planning modules: `../../../planning/steering.ts`, `../../../planning/steering-delivery.ts`, and `../../../planning/steering-tools.ts`.
- Catalogue types come from `../../catalogue/steering.ts`; tool mutation classification comes from `../../contracts.ts`; ledger receipt parsing in liveness and effects uses `../../receipts.ts`.
- `controlOf` reads `deps.substrate.spacetimeControl` and is used by delivery, directive lifecycle, and liveness code; liveness and kill code also read session registry, presence, ledger, HTIL bus, and lease APIs through `FeatureDeps`.
- Kill, fan-out, and retarget code use `operatorSurfaces` from `../../../config.ts`; fan-out also uses `scopeRepoId` from `../../../event.ts`.

## Review notes

- Check every `from`/`to` transition and role together; several guards return different results for server, operator, owner surface, and session-proof holders.
- Check fallback branches separately from success branches, especially pause-gate advisory allowance, contention delivery on read failure, and context fallback output.
- Check sweep and observer paths for duplicate work: queued events can create inbox, push, receipt, contention, checkpoint, gate, and lifecycle records, and several sweeps retry the same actions.
- Check time handling around `deps.now()`, ISO timestamps, TTLs, grace periods, trigger windows, and ledger `since` filters.
- Check writer and surface filtering in ledger-derived logic; several functions ignore events not written by the server, the target surface, or an operator surface.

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
