<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/memory","sourcesHash":"511b95cb04d323916bfa06ae760e07fa7c0832fce4911adbbb545378b7bd4715","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/memory/common.ts","packages/mcp-server/src/dataplane/features/memory/index.ts"]} -->
# packages/mcp-server/src/dataplane/features/memory

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides shared record collection, secret-based text rewriting, and entry filtering for memory features, and aggregates all memory feature modules for registration.

## Interface

In `packages/mcp-server/src/dataplane/features/memory/common.ts`:

- `allRecords(context, feature, filter = {})` — exported async function returning `Promise<​FeatureRecord<​D>[]>`; collects every record yielded by `walkRecords` into an array, in iteration order. Within the shown source it is called only by `secretRewrites`.
- `secretRewrites(context)` — exported async function returning `Promise<​(text: string) => string>`; loads all `CF-MEMORY-12` records via `allRecords`, collects their `data.pattern` values into a `Set`, and returns a function that folds those patterns over a string with `redactPattern`. Called only by `treeView` in the shown source.
- `treeView(context)` — exported async function returning `Promise<​(entry: MemoryEntry) => MemoryEntry | null>`; awaits `secretRewrites`, reads `config` from `context.deps`, and returns a synchronous per-entry filter/transform. No caller is shown in the given source.
- `restricted(config, scope, repo)` — non-exported helper used by the closure returned from `treeView`.

In `packages/mcp-server/src/dataplane/features/memory/index.ts`:

- `MEMORY_MODULES` — exported `readonly FeatureModule[]` defined as `[...EARLY_MODULES, ...LATE_MODULES]`. No caller is shown in the given source.

## Contracts

- `allRecords` applies no paging, filtering, or deduplication of its own beyond passing `filter` (keys `state`, `owner`, `keyPrefix`) through to `walkRecords`; it accumulates the full result in memory.
- No error handling appears in the shown code, so a rejection from `walkRecords` or `allRecords` propagates to the caller of `allRecords`, `secretRewrites`, or `treeView`.
- `secretRewrites` snapshots patterns once, when it is awaited; the returned function reuses that fixed `Set` for every call.
- `treeView` fetches its rewrite rules once; the returned closure captures that snapshot and `config` for all subsequent entries.
- The returned closure returns `null` when any of the following holds: `isPrivateScope(entry.scope)` is true; `restricted(config, entry.scope, entry.repo ?? null)` is true; `redact(entry.text)` differs from `entry.text`; or `entry.subject` is defined and `redact(entry.subject)` differs from it.
- `restricted` returns true if `canonicalMemoryScope(scope)` is non-null and present in `config.memoryScope.registry`, regardless of `repoScope.enforced`. Otherwise it returns true only when `config.repoScope.enforced` is true and at least one of: `repo` is non-null, the canonical scope starts with `repo:`, or the canonical scope starts with `graph:`.
- If a secret rewrite changes the text, the closure returns a new object `{ ...entry, text }`; the `subject` is checked against `redact` but is never passed through the secret rewrite rules. If the text is unchanged, the original `entry` object is returned by reference.
- `MEMORY_MODULES` preserves early-then-late ordering, with early modules always preceding late modules.

## Connections

- `packages/mcp-server/src/dataplane/features/memory/common.ts` depends on: `SubstrateConfig` type from `../../../config.ts`; `canonicalMemoryScope` from `../../../memory-scope.ts`; `redact` and `redactPattern` from `../../../redact.ts`; `MemoryEntry` type from `../../../types.ts`; `walkRecords`, `FeatureFilter`, `FeatureId`, `FeatureRecord`, and `ServerContext` from `../../engine/types.ts`; and `isPrivateScope` from `./early/shared.ts`. At runtime it also relies on `context.deps.config`, `context.features`, and `context.deps` as constrained by `Pick<​ServerContext, "features" | "deps">`.
- `packages/mcp-server/src/dataplane/features/memory/index.ts` depends on `FeatureModule` from `../../engine/types.ts`, `EARLY_MODULES` from `./early/index.ts`, and `LATE_MODULES` from `./late/index.ts`.

## Review notes

- Check changes to `restricted` against all four input dimensions — canonical scope (including `null`), registry membership, `repoScope.enforced`, and `entry.repo` — since the registry branch and the enforced branch have different gating.
- Check any change to the `null`-return conditions in `treeView`: private, restricted, and redact-changed entries are all collapsed to the same `null` result, so callers cannot distinguish the reason from the shown return type.
- Check changes to the two-stage text handling: `redact` mismatch discards the entry, while a `CF-MEMORY-12` pattern mismatch rewrites and keeps it. Confirm the `subject` remains redact-checked only, or update that asymmetry deliberately.
- Check identity-sensitive callers if the unchanged-entry path stops returning the original object reference, and check memory use if `allRecords` is pointed at larger features, since it materialises the entire walk.
- Check whether stale pattern snapshots are acceptable: updates to `CF-MEMORY-12` records after `secretRewrites` or `treeView` has been awaited do not affect already-returned functions.
- Check ordering assumptions downstream when editing `MEMORY_MODULES`, since early modules unconditionally precede late modules.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/consolidation.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/filter.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/forget.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/hierarchy.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/lineage.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/promotion.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/ranking.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/recall.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/secret-rewrite.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/capacity.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/conflicts.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/corroboration.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/exposure.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/identity.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/mirror.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/outcomes.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/rebuild.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/replay.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/trust.ts`

## Files

- `packages/mcp-server/src/dataplane/features/memory/common.ts`
- `packages/mcp-server/src/dataplane/features/memory/index.ts`
