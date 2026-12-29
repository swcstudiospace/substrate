<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/sessions","sourcesHash":"5e3504e90668a9502c937e40023af619f632603d2ce14d88ff08fb6dc83907cd","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/dataplane/features/sessions/brief.ts","packages/mcp-server/src/dataplane/features/sessions/capsule.ts","packages/mcp-server/src/dataplane/features/sessions/checkpoint.ts","packages/mcp-server/src/dataplane/features/sessions/index.ts","packages/mcp-server/src/dataplane/features/sessions/memory.ts","packages/mcp-server/src/dataplane/features/sessions/presence.ts","packages/mcp-server/src/dataplane/features/sessions/replay.ts","packages/mcp-server/src/dataplane/features/sessions/shadow.ts","packages/mcp-server/src/dataplane/features/sessions/shared.ts","packages/mcp-server/src/dataplane/features/sessions/testkit.ts","packages/mcp-server/src/dataplane/features/sessions/window.ts"]} -->
# packages/mcp-server/src/dataplane/features/sessions

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the dataplane session features CF-SESSIONS-01 to CF-SESSIONS-17, covering shadow access, presence and contention, context-window eviction, pins and snapshots, brief receipts and deltas, checkpoints, memory reinstatement and plane deletions, replay, and capsule archive and import.

## Interface

`packages/mcp-server/src/dataplane/features/sessions/index.ts` exports `SESSIONS_MODULES`, concatenating `shadowModules`, `presenceModules`, `windowModules`, `briefModules`, `checkpointModules`, `memoryModules`, `replayModules`, and `capsuleModules`, and re-exports helpers from each feature file.

Re-exported functions are `briefReceiptMisses`, `noteBriefServed`, and `resumeBrief` from `packages/mcp-server/src/dataplane/features/sessions/brief.ts`; `applyImport` and `archiveCapsule` from `packages/mcp-server/src/dataplane/features/sessions/capsule.ts`; `coverageLines` from `packages/mcp-server/src/dataplane/features/sessions/checkpoint.ts`; `contentionLines`, `focusHolders`, `publishFocus`, and `retractFocus` from `packages/mcp-server/src/dataplane/features/sessions/presence.ts`; `observationLines` and `shadowGrantAllows` from `packages/mcp-server/src/dataplane/features/sessions/shadow.ts`; and `filterWindow` from `packages/mcp-server/src/dataplane/features/sessions/window.ts`. It also re-exports the `EvictingContextStore` and `SessionPorts` types from `packages/mcp-server/src/dataplane/features/sessions/shared.ts`.

Within the given source, feature `create`, `actions`, `queries`, `observe`, and `sweep` definitions call these helpers through `context.features.create`, `act`, and `get`; `resumeBrief` creates a `CF-SESSIONS-10` record, `archiveCapsule` creates and acts on `CF-SESSIONS-16`, and action effects and sweeps call `applyImport` and `applyReinstatement`. `packages/mcp-server/src/dataplane/features/sessions/testkit.ts` exports test actors, a clock, event builders, in-memory window and blob stores, and harness constructors over `SESSIONS_MODULES`.

## Contracts

Inputs are validated with `z.strictObject` schemas in each file, using shared schemas from `packages/mcp-server/src/dataplane/features/sessions/shared.ts` such as `Id`, `SessionId`, `RepoName`, `SurfaceName`, `IsoInput`, `Sha256`, and `Empty`. Record keys are built from surface, session, repo, trace, checkpoint, digest, or forget identifiers, using `keyPart` hashing for session and repo parts.

State transitions are restricted by `from` states and `role` in `action` and `creation` definitions. Guards reject self-approval for shadow grants, reinstatements, and capsule imports; restrict focus, pin, notice, replay, and delta operations to the owning or briefed surface unless the actor is an operator or server; and re-check expiry, repo grants via `scopedRepoRefusal`, newer records, and ledger state at action time.

Retention constants in the code are 30 days for brief receipts and snapshots, 90 days for capsules, 14 days for checkpoints, and 7 days for replays. Sweeps move expired, superseded, stale, purged, or discarded records, and purge actions clear stored sections, memory ids, actions, or items in their `data` transforms.

Several exported helpers return degraded or empty results on caught errors: `noteBriefServed` increments the module-level miss counter, `archiveCapsule` returns `{ stored: false }`, `publishFocus` and `focusHolders` return `degraded`, `filterWindow` returns `degraded`, and `coverageLines`, `contentionLines`, and `observationLines` return `[]` on caught errors.

## Connections

The feature files depend on `../../engine/types.ts` for `feature`, `creation`, `action`, `query`, `walkRecords`, `walkLedger`, `writerOf`, `FeatureModule`, and `ServerContext`. They use `context.deps` for `now`, `sql`, `ledger`, `substrate`, and `config`, and `context.features` and `context.lock` for record operations.

`packages/mcp-server/src/dataplane/features/sessions/shared.ts` defines `SessionPorts` with optional `contextWindowStore` and `sessionBlobs` ports, accessed through `portsOf`. `packages/mcp-server/src/dataplane/features/sessions/capsule.ts` uses the blob port and capsule parsing, tombstoning, and verification functions; `packages/mcp-server/src/dataplane/features/sessions/window.ts` uses the context-window store, `assemble`, and `checkpointCut`; other files use ledger events, the session registry snapshot, memory index SQL, `redact`, and repo scoping helpers.

## Review notes

Check key construction and `keyPart` inputs when identifiers change, because lookups use exact keys and prefixes. Check process-local state in `packages/mcp-server/src/dataplane/features/sessions/capsule.ts` (`heldIds`), `packages/mcp-server/src/dataplane/features/sessions/checkpoint.ts` (`walked`), `packages/mcp-server/src/dataplane/features/sessions/shadow.ts` (`pending`), and `packages/mcp-server/src/dataplane/features/sessions/memory.ts` (`tried`) when changing caching, retries, or sweeps.

Check guards that read the ledger, SQL index, registry, or blob store twice, such as replay `complete` calling `evaluate` in both guard and data, and delta creation re-reading base and current receipts in `data`. Check `sql === null` branches, degraded registry handling, and retention comparisons against `deps.now()` when changing time, storage, or sweep intervals.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/context-window/peek.ts`
- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/hooks/brief.ts`
- `packages/mcp-server/src/dataplane/hooks/sessions.ts`

## Files

- `packages/mcp-server/src/dataplane/features/sessions/brief.ts`
- `packages/mcp-server/src/dataplane/features/sessions/capsule.ts`
- `packages/mcp-server/src/dataplane/features/sessions/checkpoint.ts`
- `packages/mcp-server/src/dataplane/features/sessions/index.ts`
- `packages/mcp-server/src/dataplane/features/sessions/memory.ts`
- `packages/mcp-server/src/dataplane/features/sessions/presence.ts`
- `packages/mcp-server/src/dataplane/features/sessions/replay.ts`
- `packages/mcp-server/src/dataplane/features/sessions/shadow.ts`
- `packages/mcp-server/src/dataplane/features/sessions/shared.ts`
- `packages/mcp-server/src/dataplane/features/sessions/testkit.ts`
- `packages/mcp-server/src/dataplane/features/sessions/window.ts`
