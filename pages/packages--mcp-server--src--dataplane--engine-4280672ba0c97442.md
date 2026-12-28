<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/engine","sourcesHash":"5069897f298af29b2416b013c5ee34948bfe2e6482b6f44e96d023b2f10b358d","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/engine/engine.ts","packages/mcp-server/src/dataplane/engine/locks.ts","packages/mcp-server/src/dataplane/engine/memory-store.ts","packages/mcp-server/src/dataplane/engine/migration.ts","packages/mcp-server/src/dataplane/engine/paging.ts","packages/mcp-server/src/dataplane/engine/pg-store.ts","packages/mcp-server/src/dataplane/engine/registry.ts","packages/mcp-server/src/dataplane/engine/store.ts","packages/mcp-server/src/dataplane/engine/testing.ts","packages/mcp-server/src/dataplane/engine/tools.ts","packages/mcp-server/src/dataplane/engine/types.ts","packages/mcp-server/src/dataplane/engine/writer.ts"]} -->
# packages/mcp-server/src/dataplane/engine

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module executes catalogue-defined feature lifecycles over a single record store, emitting ledger events and running observers and sweeps.

## Interface

- `packages/mcp-server/src/dataplane/engine/engine.ts` exports `FeatureEngine`, `createServiceEngine`, `serviceLedger`, `withStringsCleaned`, `ReadOutcome`, `ListOutcome`, `FeatureEngineCounts`, `FeatureEngineOptions`, `MAX_DATA_BYTES`, `MAX_KEY_CHARS`, and `MAX_OBSERVE_DEPTH`. `FeatureEngine` provides `describe`, `get`, `list`, `create`, `act`, `query`, `runs`, `serverContext`, `serverQuery`, `features`, `observe`, `start`, `stop`, `sweep`, `idle`, and `counts`.
- `packages/mcp-server/src/dataplane/engine/tools.ts` exports `registerDataplaneTools`, which registers `dataplane_describe`, `dataplane_get`, `dataplane_act`, and `dataplane_query` and forwards them to `FeatureEngine`.
- `packages/mcp-server/src/dataplane/engine/types.ts` defines `FeatureModule`, `Creation`, `Action`, `Query`, `FeatureRecord`, `FeatureApi`, `ServerContext`, `Actor`, `Role`, `Outcome`, `QueryOutcome`, `Refusal`, `OutcomeCode`, and the `creation`, `action`, `query`, and `feature` helpers. It re-exports paging and writer helpers.
- `packages/mcp-server/src/dataplane/engine/store.ts` defines `FeatureStore`, `StoreFilter`, `Transition`, and `UnavailableFeatureStore`. Implementations are `PostgresFeatureStore` in `packages/mcp-server/src/dataplane/engine/pg-store.ts` and `MemoryFeatureStore` in `packages/mcp-server/src/dataplane/engine/memory-store.ts`.
- `packages/mcp-server/src/dataplane/engine/locks.ts` exports `createLocks`, `Lock`, `Locks`, and `LockPool`. `packages/mcp-server/src/dataplane/engine/paging.ts` exports `walkRecords`, `walkLedger`, and `WALK_MAX`. `packages/mcp-server/src/dataplane/engine/writer.ts` exports `stampWriter`, `writerOf`, `trustedRunner`, and `WRITER_FIELD`. `packages/mcp-server/src/dataplane/engine/registry.ts` exports `FEATURE_MODULES`. `packages/mcp-server/src/dataplane/engine/testing.ts` exports `testHarness`.

## Contracts

- The constructor throws for a module absent from the catalogue, a duplicate module id, or a module action named `create`. Modules are enabled only when their catalogue surface is allowed by `deps.config.dataplane.surfaces`.
- `admit` rejects guest surfaces, unknown features, and disabled features. Role checks in `roleRefusal` bypass only server actors; `owner`, `peer`, `operator`, and `server` roles otherwise restrict callers as coded.
- Inputs are parsed with Zod schemas. Parse failures return `dataplane.invalid-input` with at most eight issues. Record data is passed through `withStringsCleaned`, JSON-round-tripped by `storable`, and refused when its encoded size exceeds `MAX_DATA_BYTES`.
- Creates insert version `1`; actions require the record state to be in `action.from`, then swap to `action.to` at `version + 1`. Both `insert` and `swap` in the store implementations write the record and its `Transition` together or neither.
- A create for an existing readable key replays unless the module `conflict` hook returns a string. An action replays only when its repeat mode is not `move`, the record is already at `action.to`, and `lastTransition` matches action, actor surface, version, and input digest.
- Guard strings become `dataplane.refused`. Exceptions from store, query, create, and action paths become `dataplane.unavailable`. Publish, effect, observer, and sweep failures increment `counts()` tallies instead of changing the returned outcome.
- `observe` drops work when stopped, when depth exceeds `MAX_OBSERVE_DEPTH`, or when the queue reaches its capacity. `stop` clears timers and queued observations, waits for in-flight work, and closes locks.

## Connections

- `packages/mcp-server/src/dataplane/engine/engine.ts` reads feature specifications from `FEATURES`, repository scope through `authorizeRepo`, `grantedRepos`, and `substrate.scopedRepoRefusal`, event emission through `deps.substrate.emit` or the supplied `emit`, and ledger reads through `deps.ledger`.
- `packages/mcp-server/src/dataplane/engine/pg-store.ts` uses Bun `SQL` against `dataplane_records` and `dataplane_transitions` from `packages/mcp-server/src/dataplane/engine/migration.ts`. `createServiceEngine` builds a separate lock pool when both SQL and a Postgres URL are present.
- `packages/mcp-server/src/dataplane/engine/locks.ts` uses `AsyncLocalStorage` for nested holds and Postgres advisory locks when a pool is supplied; otherwise it serializes names within the process.
- `packages/mcp-server/src/dataplane/engine/testing.ts` combines `FeatureEngine`, `MemoryFeatureStore`, stubbed substrate behaviour, and an in-memory ledger for tests.

## Review notes

- Check that every public path still applies admission, role, repository-scope, read-rule, input-schema, and key handling: `get`, `list`, `createRecord`, `move`, `query`, `replay`, and the scoped view built by `viewFor`.
- Check store parity between `PostgresFeatureStore` and `MemoryFeatureStore` for filtering, ordering, cursor handling, visible repositories, insert-if-absent, and version compare-and-swap.
- Check replay changes against `digestOf`, `repeats`, `Transition.inputDigest`, and the `repeat` setting, especially for actions whose target state is also a source state.
- Check lock changes for nested-name reuse, per-name ordering, re-reading records under action locks, and separation between the lock pool and the store pool.
- Check observer changes for `depthOf`, queue capacity, draining after `stop`, per-module sweep de-duplication, and tally increments in `fail`.
- Check writer changes so `stampWriter` removes caller-supplied writer values, `writerOf` accepts only `server` or known surfaces, and `trustedRunner` rejects a null writer.

<!-- openwiki:generated -->

## Used by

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
- `packages/mcp-server/src/dataplane/features/core/windows.ts`
- `packages/mcp-server/src/dataplane/features/events/broker.ts`
- `packages/mcp-server/src/dataplane/features/events/causality.ts`
- `packages/mcp-server/src/dataplane/features/events/dead-letter.ts`
- `packages/mcp-server/src/dataplane/features/events/fixtures.testkit.ts`

## Files

- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/locks.ts`
- `packages/mcp-server/src/dataplane/engine/memory-store.ts`
- `packages/mcp-server/src/dataplane/engine/migration.ts`
- `packages/mcp-server/src/dataplane/engine/paging.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/engine/store.ts`
- `packages/mcp-server/src/dataplane/engine/testing.ts`
- `packages/mcp-server/src/dataplane/engine/tools.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
- `packages/mcp-server/src/dataplane/engine/writer.ts`
