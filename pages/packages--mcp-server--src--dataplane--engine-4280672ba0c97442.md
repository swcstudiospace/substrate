<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/engine","sourcesHash":"5d79c57db455a993f0bffea9bdf0cd253b838399a91e2d3ee95e84706fa41d6f","sourceSha":"6503ecdd88a991ddaba7df0c434dcaee0e32dcd9","sources":["packages/mcp-server/src/dataplane/engine/engine.ts","packages/mcp-server/src/dataplane/engine/locks.ts","packages/mcp-server/src/dataplane/engine/memory-store.ts","packages/mcp-server/src/dataplane/engine/migration.ts","packages/mcp-server/src/dataplane/engine/paging.ts","packages/mcp-server/src/dataplane/engine/pg-store.ts","packages/mcp-server/src/dataplane/engine/registry.ts","packages/mcp-server/src/dataplane/engine/search.ts","packages/mcp-server/src/dataplane/engine/store.ts","packages/mcp-server/src/dataplane/engine/testing.ts","packages/mcp-server/src/dataplane/engine/tools.ts","packages/mcp-server/src/dataplane/engine/types.ts","packages/mcp-server/src/dataplane/engine/writer.ts"]} -->
# packages/mcp-server/src/dataplane/engine

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is the runtime that executes catalogue-defined data plane features over a single record store, enforcing lifecycle, access, replay, event, observer, and sweep behaviour.

## Interface

- `packages/mcp-server/src/dataplane/engine/engine.ts` exports `FeatureEngine`, whose callers use `describe`, `get`, `list`, `create`, `act`, `query`, `runs`, `serverContext`, `serverQuery`, `features`, `observe`, `start`, `stop`, `sweep`, `idle`, `enabledCount`, and `counts`; it also exports `createServiceEngine`, `serviceLedger`, `withStringsCleaned`, `MAX_DATA_BYTES`, `MAX_KEY_CHARS`, `MAX_OBSERVE_DEPTH`, `MAX_RUNNING_SWEEPS`, and `SWEEP_SLOT_MS`.
- `packages/mcp-server/src/dataplane/engine/types.ts` defines `FeatureModule`, `Creation`, `Action`, `Query`, `FeatureApi`, `ServerContext`, `FeatureRecord`, `Actor`, `Role`, `Outcome`, `QueryOutcome`, `Refusal`, and the authoring helpers `creation`, `action`, `query`, and `feature`.
- `packages/mcp-server/src/dataplane/engine/store.ts` defines `FeatureStore`, `StoreFilter`, `Transition`, and `UnavailableFeatureStore`; implementations are `MemoryFeatureStore` in `packages/mcp-server/src/dataplane/engine/memory-store.ts` and `PostgresFeatureStore` in `packages/mcp-server/src/dataplane/engine/pg-store.ts`.
- `packages/mcp-server/src/dataplane/engine/locks.ts` exports `createLocks`, `Lock`, and `Locks`; `packages/mcp-server/src/dataplane/engine/search.ts` exports `createSearchIndex`, `searchTerms`, and `searchLimit`; `packages/mcp-server/src/dataplane/engine/paging.ts` exports `walkRecords`, `walkLedger`, and `WALK_MAX`.
- `packages/mcp-server/src/dataplane/engine/registry.ts` exports `FEATURE_MODULES`; `packages/mcp-server/src/dataplane/engine/tools.ts` exports `registerDataplaneTools`, which registers `dataplane_describe`, `dataplane_get`, `dataplane_act`, and `dataplane_query`; `packages/mcp-server/src/dataplane/engine/testing.ts` exports `testHarness`; `packages/mcp-server/src/dataplane/engine/writer.ts` exports `stampWriter`, `writerOf`, and `trustedRunner`.

## Contracts

- The constructor throws for a module absent from the catalogue, a duplicate module id, or an action named `create`. Guest surfaces receive `dataplane.forbidden`, unknown features `dataplane.unknown-feature`, and disabled surfaces `dataplane.disabled`.
- Inputs are parsed with Zod before guards run. Create and action calls enforce role rules for `surface`, `owner`, `peer`, `operator`, and `server`, repository scope where a repo is named or stored, module read rules for reads and create replay, and state membership for create and `from` states for actions.
- Stored data passes through `withStringsCleaned`, JSON round-tripping, and the `MAX_DATA_BYTES` size check. Record keys are redacted before storage and lookup and length-checked against `MAX_KEY_CHARS`.
- Creates use insert-if-absent; actions use version compare-and-swap with an appended `Transition`. A repeated create replays the readable stored record unless `conflict` returns a reason. An action replays only when the latest transition matches action, actor surface, input digest, and version, and only unless `repeat` is `"move"`.
- `publish` emits the action or creation event after storage; effect, observer, ledger-event, and sweep failures increment `counts()` categories and do not replace the stored outcome. `observe` drops work after `MAX_OBSERVE_DEPTH`, beyond queue capacity `1000`, or after stop, counting drops. Sweeps run at most `MAX_RUNNING_SWEEPS` concurrently, release a slot after `SWEEP_SLOT_MS`, and do not overlap per module through the `sweeping` map.
- `createLocks` serialises holders per name within the process; a nested lock for an already-held name runs immediately, and a nested new name reuses the outer transaction when one exists.

## Connections

- `packages/mcp-server/src/dataplane/engine/engine.ts` depends on the catalogue `FEATURES`, `repo-scope.ts` authorisation, `redact.ts`, canonical JSON from `event.ts`, the substrate emit and scoped-refusal surface, and the store, locks, and search modules in this directory.
- `packages/mcp-server/src/dataplane/engine/pg-store.ts` and `packages/mcp-server/src/dataplane/engine/migration.ts` use `dataplane_records` and `dataplane_transitions`; the Postgres store derives dataset names from catalogue `store` values.
- `packages/mcp-server/src/dataplane/engine/registry.ts` aggregates feature module arrays from the feature packages by surface. `packages/mcp-server/src/dataplane/engine/testing.ts` wires `FeatureEngine` to `MemoryFeatureStore`, a stub substrate, and an in-memory ledger.

## Review notes

- Check any change to replay, digest, version, or `lastTransition` handling against both stores, because replay detection depends on the latest stored transition matching the current record version.
- Check role, read-rule, and repository-scope changes across `get`, `list`, `query`, create replay, and the scoped `viewFor` paths; they implement related filtering separately.
- Check lock changes for pool separation, per-name ordering, nested-name handling, and the re-read of the record under an action lock in `move`.
- Check observer changes for `hop`/`depthOf` propagation, queue bounds, drain behaviour, and `stop` waiting on in-flight work; check sweep changes for slot release, per-module joining, and timer spreading in `start`.
- Check search changes for deterministic ordering, prefix and stemming rules, and the enabled-only index built lazily in `find`.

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
- `packages/mcp-server/src/dataplane/engine/search.ts`
- `packages/mcp-server/src/dataplane/engine/store.ts`
- `packages/mcp-server/src/dataplane/engine/testing.ts`
- `packages/mcp-server/src/dataplane/engine/tools.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
- `packages/mcp-server/src/dataplane/engine/writer.ts`
