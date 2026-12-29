<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/sessions","sourcesHash":"8d78db02f42db4431ba1cf3027fcc1043b0d4108993c62161b6a16bcbb654885","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/sessions/brief.ts","packages/mcp-server/src/dataplane/features/sessions/capsule.ts","packages/mcp-server/src/dataplane/features/sessions/checkpoint.ts","packages/mcp-server/src/dataplane/features/sessions/index.ts","packages/mcp-server/src/dataplane/features/sessions/memory.ts","packages/mcp-server/src/dataplane/features/sessions/presence.ts","packages/mcp-server/src/dataplane/features/sessions/replay.ts","packages/mcp-server/src/dataplane/features/sessions/shadow.ts","packages/mcp-server/src/dataplane/features/sessions/shared.ts","packages/mcp-server/src/dataplane/features/sessions/testkit.ts","packages/mcp-server/src/dataplane/features/sessions/window.ts"]} -->
# packages/mcp-server/src/dataplane/features/sessions

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the session dataplane features CF-SESSIONS-01 through CF-SESSIONS-17 as stateful feature records with role-, surface-, and repository-scoped guards.

## Interface

- `packages/mcp-server/src/dataplane/features/sessions/index.ts` exports `SESSIONS_MODULES`, aggregating `shadowModules`, `presenceModules`, `windowModules`, `briefModules`, `checkpointModules`, `memoryModules`, `replayModules`, and `capsuleModules`, and re-exports the helpers below plus `EvictingContextStore` and `SessionPorts` from `packages/mcp-server/src/dataplane/features/sessions/shared.ts`.
- `packages/mcp-server/src/dataplane/features/sessions/brief.ts`: `noteBriefServed`, `briefReceiptMisses`, `resumeBrief`, and `RECEIPT_RETENTION_MS`; `resumeBrief` creates a `CF-SESSIONS-10` record and returns `{mode:"full"}` when creation fails or the surface mismatches.
- `packages/mcp-server/src/dataplane/features/sessions/capsule.ts`: `archiveCapsule`, `applyImport`, `CAPSULE_RETENTION_MS`, and `MAX_PENDING_IMPORTS`.
- `packages/mcp-server/src/dataplane/features/sessions/checkpoint.ts`: `coverageLines`, `CHECKPOINT_RETENTION_MS`, and `UNCOVERED_AFTER_EDITS`.
- `packages/mcp-server/src/dataplane/features/sessions/presence.ts`: `publishFocus`, `retractFocus`, `focusHolders`, and `contentionLines`.
- `packages/mcp-server/src/dataplane/features/sessions/shadow.ts`: `shadowGrantAllows`, `observationLines`, and `followKey`; `packages/mcp-server/src/dataplane/features/sessions/window.ts`: `filterWindow`, `EVICTION_RETRY_LIMIT_MS`, `MAX_ACTIVE_PINS`, and `SNAPSHOT_RETENTION_MS`; `packages/mcp-server/src/dataplane/features/sessions/replay.ts`: `REPLAY_RETENTION_MS`; `packages/mcp-server/src/dataplane/features/sessions/memory.ts`: `memoryRow`, `applyReinstatement`, and `PLANE_ATTEMPT_LIMIT`.
- `packages/mcp-server/src/dataplane/features/sessions/testkit.ts` exports test actors, `clock`, `event`, `windowStore`, `blobStore`, `registry`, `harness`, and `server` over `SESSIONS_MODULES`.

## Contracts

- Inputs are `z.strictObject` schemas built from `Id`, `SessionId`, `SurfaceName`, `RepoName`, `IsoInput`, `Sha256`, and `Empty` in `packages/mcp-server/src/dataplane/features/sessions/shared.ts`; keys use `keyPart` hashing where shown.
- State moves are gated by `from` states, `role`, and guards: self-approval is refused for shadow grants, reinstatements, and capsule imports; focus, pins, notices, deltas, and replays check `isSurfaceItself` or `actsFor`; several guards re-check `scopedRepoRefusal` before serving.
- Expiry is enforced in guards as well as sweeps: receipts purge after `RECEIPT_RETENTION_MS` with sections and memory ids cleared, capsules purge after `CAPSULE_RETENTION_MS` only when a newer stored capsule exists, checkpoints become due only with a newer checkpoint, and snapshots discard items on discard/expire.
- Failure handling differs by helper: `noteBriefServed` counts a miss and returns `undefined` on synchronous throw; `shadowGrantAllows`, `coverageLines`, `contentionLines`, and `observationLines` return `false` or `[]` on exception; `publishFocus`, `retractFocus`, `focusHolders`, and `filterWindow` return a `degraded` flag; `memoryRow` and replay `chain` throw when their store cannot answer, and `successors` returns an empty map when `sql` is null while `present` throws in that case.
- Capsule bytes are stored then read back and compared by `sha256` digest in `storeBytes`; import completion requires `imported + skipped_duplicate + skipped_tombstone + refused_count` to equal the recorded count.

## Connections

- All features depend on `action`, `creation`, `feature`, `query`, `walkRecords`, `walkLedger`, and `ServerContext` from the dataplane engine types, and on `context.features`, `context.lock`, `context.deps.now`, `context.deps.sql`, and `context.deps.substrate`.
- `packages/mcp-server/src/dataplane/features/sessions/shared.ts` adapts `deps.substrate` through `portsOf` to optional `contextWindowStore()` and `sessionBlobs()` ports.
- Sibling imports include capsule import/tombstone helpers, memory forget/rollback helpers, session registry conflict detection, context-window assembly, redaction, and event ordering/replay helpers named in each file's imports.

## Review notes

- Check key-prefix scoping and surface/repo checks together whenever a `walkRecords` filter, `read` function, or guard changes, especially where reads use `"surface"` versus `readBySurface`.
- Check guard/data pairs that read the same ledger, registry, or SQL state twice, the module-level `heldIds`, `tried`, `walked`, and `pending` caches, and any change to retention constants, sweep intervals, or backoff in `attemptsDue`.
- Check null-`sql` and missing-port paths per feature, since they throw, return empty, or leave records pending depending on the file.

<!-- openwiki:generated -->

## Used by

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
