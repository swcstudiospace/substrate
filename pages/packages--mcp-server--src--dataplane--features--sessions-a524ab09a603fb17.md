<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/sessions","sourcesHash":"eccf9c0efc4e45b3a7b6c6f04da11873a68bce4b552129df96f0282e5a3bb4ad","sourceSha":"8ad1bb637afeaebf5cd03b11477238c8b0dc414e","sources":["packages/mcp-server/src/dataplane/features/sessions/brief.ts","packages/mcp-server/src/dataplane/features/sessions/capsule.ts","packages/mcp-server/src/dataplane/features/sessions/checkpoint.ts","packages/mcp-server/src/dataplane/features/sessions/index.ts","packages/mcp-server/src/dataplane/features/sessions/memory.ts","packages/mcp-server/src/dataplane/features/sessions/presence.ts","packages/mcp-server/src/dataplane/features/sessions/replay.ts","packages/mcp-server/src/dataplane/features/sessions/shadow.ts","packages/mcp-server/src/dataplane/features/sessions/shared.ts","packages/mcp-server/src/dataplane/features/sessions/testkit.ts","packages/mcp-server/src/dataplane/features/sessions/window.ts"]} -->
# packages/mcp-server/src/dataplane/features/sessions

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the dataplane session features CF-SESSIONS-01 to CF-SESSIONS-17, covering shadow access, presence and contention, context windows, briefings, checkpoints, memory rollback handling, replay, and memory capsules.

## Interface

- `packages/mcp-server/src/dataplane/features/sessions/index.ts` assembles `SESSIONS_MODULES` from the per-area module arrays and re-exports `briefReceiptMisses`, `noteBriefServed`, and `resumeBrief` from `packages/mcp-server/src/dataplane/features/sessions/brief.ts`; `applyImport` and `archiveCapsule` from `packages/mcp-server/src/dataplane/features/sessions/capsule.ts`; `coverageLines` from `packages/mcp-server/src/dataplane/features/sessions/checkpoint.ts`; `contentionLines`, `focusHolders`, `publishFocus`, and `retractFocus` from `packages/mcp-server/src/dataplane/features/sessions/presence.ts`; `observationLines` and `shadowGrantAllows` from `packages/mcp-server/src/dataplane/features/sessions/shadow.ts`; and `filterWindow` from `packages/mcp-server/src/dataplane/features/sessions/window.ts`, plus the types `EvictingContextStore` and `SessionPorts` from `packages/mcp-server/src/dataplane/features/sessions/shared.ts`.
- Additional exports shown are `memoryRow` in `packages/mcp-server/src/dataplane/features/sessions/memory.ts`, `followAccess`, `followJudge`, `followKey`, and `noteObserved` in `packages/mcp-server/src/dataplane/features/sessions/shadow.ts`, the input schemas, key helpers, `DAY_MS`, `SESSION_WALK_MAX`, `findEvent`, `writtenFor`, and `writtenForOrByOperator` in `packages/mcp-server/src/dataplane/features/sessions/shared.ts`, and retention and limit constants including `RECEIPT_RETENTION_MS`, `CAPSULE_RETENTION_MS`, `CHECKPOINT_RETENTION_MS`, `UNCOVERED_AFTER_EDITS`, `REPLAY_RETENTION_MS`, `MAX_ACTIVE_PINS`, `MAX_PENDING_IMPORTS`, and `PLANE_ATTEMPT_LIMIT`.
- Within the module, feature effects, guards, sweeps, and observers call helpers such as `applyImport`, `applyReinstatement`, `attemptEviction`, `settlePins`, `settleCoverage`, and `settle`; `packages/mcp-server/src/dataplane/features/sessions/testkit.ts` builds engines from `SESSIONS_MODULES` and exports test actors, a clock, event construction, in-memory stores, and substrate stubs.

## Contracts

- Each feature is declared with `feature`, `creation`, `action`, and optional `query`, `observe`, and `sweep` entries. Creations and actions validate strict Zod inputs, use stated roles (`surface`, `server`, or `operator`), transition only from listed states, and return guard strings that refuse the transition.
- Record keys are built from surface, session, repo, digest, trace, or checkpoint parts, with `keyPart` hashing joined parts into a 32-character prefix component and `Id` rejecting `|` in identifiers.
- Guards re-read current state before moving records: receipt supersession and delta staleness compare `servedAt`, trace id, and etag; checkpoint pruning requires an overdue record and a newer checkpoint; capsule purge requires retention expiry and a newer stored capsule; replay completion re-evaluates the ledger chain; pin supersession requires a newer active pin in the same slot; and several guards re-check repo grants through `scopedRepoRefusal`.
- Retention and caps are numeric and enforced in code: receipts purge after 30 days with sections and memory ids cleared, capsule archives purge after 90 days, checkpoints become due after 14 days, replays expire after 7 days, snapshots discard after 30 days, imports allow at most four pending non-operator imports, pins allow at most 32 active slots, and plane deletions escalate after eight due attempts on a doubling backoff.
- Failure behaviour differs by helper. `noteBriefServed`, `publishFocus`, `retractFocus`, `focusHolders`, `shadowGrantAllows`, `filterWindow`, `coverageLines`, `contentionLines`, `observationLines`, and `archiveCapsule` catch failures and return counts, `degraded`, empty, false, or `{ stored: false }` results. Other paths throw when configuration is missing, including SQL access in `memoryRow`, blob access in `capsule.ts`, and store reads through `readStore` in `window.ts`.

## Connections

- All features depend on `../../engine/types.ts` for `FeatureModule`, `FeatureRecord`, `ServerContext`, `creation`, `action`, `feature`, `query`, `walkRecords`, and `walkLedger`.
- `shared.ts` casts `deps.substrate` through `portsOf` to access optional `contextWindowStore()` and `sessionBlobs()` ports; features also use `deps.sql`, `deps.ledger`, `deps.now`, `deps.config`, and `context.lock`.
- Domain dependencies include `capsule.ts` and `blob-store.ts` for capsule import, tombstoning, and bytes; `memory-forget.ts`, `session-rollback.ts`, and `session-events.ts` for forget and rollback records; `context-window` assembly and storage for pins, evictions, and snapshots; `session-registry.ts`, `session-replay.ts`, `session-shadow.ts`, `presence.ts`, `event.ts`, and `redact.ts` for registry conflicts, replay folding, shadow paging, focus limits, repo scoping, and text redaction.

## Review notes

- Check every new guard for actor semantics: `actsFor` admits server, operator, or the named surface, while `isSurfaceItself` admits only server or the surface itself, and several read functions use their own operator or surface comparisons.
- Check key construction and prefix walks together, especially hashed `keyPart` components, `|` separators, sorted session ids in contention keys, and episode suffix parsing.
- Check guard-to-data coupling through the `pending` and `walked` `WeakMap`s in `shadow.ts` and `checkpoint.ts`, and process-local state in `brief.ts` (`misses`), `capsule.ts` (`heldIds`), and `memory.ts` (`tried`) when state, retries, or restarts change.
- Check time comparisons using `deps.now()`, `Date.parse`, `createdAt`, `updatedAt`, and stored ISO strings, plus digest and etag comparisons in receipts, capsules, pins, snapshots, and replay.
- Check redaction and truncation at input boundaries, including focus files, intent, and items in `presence.ts`, pin text in `window.ts`, replay summaries in `replay.ts`, and shadow page events in `shadow.ts`.
- Check sweeps and observers for repeated work: they re-walk records, retry pending evictions, imports, reinstatements, and deletions, and act on ledger notes for checkpoints, rollbacks, forgets, session ends, and shadow observations.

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
