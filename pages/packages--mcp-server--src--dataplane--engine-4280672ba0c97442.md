<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/engine","sourcesHash":"c7f8626b376fde6a42107bee11a94c78c1e59ab1ff0616536ebdd91510fb0610","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/engine/engine.ts","packages/mcp-server/src/dataplane/engine/locks.ts","packages/mcp-server/src/dataplane/engine/memory-store.ts","packages/mcp-server/src/dataplane/engine/migration.ts","packages/mcp-server/src/dataplane/engine/paging.ts","packages/mcp-server/src/dataplane/engine/pg-store.ts","packages/mcp-server/src/dataplane/engine/registry.ts","packages/mcp-server/src/dataplane/engine/search.ts","packages/mcp-server/src/dataplane/engine/store.ts","packages/mcp-server/src/dataplane/engine/testing.ts","packages/mcp-server/src/dataplane/engine/tools.ts","packages/mcp-server/src/dataplane/engine/types.ts","packages/mcp-server/src/dataplane/engine/writer.ts"]} -->
# packages/mcp-server/src/dataplane/engine

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module runs catalogue-defined feature lifecycles over one record store, exposing them to MCP callers and server-side code while applying parsing, role and repository checks, guarded transitions, replay handling, history, events, observers, and sweeps.

### Interface

- `packages/mcp-server/src/dataplane/engine/engine.ts` exports `FeatureEngine`, `createServiceEngine`, `serviceLedger`, `withStringsCleaned`, `MAX_DATA_BYTES`, `MAX_KEY_CHARS`, `MAX_OBSERVE_DEPTH`, `MAX_RUNNING_SWEEPS`, `SWEEP_SLOT_MS`, and related outcome, options, timer, and count types. `FeatureEngine` provides `describe`, `enabledCount`, `get`, `list`, `create`, `act`, `query`, `runs`, `modules`, `serverContext`, `serverQuery`, `features`, `observe`, `start`, `stop`, `sweep`, `idle`, and `counts`.
- `packages/mcp-server/src/dataplane/engine/tools.ts` exports `dataplaneInstructions` and `registerDataplaneTools`; the latter registers `dataplane_describe`, `dataplane_get`, `dataplane_act`, and `dataplane_query` and forwards their arguments to the engine.
- `packages/mcp-server/src/dataplane/engine/types.ts` defines `FeatureModule`, `Creation`, `Action`, `Query`, `FeatureRecord`, `Actor`, `Role`, `Outcome`, `QueryOutcome`, `FeatureApi`, `ServerContext`, `FeatureDeps`, `LedgerFilter`, `FeatureFilter`, `QueryRefusal`, authoring helpers `creation`, `action`, `query`, and `feature`, and re-exports paging and writer helpers.
- `packages/mcp-server/src/dataplane/engine/store.ts` defines `FeatureStore`, `StoreFilter`, `Transition`, and `UnavailableFeatureStore`; implementations are `MemoryFeatureStore` in `packages/mcp-server/src/dataplane/engine/memory-store.ts` and `PostgresFeatureStore` in `packages/mcp-server/src/dataplane/engine/pg-store.ts`.
- Other exports include `createLocks` and lock types from `packages/mcp-server/src/dataplane/engine/locks.ts`, `walkRecords`, `walkLedger`, and `WALK_MAX` from `packages/mcp-server/src/dataplane/engine/paging.ts`, `createSearchIndex`, `searchLimit`, `searchTerms`, and search limits from `packages/mcp-server/src/dataplane/engine/search.ts`, `FEATURE_MODULES` from `packages/mcp-server/src/dataplane/engine/registry.ts`, migration SQL constants from `packages/mcp-server/src/dataplane/engine/migration.ts`, `testHarness` from `packages/mcp-server/src/dataplane/engine/testing.ts`, and `stampWriter`, `writerOf`, `trustedRunner`, `WRITER_FIELD`, and `Writer` from `packages/mcp-server/src/dataplane/engine/writer.ts`.

### Contracts

- `FeatureEngine` rejects duplicate module ids, modules absent from the catalogue, and modules with a `create` action name. Disabled-surface entries remain registered but `admit` rejects guest surfaces, unknown features, and disabled features.
- Outside calls are parsed with the module’s Zod schemas before repository-scope, role, guard, or state logic runs. `roleRefusal` implements `surface`, `owner`, `peer`, `operator`, and `server` roles; server actors bypass role and repository-scope refusals in the shown paths.
- Record keys are redacted before lookup and must satisfy the shown length check. Stored data is passed through `withStringsCleaned`, JSON-serialized, rejected when larger than `MAX_DATA_BYTES`, and parsed back before storage. Create validates the starting state against the catalogue spec.
- Creation first checks for an existing record and may replay it after scope and read checks and the module’s optional `conflict` callback. Otherwise it runs the optional guard, builds data, inserts version `1`, publishes, then runs the optional effect.
- Actions require the record to exist, satisfy role and scope checks, be in `action.from`, and pass the optional guard. A move increments `version`; `store.swap` is expected to store the record and transition only when the stored version is `record.version - 1`. If swapping fails, the engine rechecks repeat state before returning `dataplane.conflict`.
- Repeat detection is disabled for `repeat: "move"`; otherwise it compares the latest transition’s version, action, actor surface, and SHA-256 digest of parsed input. Create replay and action replay return `replayed: true` without publishing or running an effect in the shown paths.
- Publishing is skipped when `row.event` is null. Publish, effect, observer, and sweep failures increment `counts()` categories and write selected messages to stderr; effect failure does not replace the successful move outcome.
- `observe` drops work when stopped, when there are no observers, when derived depth exceeds `MAX_OBSERVE_DEPTH`, or when the queue reaches its capacity. `start` schedules sweepers by period; `runSweep` coalesces concurrent runs per module, `startWaiting` admits at most `MAX_RUNNING_SWEEPS`, and a slot is released after `SWEEP_SLOT_MS` or completion. `stop` cancels timers, clears queued observations, waits through `idle`, and closes locks.
- `createLocks` serializes holders per name within the process, reuses an open outer hold for already-held names, uses `AsyncLocalStorage` to track holds, and, with a pool, takes `pg_advisory_xact_lock` inside `pool.begin`. Its `close` ends the supplied pool.
- `UnavailableFeatureStore` rejects every store operation with the same “no index database” error.

### Connections

- The engine depends on the catalogue `FEATURES`, feature specs, `canonicalJson`, payload-value checks, `redact`, repository-scope helpers, service `Substrate` types, guest-surface checks, and its local locks, search, store, and types modules.
- `FeatureEngineOptions` injects modules, a `FeatureStore`, `FeatureDeps`, and optional locks, emit function, and sweep timers. Default emit sends through `deps.substrate.emit` with writer `"server"`; default locks are process-local; default timers use unref’d Node timers.
- `createServiceEngine` builds a separate Bun `SQL` lock pool when both `sql` and a Postgres URL are present and constructs `FeatureDeps` from the substrate, its config, `serviceLedger(substrate)`, and the current time.
- `PostgresFeatureStore` reads catalogue dataset names from feature specs and uses migration SQL from `packages/mcp-server/src/dataplane/engine/migration.ts`; that file defines `dataplane_records`, `dataplane_transitions`, their indexes, and optional hypertable conversion SQL.
- `testHarness` wires `FeatureEngine` to `MemoryFeatureStore`, a stubbed substrate, config defaults, an in-memory ledger view, and wrappers that wait for `engine.idle()` except inside observers or sweeps.

### Review notes

- Check that catalogue ids, spec surfaces, states, transitions, and module registrations remain aligned across `packages/mcp-server/src/dataplane/engine/engine.ts`, `packages/mcp-server/src/dataplane/engine/registry.ts`, and `packages/mcp-server/src/dataplane/engine/types.ts`.
- Check changes to admission order: guest, unknown-feature, disabled, schema parsing, scope, role, read-rule, guard, state, and lock behavior are sequenced differently across `get`, `list`, `create`, `act`, and `query`.
- Check replay paths for changes to key derivation, input digest, latest-transition checks, repository scope, read rules, and `conflict` handling.
- Check store changes against the `FeatureStore` contract, especially insert-if-absent, version-checked swap, transition writes, cursor ordering, visible-repository filtering, and key-prefix handling in both store implementations.
- Check lock changes for per-name ordering, nested-hold reuse, pool separation from the store pool, transaction lifetime, and `close` behavior.
- Check observer and sweep changes for depth calculation, queue capacity, dropped counts, per-module coalescing, slot release, backlog reporting, and `stop`/`idle` waiting behavior.
- Check search changes for term stemming, field weights, phrase scoring, explicit feature-id matching, surface filtering, actor-dependent scaling, and limit clamping.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/callability-run.ts`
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

## Files

- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/locks.ts`
- `packages/mcp-server/src/dataplane/engine/memory-store.ts`
- `packages/mcp-server/src/dataplane/engine/migration.ts`
- `packages/mcp-server/src/dataplane/engine/paging.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/engine/search.ts`
- `packages/mcp-server/src/dataplane/engine/store.ts`
- `packages/mcp-server/src/dataplane/engine/testing.ts`
- `packages/mcp-server/src/dataplane/engine/tools.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
- `packages/mcp-server/src/dataplane/engine/writer.ts`
