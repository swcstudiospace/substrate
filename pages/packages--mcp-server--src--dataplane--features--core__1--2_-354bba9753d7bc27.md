<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/core (1/2)","sourcesHash":"91b6e7facf596bb0b746b54133ecc1a79698facce7a69a2e9bcddab369c7bfd5","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/core/anchor.ts","packages/mcp-server/src/dataplane/features/core/breaker.ts","packages/mcp-server/src/dataplane/features/core/budget.ts","packages/mcp-server/src/dataplane/features/core/control.ts","packages/mcp-server/src/dataplane/features/core/delivery.ts","packages/mcp-server/src/dataplane/features/core/hitl.ts","packages/mcp-server/src/dataplane/features/core/index.ts","packages/mcp-server/src/dataplane/features/core/lease.ts","packages/mcp-server/src/dataplane/features/core/outbox.ts","packages/mcp-server/src/dataplane/features/core/planning.ts","packages/mcp-server/src/dataplane/features/core/repo.ts","packages/mcp-server/src/dataplane/features/core/rollback.ts","packages/mcp-server/src/dataplane/features/core/run.ts","packages/mcp-server/src/dataplane/features/core/shared.ts","packages/mcp-server/src/dataplane/features/core/test-support.ts"]} -->
# packages/mcp-server/src/dataplane/features/core (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the core dataplane feature state machines for runs, leases, control, delivery, and planning records.

## Interface

`packages/mcp-server/src/dataplane/features/core/index.ts` exports `CORE_MODULES`, aggregating `controlModules`, `leaseModules()`, `hitlModules`, `rollbackModules`, `anchorModules()`, `planningModules()`, `breakerModules`, `outboxModules`, `deliveryModules()`, `windowModules`, and `budgetModules`. Factories accepting injectable ports are `anchorModules(ports)` in `packages/mcp-server/src/dataplane/features/core/anchor.ts`, `deliveryModules(source)`, `leaseModules(source)`, and `planningModules(source)` in their respective files, plus `solanaAnchorPort(makeRpc, runner)` and `gitRepoSource(run)` in `packages/mcp-server/src/dataplane/features/core/repo.ts`. Other exported entry points are `breakerModules`, `budgetModules`, `hitlModules`, `outboxModules`, `rollbackModules`, and data types including `AnchorData`, `BreakerData`, `BudgetData`, `ControlData`, `BoardData`, `PinData`, `TrainData`, `QuestionData`, `LeaseData`, `HandoffData`, `OutboxData`, `ReservationData`, `DriftData`, `SeedData`, and `HoldData`. `packages/mcp-server/src/dataplane/features/core/run.ts` exports `leasesOf`, `liveLease`, `runOwner`, `drivesRun`, and `runEnded` for sibling features. `packages/mcp-server/src/dataplane/features/core/shared.ts` exports validators `Id`, `Text`, `Short`, `Sha256Hex`, `GitSha`, `RepoName`, `SurfaceName`, `Empty`, helpers `isoAt`, `addSeconds`, `past`, `ageSeconds`, `sha256Sync`, `readLedger`, `allLedger`, `ledgerHas`, `allRecords`, `field`, `actionOf`, `transitionsOf`, and `sessionActive`.

## Contracts

Features enforce state transitions through `feature`, `creation`, `action`, and `query` definitions with role checks, Zod inputs, guards, and `context.features.act` effects. Record keys are pipe-joined strings validated by `Id` excluding `|`. Many guards return `LEDGER_DOWN` from `packages/mcp-server/src/dataplane/features/core/shared.ts` when ledger reads return null, and return descriptive refusal strings otherwise. `packages/mcp-server/src/dataplane/features/core/anchor.ts` requires a recorded checkpoint digest match on create, searches up to 5 pages of 100 memos in `find`, treats failed transactions as non-anchors, defers with exponential backoff capped at 3600 seconds, and sweeps pending, submitting, and deferred records every 60 seconds. `packages/mcp-server/src/dataplane/features/core/lease.ts` enforces strictly sequential fences, holder-only heartbeat and answer via `holderProof`, takeover only after the answer deadline with no holder activity, and reap only after `reapSeconds`, except handoff leases which never reap. `packages/mcp-server/src/dataplane/features/core/breaker.ts` counts distinct trusted-runner unit ids, trips at `threshold`, and probes only after `openUntil`. `packages/mcp-server/src/dataplane/features/core/budget.ts` computes remaining tokens from `foldBudgets` and same-day reservations, denying or expiring when insufficient or past `expiresAt`. `packages/mcp-server/src/dataplane/features/core/control.ts` rejects superseded directive families, gated or landed steps, non-worker reporters, and stale board versions. `packages/mcp-server/src/dataplane/features/core/delivery.ts`, `packages/mcp-server/src/dataplane/features/core/planning.ts`, and `packages/mcp-server/src/dataplane/features/core/rollback.ts` require matching repo, ledger, or tree evidence before moving to green, merged, landed, resolved, or recovered states.

## Connections

Code depends on `../../engine/types.ts` for `feature`, `action`, `creation`, `query`, `trustedRunner`, `writerOf`, and `ServerContext`; on `../../catalogue/core.ts` for record types; and on sibling `shared.ts`, `run.ts`, and `repo.ts`. External imports shown include `@​substrate/ledger` in `anchor.ts`, `zod` throughout, `../../../loop-budget.ts` in `budget.ts`, `../../../gpc/machine.ts` in `control.ts` and `shared.ts`, `../../../planning/checkout.ts` and `../../../planning/position.ts` in `repo.ts` and `planning.ts`, and `../../../event.ts`, `../../../reserved-actions.ts`, `../../../config.ts`, and `../../../types.ts` in `outbox.ts`, `hitl.ts`, and `lease.ts`. Runtime access goes through `context.features`, `context.deps.ledger`, `context.deps.substrate`, `context.deps.config`, and `context.lock`.

## Review notes

Check key construction and `keyPrefix` queries when changing identifiers, since scoping relies on exact pipe-joined prefixes. Verify every new guard handles null ledger results distinctly from empty results. Verify trusted-writer filtering with `trustedRunner` and `writerOf` remains on ledger-derived decisions in `breaker.ts`, `delivery.ts`, and `hitl.ts`. Check sweep and observe handlers for duplicate effects: they call `act` repeatedly and rely on state guards and idempotency such as anchor memo search, outbox `fabric_delivery` lookup, and board directive replay under `context.lock`. Confirm role and surface checks in `control.ts`, `lease.ts`, and `hitl.ts` still match the intended actor after any change to `Actor` or lease ownership in `run.ts`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/features/collectors/testkit.ts`
- `packages/mcp-server/src/dataplane/features/corpus/deletes.ts`
- `packages/mcp-server/src/dataplane/features/corpus/digest-gap.ts`
- `packages/mcp-server/src/dataplane/features/corpus/dispute-neardup.ts`
- `packages/mcp-server/src/dataplane/features/corpus/drift-extract.ts`
- `packages/mcp-server/src/dataplane/features/corpus/host.ts`
- `packages/mcp-server/src/dataplane/features/corpus/jobs-migration.ts`
- `packages/mcp-server/src/dataplane/features/corpus/refusal-rescan.ts`
- `packages/mcp-server/src/dataplane/features/corpus/regression-root.ts`
- `packages/mcp-server/src/dataplane/features/corpus/skip-sync.ts`

## Files

- `packages/mcp-server/src/dataplane/features/core/anchor.ts`
- `packages/mcp-server/src/dataplane/features/core/breaker.ts`
- `packages/mcp-server/src/dataplane/features/core/budget.ts`
- `packages/mcp-server/src/dataplane/features/core/control.ts`
- `packages/mcp-server/src/dataplane/features/core/delivery.ts`
- `packages/mcp-server/src/dataplane/features/core/hitl.ts`
- `packages/mcp-server/src/dataplane/features/core/index.ts`
- `packages/mcp-server/src/dataplane/features/core/lease.ts`
- `packages/mcp-server/src/dataplane/features/core/outbox.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/repo.ts`
- `packages/mcp-server/src/dataplane/features/core/rollback.ts`
- `packages/mcp-server/src/dataplane/features/core/run.ts`
- `packages/mcp-server/src/dataplane/features/core/shared.ts`
- `packages/mcp-server/src/dataplane/features/core/test-support.ts`
