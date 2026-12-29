<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features","sourcesHash":"dff9f6cbc527346f03f66d2e31c2d6dde1ee2817afa9dace44c28575a056a8b1","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/dataplane/features/rotation.ts"]} -->
# packages/mcp-server/src/dataplane/features

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides bounded, resumable sweeps over feature records in `packages/mcp-server/src/dataplane/features/rotation.ts`.

## Interface

The only export shown is `rotation<​D = unknown>(feature, filter, limit)` in `packages/mcp-server/src/dataplane/features/rotation.ts`. It takes a `FeatureId`, a `filter` containing only `state` and `keyPrefix` from `FeatureFilter`, and a numeric `limit`. It returns an async function accepting a context picked to `features` and `deps` from `ServerContext`, which resolves to `FeatureRecord<​D>[]`. No callers are shown in the provided source.

## Contracts

Each `rotation(...)` call creates one `WeakMap<​FeatureDeps, FeatureRecord<​D>>` captured in the closure. The returned function reads the current position with `positions.get(deps)`, so continuation state is keyed by the identity of the `deps` object and held only in that map.

Every invocation calls `features.list<​D>(feature, read)` where `read` is `{ ...filter, order: "oldest", limit }`, adding `after` set to the stored record when one exists. It does not truncate, sort, or filter the returned page itself; the size, ordering, and filtering behaviour of the page are whatever `features.list` does with those arguments.

If the first page is empty and a stored `after` existed, it retries exactly once with the same `read` without `after`. It then examines the final page: if `page.length <​ limit` or the page has no last element, it deletes the position for `deps`; otherwise it stores `page.at(-1)` as the next position. A short or empty page therefore makes the next call for that `deps` start without `after`, and a page of exactly `limit` makes the next call continue from its last record.

There is no validation of `limit`, `feature`, or `filter`, and no error handling. If either `features.list` call rejects, the returned promise rejects and the delete/set at the end is not reached, so the previously stored position is left as it was.

## Connections

`packages/mcp-server/src/dataplane/features/rotation.ts` imports only types from `../engine/types.ts`: `FeatureDeps`, `FeatureFilter`, `FeatureId`, `FeatureRecord`, and `ServerContext`, via `import type`, so there is no runtime import shown. Its only runtime dependency shown is the `features.list` method on the supplied context.

## Review notes

Check any change to the end-of-sweep condition: switching `page.length <​ limit` to another comparison, or storing a position for a short page, changes whether the next call restarts or makes an extra empty fetch. Check the stored `after` value and confirm what `features.list` in `../engine/types.ts`'s implementations do with it, since that behaviour is not in the provided source.

Check keying changes carefully: replacing the `WeakMap` or keying by something other than the `deps` object changes which contexts share a position. There is no locking around the get/fetch/set sequence, so concurrent calls sharing one `deps` object can interleave their position updates. Also verify failure cases still leave the position unchanged, and that the empty-page case still performs at most one retry without `after`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`
- `packages/mcp-server/src/dataplane/features/planes/chain.ts`
- `packages/mcp-server/src/dataplane/features/planes/repair.ts`

## Files

- `packages/mcp-server/src/dataplane/features/rotation.ts`
