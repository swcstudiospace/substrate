<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features","sourcesHash":"55fcd9500a3be4fe024ee5f0acb265c012110723e7dad7e80d3aeaaa1a46a750","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/features/rotation.ts"]} -->
# packages/mcp-server/src/dataplane/features

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides time-bounded, paginated rotation over feature records in `packages/mcp-server/src/dataplane/features/rotation.ts`, so repeated runs progress through a backlog rather than restarting each time.

## Interface

- `deadline(deps, ms)` — exported. Takes `Pick<​FeatureDeps, "now">` and a duration in milliseconds; returns a `() => boolean` predicate. No call sites are shown in the given source.
- `budgetedRotation<​D = unknown>(feature, filter, limit)` — exported. Takes a `FeatureId`, `Pick<​FeatureFilter, "state" | "keyPrefix">`, and a numeric `limit`. Returns an async function `(context, expired, handle) => Promise<​void>` where `context` is `Pick<​ServerContext, "features" | "deps">`, `expired` is `() => boolean`, and `handle` is `(record: FeatureRecord<​D>) => Promise<​unknown>`. No call sites are shown in the given source.
- `pageAfter(features, feature, filter, limit, after)` — internal, not exported. Returns `Promise<​FeatureRecord<​D>[]>` from a single `features.list` call, with a possible second call (see Contracts).

## Contracts

- `deadline` captures `end = deps.now().getTime() + ms` once at creation; the returned predicate re-reads `deps.now()` on each call and returns `deps.now().getTime() >= end`.
- `pageAfter` builds `read = { ...filter, order: "oldest", limit }`. If `after` is `undefined`, it calls `features.list(feature, read)`; otherwise it calls `features.list(feature, { ...read, after })`. If that page is empty and `after` was defined, it calls `features.list(feature, read)` again and returns that result; otherwise it returns the first page.
- `budgetedRotation`'s returned function fetches one page via `pageAfter` using the position stored for the current `deps` object, then iterates that page in order.
- `expired()` is not checked before the first record of a page; it is checked before every subsequent record, and iteration breaks when it returns true after at least one record has been handled.
- A throwing `handle` does not stop iteration: the error is kept only if no earlier error was kept (`failure ??= cause`), remaining records are still handled subject to `expired()`, and the first captured error is thrown after the loop and after the position update.
- A record whose `handle` throws still counts as `handled` for position purposes.
- Position is stored in a `WeakMap<​FeatureDeps, FeatureRecord<​D>>` created per `budgetedRotation` call, keyed by the `deps` object identity. After the loop: if no record was handled, or the last handled record is the page's last element and `page.length <​ limit`, the entry for `deps` is deleted; otherwise the entry is set to the last handled record.
- Consequences of that update rule: an exhausted short page or an empty page resets the next call to no `after`; a full page or a mid-page break leaves the next call positioned after the last handled record. Position is in-memory only and held weakly by `deps`.

## Connections

- Imports only types from `../engine/types.ts`: `FeatureDeps`, `FeatureFilter`, `FeatureId`, `FeatureRecord`, `ServerContext`. No runtime imports are shown.
- At runtime it depends on two injected surfaces: `features.list(feature, query)` returning a promise of records, and `deps.now()` returning an object with `getTime()`. All state is otherwise local closure state (the `WeakMap`, `end`, `handled`, `failure`).

## Review notes

- Check any change to the `page.length <​ limit` comparison and to `handled === page.at(-1)`: together they decide reset versus resume, and a change alters wrap-around behaviour on exact-limit final pages.
- Check the placement of the `expired()` test; moving it before the first iteration would allow zero-record runs and change the `positions.delete` path.
- Check the position update relative to the `throw failure`: reordering it changes whether a failing sweep advances or retries from the same position.
- Check the `WeakMap` key: keying by anything other than the `deps` object identity changes which runs share a position.
- Check `pageAfter`'s empty-page retry: removing it makes a position past the end return an empty page once before resetting on the following call.
- Check `deadline`'s `>=` boundary and its capture-at-creation semantics if `now` or `ms` handling changes.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/corpus/regression-root.ts`
- `packages/mcp-server/src/dataplane/features/ledger/audit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/receipts.ts`
- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`
- `packages/mcp-server/src/dataplane/features/planes/chain.ts`
- `packages/mcp-server/src/dataplane/features/planes/repair.ts`
- `packages/mcp-server/src/dataplane/features/substrate/flags.ts`

## Files

- `packages/mcp-server/src/dataplane/features/rotation.ts`
