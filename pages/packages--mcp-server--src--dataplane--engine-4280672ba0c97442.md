<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/engine","sourcesHash":"d8ffeafebf7efbcaa984f174bd27dc08ec3cce46ab9eb98545f2c3cc74f842cc","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/engine/engine.ts","packages/mcp-server/src/dataplane/engine/locks.ts","packages/mcp-server/src/dataplane/engine/memory-store.ts","packages/mcp-server/src/dataplane/engine/migration.ts","packages/mcp-server/src/dataplane/engine/paging.ts","packages/mcp-server/src/dataplane/engine/pg-store.ts","packages/mcp-server/src/dataplane/engine/registry.ts","packages/mcp-server/src/dataplane/engine/store.ts","packages/mcp-server/src/dataplane/engine/testing.ts","packages/mcp-server/src/dataplane/engine/tools.ts","packages/mcp-server/src/dataplane/engine/types.ts","packages/mcp-server/src/dataplane/engine/writer.ts"]} -->
# packages/mcp-server/src/dataplane/engine

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module runs catalogue-defined features as versioned records over one store, with role, repository-scope, replay, event, observer and sweep handling in `packages/mcp-server/src/dataplane/engine/engine.ts`.

## Interface

`FeatureEngine` in `packages/mcp-server/src/dataplane/engine/engine.ts` exports `describe`, `get`, `list`, `create`, `act`, `query`, `runs`, `serverContext`, `serverQuery`, `features`, `observe`, `start`, `stop`, `sweep`, `idle` and `counts`, plus `MAX_DATA_BYTES`, `MAX_KEY_CHARS`, `MAX_OBSERVE_DEPTH`, `MAX_RUNNING_SWEEPS`, `SWEEP_SLOT_MS`, `withStringsCleaned`, `serviceLedger` and `createServiceEngine`. `registerDataplaneTools` in `packages/mcp-server/src/dataplane/engine/tools.ts` maps MCP tools `dataplane_describe`, `dataplane_get`, `dataplane_act` and `dataplane_query` onto `describe`, `get`/`list`, `create`/`act` and `query`. `testHarness` in `packages/mcp-server/src/dataplane/engine/testing.ts` wraps `FeatureEngine` over `MemoryFeatureStore`. Types and authoring helpers `creation`, `action`, `query` and `feature` are in `packages/mcp-server/src/dataplane/engine/types.ts`; `FEATURE_MODULES` in `packages/mcp-server/src/dataplane/engine/registry.ts` concatenates per-surface module lists. Stores implement `FeatureStore` from `packages/mcp-server/src/dataplane/engine/store.ts`: `PostgresFeatureStore`, `MemoryFeatureStore` and `UnavailableFeatureStore`. `createLocks` is in `packages/mcp-server/src/dataplane/engine/locks.ts`, `walkRecords`/`walkLedger`/`WALK_MAX` in `packages/mcp-server/src/dataplane/engine/paging.ts`, DDL constants in `packages/mcp-server/src/dataplane/engine/migration.ts`, and `stampWriter`/`writerOf`/`trustedRunner`/`WRITER_FIELD` in `packages/mcp-server/src/dataplane/engine/writer.ts`.

## Contracts

The constructor throws for a module missing from the catalogue, a duplicate id, or an action named `create`. `admit` refuses guest surfaces, unknown features and disabled surfaces. Inputs are parsed with each module's Zod schema before guards run; failures return `dataplane.invalid-input` with at most eight issues. `roleRefusal` enforces `surface`, `owner`, `peer`, `operator` and `server` roles, with server actors bypassing role checks. Keys and record data are passed through `redact`; data whose JSON exceeds `MAX_DATA_BYTES` (262,144) is refused. Creates insert version 1 only if absent; an existing readable record replays, subject to the module's `conflict` hook. Actions require the record state to be in `from`, then `store.swap` succeeds only when the stored version is `record.version - 1`; a lost race returns `dataplane.conflict` unless the new state replays the same action, actor surface and input digest. Replay is skipped for actions with `repeat: "move"` and for version 1. Store exceptions become `dataplane.unavailable`; effect, event, observer and sweep exceptions increment `counts()` and do not change the returned outcome. `observe` drops events beyond depth `MAX_OBSERVE_DEPTH` (4) or queue capacity 1,000, counting drops. `stop` cancels timers, drops queued observations, waits for in-flight work and closes locks. `UnavailableFeatureStore` rejects every call.

## Connections

The engine reads specs from `FEATURES`, redaction from `redact`, repository decisions from `authorizeRepo`/`grantedRepos` and `deps.substrate.scopedRepoRefusal`, and time from `deps.now`. It emits through `deps.substrate.emit` by default and reads ledger events through `deps.ledger`; `serviceLedger` adapts `substrate.queryEvents`. `createServiceEngine` builds a separate `SQL` lock pool when a Postgres URL and `sql` are present, passed to `createLocks` in `packages/mcp-server/src/dataplane/engine/locks.ts`, which uses `pg_advisory_xact_lock` inside `pool.begin` or an in-process queue when the pool is null. `PostgresFeatureStore` in `packages/mcp-server/src/dataplane/engine/pg-store.ts` writes `dataplane_records` and `dataplane_transitions` in one transaction per insert or swap.

## Review notes

Check that any new store keeps insert-if-absent and compare-and-swap atomic with their `Transition` row, and that `lastTransition` returns the highest version. Check lock names cover every writer of data a guard reads, that nested lock acquisition order cannot cycle, and that the lock pool remains distinct from the store pool. Verify redaction is applied to keys, data, errors and query results, and that `visibleRepos` filtering matches between `MemoryFeatureStore` list and the Postgres `list` query. Test replay after a concurrent swap, `repeat: "move"` actions whose `to` is also in `from`, observer depth propagation via `hop`, queue-full drops, sweep slot release after `SWEEP_SLOT_MS` while the run continues, and `stop` waiting for an overdue sweep.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/collectors/capture.ts`
- `packages/mcp-server/src/dataplane/features/collectors/hosts.ts`
- `packages/mcp-server/src/dataplane/features/collectors/index.ts`
- `packages/mcp-server/src/dataplane/features/collectors/memory.ts`
- `packages/mcp-server/src/dataplane/features/collectors/sessions.ts`
- `packages/mcp-server/src/dataplane/features/collectors/shared.ts`
- `packages/mcp-server/src/dataplane/features/collectors/testkit.ts`
- `packages/mcp-server/src/dataplane/features/collectors/transcripts.ts`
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
