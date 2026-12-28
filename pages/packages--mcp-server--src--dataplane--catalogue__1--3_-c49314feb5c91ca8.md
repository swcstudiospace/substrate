<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (1/3)","sourcesHash":"6bb43b0483627547c983122927944dcc544960dd2ead319fd46d364a2cd8d8e5","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/dataplane/catalogue/core.ts","packages/mcp-server/src/dataplane/catalogue/events.ts","packages/mcp-server/src/dataplane/catalogue/index.ts","packages/mcp-server/src/dataplane/catalogue/lakehouse.ts","packages/mcp-server/src/dataplane/catalogue/ledger.ts","packages/mcp-server/src/dataplane/catalogue/memory.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This is a specifications-only catalogue of data-plane features, exposing branded entity types, state unions, and feature metadata with no runtime implementation in the files shown.

### Interface

- `packages/mcp-server/src/dataplane/catalogue/core.ts` exports `CORE_FEATURES`, `CoreTypes`, and branded identifiers (`RunId`, `ActorId`, `IsoTime`, `Sha256`), plus entity interfaces such as `PhaseControl`, `RunLease`, `RemoteQuestion`, `RollbackHold`, `AnchorBackfill`, `RoadmapReservation`, `RecordDrift`, `Seed`, `FanoutBreaker`, `FabricDelivery`, `PinBump`, `MergeTrain`, `LiveWindow`, `BudgetReservation`, `BoardAction`, and `Handoff`, each paired with command or state unions where applicable.
- `packages/mcp-server/src/dataplane/catalogue/events.ts` exports `EVENTS_FEATURES`, `EventsTypes`, and interfaces for schemas, violations, watermarks, gaps, replay, dead letters, stream policy, causality, upcasting, lag, views, and triggers.
- `packages/mcp-server/src/dataplane/catalogue/lakehouse.ts` exports `LAKEHOUSE_FEATURES`, `LakehouseTypes`, `AnalyticsEngine`, and interfaces for column contracts, receipt archives, expiry, orphans, erasure, sync, freshness, parity, scrub findings, dashboard drift, and storage usage.
- `packages/mcp-server/src/dataplane/catalogue/ledger.ts` exports `LEDGER_FEATURES`, `LedgerTypes`, and receipt, proof, subroot, anchoring, supplement, checkpoint, backlog, SNARK, registry, bundle, blinded-leaf, spool, and chunk-seal types.
- `packages/mcp-server/src/dataplane/catalogue/memory.ts` exports `MEMORY_FEATURES`, `MemoryTypes`, `BankLevel`, `MemorySystem`, and bank, promotion, recall, forget, consolidation, trust, conflict, identity, capacity, edge, replay, rebuild, snapshot, exposure, and warning types.
- `packages/mcp-server/src/dataplane/catalogue/index.ts` exports `FEATURES_BY_SURFACE` and `FEATURES`; it imports the six feature arrays above and is the only caller shown in these sources.

### Contracts

All entity properties and arrays shown are `readonly`. State is modelled as discriminated unions keyed by `status`; `core.ts` additionally uses string brands, so plain `string` values are not assignable to its identifier, time, or digest types without a cast. Each feature array is declared `as const satisfies readonly FeatureSpec<​...Types>`, tying its entries to the corresponding exported type map at compile time. Feature objects record `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status: "catalogued"` as data. No functions, validation, persistence, or transition enforcement appear in these files, so the recorded transitions, authorisation, degradation, and acceptance strings are catalogue claims, not executed behaviour.

### Connections

Each surface file imports only the `FeatureSpec` type from `packages/mcp-server/src/dataplane/catalogue/spec.ts`, whose contents were not shown. `packages/mcp-server/src/dataplane/catalogue/ledger.ts` also imports `Memo`, `MemoV2`, and `MerkleProofHex` from `@​substrate/ledger`. `packages/mcp-server/src/dataplane/catalogue/index.ts` imports feature arrays for twelve surfaces, including six whose files were not shown. Cross-feature links exist only as `dependsOn` identifier strings, for example `CF-CORE-15` depends on `CF-CORE-01`, and `CF-CORE-16` on `CF-CORE-02`.

### Review notes

Check that new types are added to the matching `*Types` map, that `types` and `states` strings match the actual exported names and union members, and that `dependsOn` identifiers resolve. Verify `id` uniqueness and that `surface` matches the file's surface key in `FEATURES_BY_SURFACE`. Preserve `readonly` modifiers and core brands, and do not treat any `catalogued` entry, store name, or event name as evidence of a working implementation.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
- `packages/mcp-server/src/dataplane/features/core/anchor.ts`
- `packages/mcp-server/src/dataplane/features/core/breaker.ts`
- `packages/mcp-server/src/dataplane/features/core/budget.ts`
- `packages/mcp-server/src/dataplane/features/core/control.ts`
- `packages/mcp-server/src/dataplane/features/core/delivery.ts`
- `packages/mcp-server/src/dataplane/features/core/hitl.ts`
- `packages/mcp-server/src/dataplane/features/core/lease.ts`
- `packages/mcp-server/src/dataplane/features/core/outbox.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/rollback.ts`
- `packages/mcp-server/src/dataplane/features/core/shared.ts`
- `packages/mcp-server/src/dataplane/features/core/windows.ts`
- `packages/mcp-server/src/dataplane/features/events/causality.ts`
- `packages/mcp-server/src/dataplane/features/events/dead-letter.ts`
- `packages/mcp-server/src/dataplane/features/events/gap.ts`
- `packages/mcp-server/src/dataplane/features/events/health.ts`

## Files

- `packages/mcp-server/src/dataplane/catalogue/core.ts`
- `packages/mcp-server/src/dataplane/catalogue/events.ts`
- `packages/mcp-server/src/dataplane/catalogue/index.ts`
- `packages/mcp-server/src/dataplane/catalogue/lakehouse.ts`
- `packages/mcp-server/src/dataplane/catalogue/ledger.ts`
- `packages/mcp-server/src/dataplane/catalogue/memory.ts`
