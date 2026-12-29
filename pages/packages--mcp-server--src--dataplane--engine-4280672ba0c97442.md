<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/engine","sourcesHash":"2fe9f1fb5e3e55076e9598db9d820c5c9201e710fb231572c6c002d2d1d70a56","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/engine/engine.ts","packages/mcp-server/src/dataplane/engine/locks.ts","packages/mcp-server/src/dataplane/engine/memory-store.ts","packages/mcp-server/src/dataplane/engine/migration.ts","packages/mcp-server/src/dataplane/engine/paging.ts","packages/mcp-server/src/dataplane/engine/pg-store.ts","packages/mcp-server/src/dataplane/engine/registry.ts","packages/mcp-server/src/dataplane/engine/store.ts","packages/mcp-server/src/dataplane/engine/testing.ts","packages/mcp-server/src/dataplane/engine/tools.ts","packages/mcp-server/src/dataplane/engine/types.ts","packages/mcp-server/src/dataplane/engine/writer.ts"]} -->
# packages/mcp-server/src/dataplane/engine

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module runs catalogue-defined feature lifecycles — versioned records moved by named actions and queries, plus observers and periodic sweeps — over a single store with role, repository-scope, redaction and replay checks.

## Interface

`packages/mcp-server/src/dataplane/engine/engine.ts` exports `FeatureEngine`, `createServiceEngine`, `serviceLedger`, `withStringsCleaned`, and the limits `MAX_DATA_BYTES` (262144), `MAX_OBSERVE_DEPTH` (4), `MAX_RUNNING_SWEEPS` (3) and `SWEEP_SLOT_MS` (60000). `FeatureEngine` provides `describe`, `get`, `list`, `create`, `act` and `query` for outside callers; `features()` and `serverContext()`/`serverQuery()` for server-side module code; and `observe`, `start`, `stop`, `sweep`, `idle` and `counts` for lifecycle and failure tallies. `packages/mcp-server/src/dataplane/engine/tools.ts` registers the MCP tools `dataplane_describe`, `dataplane_get`, `dataplane_act` and `dataplane_query` over those methods. `packages/mcp-server/src/dataplane/engine/types.ts` defines the module contract — `FeatureModule`, `Creation`, `Action`, `Query`, `FeatureRecord`, `Outcome`/`Refusal` with `OutcomeCode`, `FeatureApi`, `ServerContext`, `FeatureDeps` — and the `creation`/`action`/`query`/`feature` authoring helpers. `packages/mcp-server/src/dataplane/engine/store.ts` defines `FeatureStore`, `Transition` and `StoreFilter`; implementations are `PostgresFeatureStore` in `packages/mcp-server/src/dataplane/engine/pg-store.ts`, `MemoryFeatureStore` in `packages/mcp-server/src/dataplane/engine/memory-store.ts` and `UnavailableFeatureStore` (every method rejects) in `packages/mcp-server/src/dataplane/engine/store.ts`. Also exported: `createLocks`/`Locks` from `packages/mcp-server/src/dataplane/engine/locks.ts`, `walkRecords`/`walkLedger`/`WALK_MAX` from `packages/mcp-server/src/dataplane/engine/paging.ts`, `stampWriter`/`writerOf`/`trustedRunner`/`WRITER_FIELD` from `packages/mcp-server/src/dataplane/engine/writer.ts`, the DDL constants in `packages/mcp-server/src/dataplane/engine/migration.ts`, `FEATURE_MODULES` aggregating all feature groups in `packages/mcp-server/src/dataplane/engine/registry.ts`, and `testHarness` in `packages/mcp-server/src/dataplane/engine/testing.ts`.

## Contracts

The constructor throws for a module missing from the catalogue, a duplicate id, or an action named `create`; surfaces not enabled in config are refused as `dataplane.disabled`, and guest surfaces are refused outright in `admit`. Inputs are parsed with each module's Zod schema before any guard or store call, with failures returned as `dataplane.invalid-input` (at most 8 issues). Roles are enforced by `roleRefusal`: `owner` admits only the creating surface or an operator, `peer` excludes the creator, `operator` and `server` exclude outside callers, and server actors bypass role checks. Record data is string-redacted via `withStringsCleaned` and rejected above `MAX_DATA_BYTES`; keys are stored redacted and length-checked. Creation inserts only if the key is absent and otherwise replays the stored record, subject to readability and the module's `conflict` check; a creation state outside the catalogue states is refused. Actions check `from` states (`dataplane.wrong-state`), then swap compare-and-swap on `version - 1`; a lost race returns `dataplane.conflict`. Unless an action sets `repeat: "move"`, a call whose action, actor and input digest match the record's latest transition at its target state replays without moving. Read rules default to `owner`; custom rules page the store up to 10 pages to fill a list. Effects, emits and observer handlers that throw are counted in `counts()` and logged, not returned as refusals; store or ledger throws become `dataplane.unavailable`. `observe` drops events past depth 4 or beyond the 1000-entry queue, counting drops; sweeps run one per module at a time, at most 3 concurrently, releasing a slot after 60s while the run itself continues. In `locks.ts`, one holder per name runs in turn, a name already held by the enclosing `AsyncLocalStorage` hold runs immediately, and nested other names reuse the outer transaction.

## Connections

The engine depends on the catalogue `FEATURES` for specs, on `authorizeRepo`/`grantedRepos` and `deps.substrate.scopedRepoRefusal` for repository scope, on `redact` for keys, data and error text, and on `deps.substrate.emit`/`queryEvents` (via `serviceLedger`) for its events and ledger reads. `createServiceEngine` builds a separate Bun `SQL` pool (max 4) for advisory locks, distinct from the store's pool. `packages/mcp-server/src/dataplane/engine/pg-store.ts` writes records and transition rows in one read-committed transaction and converts `dataplane_transitions` to a hypertable opportunistically, retrying 60s after failure. Queries for scoped callers get a narrowed `features` view and a ledger wrapper that pages past events of ungranted repositories.

## Review notes

Check that any new store keeps insert and swap atomic with their transition row, and that replay still compares action, actor surface and digest against `lastTransition`. Verify scope narrowing is applied on every path — `get`, `list`, query views and ledger paging — not only on writes, and that redaction still covers keys, data, error strings and emitted summaries. When touching locks, confirm holders never take a connection from the store's pool and that nested acquisition order cannot wait on another chain holding the same names in reverse. When touching observers or sweeps, preserve the queue capacity, depth cutoff, drop counting and the distinction between releasing a sweep slot and the sweep finishing, since `idle()` and `stop()` wait for the latter.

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
