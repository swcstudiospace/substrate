<!-- openwiki:v1 {"module":"infra/spacetime-control-plane","sourcesHash":"21829bac99efe648955c0dfb6102119f4396ccd39814324b4942f357d46cfcb6","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["infra/spacetime-control-plane/scripts/publish-upgrade.sh","infra/spacetime-control-plane/src/bootstrap.ts","infra/spacetime-control-plane/src/index.ts","infra/spacetime-control-plane/src/live.ts","infra/spacetime-control-plane/src/seam-export.ts","infra/spacetime-control-plane/vitest.config.ts"]} -->
# infra/spacetime-control-plane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is the SpacetimeDB control plane for sessions, dispatches, steering, connector bindings, live delivery state, and asynchronous seam requests in `infra/spacetime-control-plane`.

## Interface

- `infra/spacetime-control-plane/src/index.ts` exports reducers `init`, `bootstrapOwner`, `grantOperator`, `revokeOperator`, `setBridgeUrl`, `setBridgeToken`, `grantLiveWriter`, `revokeLiveWriter`, `ping`, `publishLiveDirective`, `advanceLiveDirective`, `bindSessionSubscriber`, `publishSessionLiveness`, `appendSessionTail`, `closeSessionTail`, `claimSeamExport`, `completeSeamExport`, `failSeamExport`, `replaySeamExport`, `registerSession`, `closeSession`, `openDispatch`, `claimDispatch`, `startDispatch`, `askHitl`, `answerHitl`, `completeDispatch`, `failDispatch`, `cancelDispatch`, `issueSteering`, `decideSteering`, `bindConnector`, `unbindConnector`, and `enqueueSeamRequest`; procedure `drainSeamRequests`; and public views `operatorDispatches`, `operatorSteeringCommands`, `myLiveDirectives`, `operatorSessionLiveness`, `operatorSessionTail`, `operatorSessionTailState`, `liveSteeringCommands`, `liveBoardSessions`, and `operatorSeamExports`.
- `infra/spacetime-control-plane/src/bootstrap.ts` exports `claimBootstrapOwner(ctx, named)`, called only by `bootstrapOwner` in `infra/spacetime-control-plane/src/index.ts`.
- `infra/spacetime-control-plane/src/live.ts` exports tables and reducer/view bodies used by `infra/spacetime-control-plane/src/index.ts`: `publishDirective`, `advanceDirective`, `bindSubscriber`, `publishLiveness`, `appendTail`, `closeTail`, `ownDirectives`, `isLiveWriter`, and `requireLiveWriter`.
- `infra/spacetime-control-plane/src/seam-export.ts` exports `EXPORT_KIND`, `EXPORT_MAX_ATTEMPTS`, `EXPORT_LEASE_MICROS`, `claimExport`, `completeExport`, `failExport`, and `replayExport`, wrapped by reducers in `infra/spacetime-control-plane/src/index.ts`.
- `infra/spacetime-control-plane/scripts/publish-upgrade.sh` takes `<​live-db> <​scratch-db> [--server <​server>] [-- <​publish args>]`.

## Contracts

- Most reducers call `requireOperator` or `requireLiveWriter`; owner reducers call `requireOwner` and throw `SenderError` otherwise. Non-operator/non-live-writer views return empty arrays instead of throwing.
- `claimBootstrapOwner` succeeds only when `cp_operator` is empty and the normalized `BOOTSTRAP_OWNER` value equals `ctx.sender.toHexString()`; it then inserts the sender as owner.
- Dispatch transitions are restricted to `queued -> claimed -> running`, `running -> hitl_wait`, `hitl_wait -> running`, `running -> completed`, `running|hitl_wait -> failed`, and `queued|claimed|running|hitl_wait -> cancelled`; other transitions throw. References must match `[link removed]` and hashes must match `sha256:<​64 hex>`.
- `enqueueSeamRequest` accepts only `plane.publish`, `ledger.append`, `anchor.submit`, `thread.project`, and `hitl.question`. `drainSeamRequests` claims at most 100 rows, skips `steering.export`, marks superseded or exhausted rows `failed`, retries failures with capped exponential backoff, and ignores stale-claim failures.
- Export claims in `infra/spacetime-control-plane/src/seam-export.ts` require matching `attemptsSeen`, a `pending` row, or an expired `dispatched` lease; after five attempts rows remain `failed` until `replayExport` resets them.
- Live functions in `infra/spacetime-control-plane/src/live.ts` enforce forward-only directive advancement, non-regressing liveness except final `closed`, subscriber identity as 64 hex characters, tail deduplication by entry key, and a 100-entry tail buffer.
- `infra/spacetime-control-plane/scripts/publish-upgrade.sh` refuses delete/clear publish arguments, requires identical canonicalized `spacetime describe --json` output for live and scratch, requires the exact pre-`ref` `cp_seam_request` columns, publishes scratch first, compares seam rows before and after, and verifies the publishing identity as owner in scratch before publishing live. If live already ends with `ref`, it publishes nothing and only runs owner seeding/verification.

## Connections

- `infra/spacetime-control-plane/src/index.ts` imports `claimBootstrapOwner` from `infra/spacetime-control-plane/src/bootstrap.ts`, live tables/functions from `infra/spacetime-control-plane/src/live.ts`, and export logic from `infra/spacetime-control-plane/src/seam-export.ts`.
- Reducers enqueue `cp_seam_request` rows; `drainSeamRequests` reads owner-set `bridge_url` and `bridge_token` config and POSTs claimed requests with `ctx.http.fetch`.
- `infra/spacetime-control-plane/scripts/publish-upgrade.sh` depends on the `spacetime` CLI, `python3`, Bash, `awk`, `grep`, and `sort`.
- `infra/spacetime-control-plane/vitest.config.ts` uses `spacetimedbModuleTestPlugin` and includes only `test/**/*.vitest.ts`.

## Review notes

- Check that any new reducer or procedure in `infra/spacetime-control-plane/src/index.ts` applies the intended operator, owner, or live-writer check, and that new public views return no rows for unauthorized senders.
- Check schema changes against `infra/spacetime-control-plane/scripts/publish-upgrade.sh`, especially `cp_seam_request.ref` position, canonical describe comparison, and the pre-`ref` column gate.
- Check changes to seam kinds, `EXPORT_KIND`, attempt limits, leases, or backoff in both the drain path and `infra/spacetime-control-plane/src/seam-export.ts`; export rows must stay out of `drainSeamRequests`.
- Check identity normalization in `infra/spacetime-control-plane/src/bootstrap.ts`, `infra/spacetime-control-plane/src/live.ts`, and the script's 64-hex identity extraction for consistent case and `0x` handling.
- Check that new exports from `infra/spacetime-control-plane/src/index.ts` are intentional SpacetimeDB exports; helper functions there remain unexported unless meant as reducers, views, procedures, or types.

<!-- openwiki:generated -->

## Files

- `infra/spacetime-control-plane/scripts/publish-upgrade.sh`
- `infra/spacetime-control-plane/src/bootstrap.ts`
- `infra/spacetime-control-plane/src/index.ts`
- `infra/spacetime-control-plane/src/live.ts`
- `infra/spacetime-control-plane/src/seam-export.ts`
- `infra/spacetime-control-plane/vitest.config.ts`
