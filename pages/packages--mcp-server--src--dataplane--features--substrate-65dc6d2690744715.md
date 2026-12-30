<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/substrate","sourcesHash":"116d729795b360ac1f2bf004cb383e02cf5514e964555b49e153216de490c87e","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/features/substrate/authority.ts","packages/mcp-server/src/dataplane/features/substrate/backfill.ts","packages/mcp-server/src/dataplane/features/substrate/calls.ts","packages/mcp-server/src/dataplane/features/substrate/completeness.ts","packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts","packages/mcp-server/src/dataplane/features/substrate/flags.ts","packages/mcp-server/src/dataplane/features/substrate/index.ts","packages/mcp-server/src/dataplane/features/substrate/release.ts","packages/mcp-server/src/dataplane/features/substrate/shared.ts","packages/mcp-server/src/dataplane/features/substrate/testkit.ts","packages/mcp-server/src/dataplane/features/substrate/tools.ts"]} -->
# packages/mcp-server/src/dataplane/features/substrate

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the substrate feature modules `CF-SUBSTRATE-01` to `CF-SUBSTRATE-12` for the data plane, covering dataset authority, flags, tool quarantine and contracts, call claims, deadlines, derived writes, migrations, releases, backfills, and response completeness.

## Interface

`packages/mcp-server/src/dataplane/features/substrate/index.ts` exports `SUBSTRATE_MODULES`, an array of twelve modules assembled from `AUTHORITY_MODULE`, `PROMOTION_MODULE`, `flagFingerprintModule()`, `QUARANTINE_MODULE`, `CONTRACT_MODULE`, `CLAIM_MODULE`, `deadlineModule()`, `derivedQueueModule()`, `MIGRATION_MODULE`, `releaseModule()`, `backfillModule()`, and `COMPLETENESS_MODULE`. The same file re-exports `runBackfill` from `packages/mcp-server/src/dataplane/features/substrate/backfill.ts`, `openBudget` and `runIdempotent` from `packages/mcp-server/src/dataplane/features/substrate/calls.ts`, `composeWithCompleteness` from `packages/mcp-server/src/dataplane/features/substrate/completeness.ts`, `drainDerivedWrites` and `enqueueDerivedWrite` from `packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts`, `effectiveEnforcement` from `packages/mcp-server/src/dataplane/features/substrate/flags.ts`, and `negotiateContract` and `quarantineFor` from `packages/mcp-server/src/dataplane/features/substrate/tools.ts`.

Other exported entry points visible in the supplied files include `observeWriters` and `Observation` in `packages/mcp-server/src/dataplane/features/substrate/authority.ts`; `SegmentData`, `LatencyProbe`, and `BackfillRun` in `packages/mcp-server/src/dataplane/features/substrate/backfill.ts`; `claimModule`, `ProcessId`, `ClaimOptions`, `ToolCall`, `CallOutcome`, `RequestBudget`, `ReadStep`, and `WriteStep` in `packages/mcp-server/src/dataplane/features/substrate/calls.ts`; `MissingReason`, `PlaneRead`, and `Composed` in `packages/mcp-server/src/dataplane/features/substrate/completeness.ts`; `DerivedSender`, `DerivedQueueOptions`, and `DerivedWrite` in `packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts`; `comparisonSession`, `fingerprint`, and `FingerprintOptions` in `packages/mcp-server/src/dataplane/features/substrate/flags.ts`; `readBootIdentity`, `BootIdentity`, and `ReleaseOptions` in `packages/mcp-server/src/dataplane/features/substrate/release.ts`; `ident`, `sha256Hex`, `noInput`, `sha256`, `canonical`, `listByPrefix`, `LedgerProbe`, and `ledgerAnswers` in `packages/mcp-server/src/dataplane/features/substrate/shared.ts`; `contractHash`, `incompatibilities`, `ContractShape`, `ContractAnswer`, and `QuarantineRefusal` in `packages/mcp-server/src/dataplane/features/substrate/tools.ts`; and test helpers `OPERATOR`, `OPERATOR_TWO`, `SURFACE`, `clock`, `fakeSql`, `ledgerEvent`, `recordingSubstrate`, and `named` in `packages/mcp-server/src/dataplane/features/substrate/testkit.ts`. Within the supplied source, sweeps and helper functions call these through `features.create`, `features.act`, `features.list`, `features.get`, and ledger walks.

## Contracts

`packages/mcp-server/src/dataplane/features/substrate/authority.ts` moves manifests `DECLARED` to `VERIFIED` only when `observeWriters` reports evidence and no writer other than the declared writer is observed; `VIOLATED` requires a second writer, and `redeclare` from `VIOLATED` requires no remaining other writers. Its `report` query returns `verified: false` when no SQL handle is configured or the catalogue read throws.

`packages/mcp-server/src/dataplane/features/substrate/backfill.ts` keys segments as `job|cursor`, rejects creation when `cursor >= end` or an unfinished segment exists, requires matching `fence` for `pause`, `resume`, `advance`, and `finish`, and requires an unexpired lease for `advance` and `finish`. `advance` rejects the final batch and creates the next segment; `finish` requires `upto === end`.

`packages/mcp-server/src/dataplane/features/substrate/calls.ts` rejects claiming or settling with mismatched argument hashes or tokens, expires `IN_FLIGHT` claims only after expiry and only when the holder is absent or `gone(holder)` is true, and returns `refused`, `in_flight`, `replayed`, or `executed` outcomes from `runIdempotent`. `RequestBudget` returns `not_started` or `not_performed` when no time remains and maps timed-out writes to `unknown` with `replayable: true`.

`packages/mcp-server/src/dataplane/features/substrate/completeness.ts` requires exactly one outcome per consulted plane; `complete` requires all `ok`, `partial` requires at least one non-`ok`, and missing reasons are limited to `down`, `skipped`, and `timeout`. `packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts` caps the queue bound at `499`, defaults it to `400`, requires matching `worker` and `attempt` for `deliver`, `requeue`, and `exhaust`, and drops queued items when the per-target queued count exceeds the bound. `packages/mcp-server/src/dataplane/features/substrate/flags.ts` stores SHA-256 fingerprints rather than raw flag values, treats unreadable or over-limit comparison windows as non-passing in `refusal`, and returns `enforce` from `effectiveEnforcement` only when a promotion record is in `ENFORCING`. `packages/mcp-server/src/dataplane/features/substrate/release.ts` requires registered releases for attestation, records mismatch on dirty trees or differing lockfile hashes, requires added and old schema objects to be present for migration `expand`, and requires all running hosts to meet `minReaderRelease` for `contract`. `packages/mcp-server/src/dataplane/features/substrate/tools.ts` blocks quarantine creation for tools matching the heartbeat/release pattern, requires expired quarantines to enter `PROBATION`, requires the configured number of successful probe calls for `release`, and rejects contract removal when a caller used the shape in the last seven days.

## Connections

The modules depend on `../../engine/types.ts` for `feature`, `creation`, `action`, `query`, `walkLedger`, `walkRecords`, and `writerOf`; on `../../catalogue/substrate.ts` for dataset, lease, claim, deadline, completeness, derived-write, flag, release, quarantine, and contract types; and on `zod` for input schemas. `packages/mcp-server/src/dataplane/features/substrate/calls.ts`, `packages/mcp-server/src/dataplane/features/substrate/completeness.ts`, and `packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts` use `within` from `../../../fabric/gather.ts`. `packages/mcp-server/src/dataplane/features/substrate/flags.ts` uses `flagByName` and `registeredNames` from `../../../flag-registry.ts` and `budgetedRotation` and `deadline` from `../rotation.ts`. Runtime dependencies visible in the code include `deps.sql`, `deps.now`, `deps.ledger`, `deps.substrate.emit`, `deps.config`, `FeatureApi` list/get/create/act operations, Node `crypto`, `os`, `fs`, and `path`, and `Bun.spawnSync` in `readBootIdentity`.

## Review notes

Check key formats when changing inputs, because records are addressed by composite keys such as `dataset|manifestVersion`, `job|cursor`, `tool|surface|quarantineId`, `flag|windowStart`, and `target|sourceRef|contentHash`. Check every state transition pair together with its guard and `data` update, especially where guards and data recompute the same observation, as in authority `verify`, `violate`, and `redeclare`. Check error branches that return refusal strings, `null` evidence, cached quarantine entries, fallback deadlines, or best-effort recording, since several paths continue after store failures. Check numeric limits and caps in schemas and constants, including result size, page sizes, queue bounds, attempt counts, evidence limits, and sweep intervals. Check any change to hashing, canonicalisation, fingerprinting, receipt-name matching, version comparison, or schema-object validation against all call sites in the supplied files.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/hooks/substrate.ts`
- `packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts`

## Files

- `packages/mcp-server/src/dataplane/features/substrate/authority.ts`
- `packages/mcp-server/src/dataplane/features/substrate/backfill.ts`
- `packages/mcp-server/src/dataplane/features/substrate/calls.ts`
- `packages/mcp-server/src/dataplane/features/substrate/completeness.ts`
- `packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts`
- `packages/mcp-server/src/dataplane/features/substrate/flags.ts`
- `packages/mcp-server/src/dataplane/features/substrate/index.ts`
- `packages/mcp-server/src/dataplane/features/substrate/release.ts`
- `packages/mcp-server/src/dataplane/features/substrate/shared.ts`
- `packages/mcp-server/src/dataplane/features/substrate/testkit.ts`
- `packages/mcp-server/src/dataplane/features/substrate/tools.ts`
