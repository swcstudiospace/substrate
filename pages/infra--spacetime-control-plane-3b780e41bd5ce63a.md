<!-- openwiki:v1 {"module":"infra/spacetime-control-plane","sourcesHash":"05606f2e0555bae72c1021228809624a4a2ca1a9c73a2efa43aae968fb98e390","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["infra/spacetime-control-plane/scripts/publish-upgrade.sh","infra/spacetime-control-plane/src/bootstrap.ts","infra/spacetime-control-plane/src/index.ts","infra/spacetime-control-plane/src/live.ts","infra/spacetime-control-plane/src/seam-export.ts","infra/spacetime-control-plane/vitest.config.ts"]} -->
# infra/spacetime-control-plane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a SpacetimeDB control plane for sessions, dispatches, steering, connector bindings and asynchronous seam delivery, with an upgrade-publish script that stages changes through a scratch database.

## Interface

- `infra/spacetime-control-plane/src/index.ts` default-exports the schema and exports `Ctx`, `init`, `bootstrapOwner`, `grantOperator`, `revokeOperator`, `setBridgeUrl`, `setBridgeToken`, session/dispatch/steering/connector reducers, live-layer reducers, seam-export reducers, views `operatorDispatches`, `operatorSteeringCommands`, `myLiveDirectives`, `operatorSessionLiveness`, `operatorSessionTail`, `operatorSessionTailState`, `liveSteeringCommands`, `liveBoardSessions`, `operatorSeamExports`, and procedure `drainSeamRequests`.
- `infra/spacetime-control-plane/src/bootstrap.ts` exports `claimBootstrapOwner(ctx, named)`, called only by `bootstrapOwner` in `infra/spacetime-control-plane/src/index.ts`.
- `infra/spacetime-control-plane/src/live.ts` exports tables `cpLiveWriter`, `liveDirective`, `sessionSubscriber`, `sessionLiveness`, `sessionTail`, `sessionTailState`, constant `TAIL_BUFFER`, and functions `isLiveWriter`, `requireLiveWriter`, `publishDirective`, `advanceDirective`, `bindSubscriber`, `ownDirectives`, `publishLiveness`, `appendTail`, `closeTail`, wrapped by reducers/views in `infra/spacetime-control-plane/src/index.ts`.
- `infra/spacetime-control-plane/src/seam-export.ts` exports `EXPORT_KIND`, `EXPORT_MAX_ATTEMPTS`, `EXPORT_LEASE_MICROS`, `claimExport`, `completeExport`, `failExport`, `replayExport`, wrapped by reducers in `infra/spacetime-control-plane/src/index.ts` and excluded from `drainSeamRequests`.
- `infra/spacetime-control-plane/scripts/publish-upgrade.sh` takes `<​live-db> <​scratch-db> [--server <​server>] [-- <​publish args>]` and invokes `spacetime login`, `describe`, `sql`, `publish`, and `call bootstrap_owner`.

## Contracts

- `infra/spacetime-control-plane/src/index.ts` requires an operator row for reducers/procedures via `requireOperator`, and owner status via `requireOwner`; `revokeOperator` refuses the owner, and `grantOperator` updates label if present else inserts a non-owner.
- `claimBootstrapOwner` in `infra/spacetime-control-plane/src/bootstrap.ts` throws if any operator exists or if normalized `BOOTSTRAP_OWNER` does not equal the sender hex, otherwise inserts the sender as owner.
- Dispatch reducers enforce transitions `queued→claimed→running`, `running→hitl_wait/completed/failed`, `hitl_wait→running/failed`, and `queued|claimed|running|hitl_wait→cancelled`; they require known rows, open sessions, matching surface, and non-empty question, outcome or reason where applicable.
- `issueSteering` requires an open target session and inserts a queued command plus `plane.publish` and `steering.export` seam rows; `decideSteering` accepts only `applied|expired|rejected` from `queued`.
- `enqueueSeamRequest` accepts only kinds in `SEAM_KINDS`; `drainSeamRequests` caps claims at `min(limit, 100)`, applies backoff `2^attempts` seconds capped at the 5-minute lease, marks superseded or exhausted rows `failed`, skips `EXPORT_KIND`, and ignores stale failure reports whose attempt no longer matches.
- `infra/spacetime-control-plane/src/seam-export.ts` fences claims by `attemptsSeen`, allows reclaim only after `EXPORT_LEASE_MICROS`, caps attempts at 5, makes `completeExport` on `done` a no-op, ignores non-current `failExport` reports, and allows `replayExport` only from `failed`.
- `infra/spacetime-control-plane/src/live.ts` makes directive advance forward-only by rank, subscriber binding and tail append idempotent by key, liveness non-regressing by `observed_at_ms` with `closed` removing subscriber bindings, and tail storage truncated to `TAIL_BUFFER` per session with dropped count tracked.
- `infra/spacetime-control-plane/scripts/publish-upgrade.sh` refuses `--delete-data*`, `--clear-database*`, `-c*` and related short flags anywhere in publish args, requires distinct live/scratch databases and `python3`, requires canonicalised `describe` outputs to match, requires `cp_seam_request` columns to equal the pre-`ref` list on both databases, requires at least one scratch seam row, verifies scratch rows are unchanged after scratch publish, checks `ref` is readable, and requires the publishing identity to be the sole counted owner on scratch before live publish and on live afterwards. If live columns already equal pre-`ref` plus `ref`, it publishes nothing and only runs owner seeding/verification.

## Connections

- `infra/spacetime-control-plane/src/index.ts` imports `table`, `t`, `schema`, `SenderError`, `Headers` and types from `spacetimedb/server`, plus `claimBootstrapOwner` from `infra/spacetime-control-plane/src/bootstrap.ts`, live helpers from `infra/spacetime-control-plane/src/live.ts`, and export helpers from `infra/spacetime-control-plane/src/seam-export.ts`.
- `infra/spacetime-control-plane/src/live.ts` and `infra/spacetime-control-plane/src/seam-export.ts` import `table`, `t`, `SenderError` or `SenderError` from `spacetimedb/server` and type-only `Ctx` from `infra/spacetime-control-plane/src/index.ts`; `infra/spacetime-control-plane/src/live.ts` also imports type `Identity` from `spacetimedb`.
- `drainSeamRequests` reads `bridge_url` and `bridge_token` from `cp_config`, then uses `ctx.http.fetch` to POST JSON to that URL.
- `infra/spacetime-control-plane/scripts/publish-upgrade.sh` depends on the `spacetime` CLI and `python3` for canonicalising `describe --json`.
- `infra/spacetime-control-plane/vitest.config.ts` uses `spacetimedbModuleTestPlugin` from `spacetimedb/server/test-utils/vitest` and includes only `test/**/*.vitest.ts`.

## Review notes

- Check any schema change against `infra/spacetime-control-plane/scripts/publish-upgrade.sh`: `cp_seam_request.ref` position, the exact pre-`ref` column string, canonical `describe` comparison, and the recovery branch.
- Check new reducers/procedures/views for an explicit operator, owner or live-writer gate in `infra/spacetime-control-plane/src/index.ts` or `infra/spacetime-control-plane/src/live.ts`; views return empty arrays for non-matching senders rather than throwing.
- Check seam changes keep `EXPORT_KIND` out of `drainSeamRequests`, keep `ref` semantics for `steering:` and `hitl:` in `supersededBy`, and preserve attempt/lease fencing in both `infra/spacetime-control-plane/src/index.ts` and `infra/spacetime-control-plane/src/seam-export.ts`.
- Check live-layer changes preserve forward-only directive states, monotonic liveness, subscriber cleanup on `closed`, and `TAIL_BUFFER` accounting in `infra/spacetime-control-plane/src/live.ts`.

<!-- openwiki:generated -->

## Files

- `infra/spacetime-control-plane/scripts/publish-upgrade.sh`
- `infra/spacetime-control-plane/src/bootstrap.ts`
- `infra/spacetime-control-plane/src/index.ts`
- `infra/spacetime-control-plane/src/live.ts`
- `infra/spacetime-control-plane/src/seam-export.ts`
- `infra/spacetime-control-plane/vitest.config.ts`
