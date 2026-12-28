<!-- openwiki:v1 {"module":"infra/spacetime-control-plane","sourcesHash":"9370432f68af9032e142e4bf02a1e2d686766d7d21874848b1756dc3ed4a2ddb","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["infra/spacetime-control-plane/scripts/publish-upgrade.sh","infra/spacetime-control-plane/src/bootstrap.ts","infra/spacetime-control-plane/src/index.ts","infra/spacetime-control-plane/vitest.config.ts"]} -->
# infra/spacetime-control-plane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This is a SpacetimeDB control-plane module plus a staged publish script for upgrading a live database through a scratch database.

## Interface

- `infra/spacetime-control-plane/src/index.ts` default-exports a SpacetimeDB schema with tables `cp_session`, `cp_dispatch`, `cp_steering_command`, `cp_connector_binding`, `cp_seam_request`, `cp_operator`, and `cp_config`, and also exports the type `Ctx`.
- The same file registers `init`, reducers `bootstrapOwner`, `grantOperator`, `revokeOperator`, `setBridgeUrl`, `setBridgeToken`, `registerSession`, `closeSession`, `openDispatch`, `claimDispatch`, `startDispatch`, `askHitl`, `answerHitl`, `completeDispatch`, `failDispatch`, `cancelDispatch`, `issueSteering`, `decideSteering`, `bindConnector`, `unbindConnector`, and `enqueueSeamRequest`, views `operatorDispatches` and `operatorSteeringCommands`, and procedure `drainSeamRequests`; no caller for these is shown inside the module except the internal helpers below.
- `infra/spacetime-control-plane/src/bootstrap.ts` exports `claimBootstrapOwner(ctx, named)`, which `bootstrapOwner` in `infra/spacetime-control-plane/src/index.ts` calls with `ctx.env.BOOTSTRAP_OWNER`.
- `infra/spacetime-control-plane/scripts/publish-upgrade.sh` is invoked as `<​live-db> <​scratch-db> [--server <​server>] [-- <​publish args>]` and drives the `spacetime` CLI (`login show`, `describe --json`, `sql`, `publish`, `call bootstrap_owner`) plus `python3` for schema canonicalisation.
- `infra/spacetime-control-plane/vitest.config.ts` default-exports a Vitest config using `spacetimedbModuleTestPlugin()` and including only `test/**/*.vitest.ts`.

## Contracts

- Access: every reducer and the drain procedure in `infra/spacetime-control-plane/src/index.ts` shown calls `requireOperator` or `requireOwner`, which throw `SenderError` when `ctx.sender` is absent from `cp_operator` or, for owner-only calls, when `is_owner` is false; the two public views instead return `[]` for a non-operator and all rows for an operator. `init` inserts the sender as owner, and `claimBootstrapOwner` throws if any operator exists or if the trimmed, lower-cased, `0x`-stripped `BOOTSTRAP_OWNER` value does not equal the sender hex, otherwise inserting the sender as owner.
- Operator management: `grantOperator` inserts a non-owner or updates only the label of an existing row; `revokeOperator` throws for an unknown identity or the owner. `setBridgeUrl` accepts only the `https` host pattern in its regex, and `setBridgeToken` requires at least 32 characters; both write via `setConfig` upsert.
- Sessions and dispatches: `registerSession` refreshes an open session only when principal and surface match, throws for a non-open or mismatched existing session, and inserts new sessions as `open`; `closeSession` throws for an unknown id. `openDispatch` requires an open session whose surface equals the dispatch surface and inserts state `queued`. Dispatch reducers enforce the shown transitions through `mustTransition` (`queued→claimed→running→hitl_wait→running`, `running→completed`, `running|hitl_wait→failed`, `queued|claimed|running|hitl_wait→cancelled`), reject empty HITL questions, completion outcomes, and failure reasons, and throw `SenderError` for unknown dispatches.
- Steering, bindings, and seam enqueue: `issueSteering` requires an open target session, inserts a `queued` command, and enqueues a `plane.publish` request with `ref` `steering:<​command_id>`; `decideSteering` accepts only `applied`, `expired`, or `rejected` and throws once a command is not `queued`. `bindConnector` throws when a `bound` row differs in connector, source, or external id, or would change a non-empty thread id; rebinding after `unbound` refreshes `bound_at`. `enqueueSeamRequest` accepts only the five `SEAM_KINDS` values, and `enqueue` writes `pending` rows with zero attempts.
- Drain: `drainSeamRequests` claims at most `min(limit, 100)` rows, requiring configured `bridge_url` and `bridge_token`; `pending` rows are due immediately on first attempt or after `2^attempts` seconds capped at the five-minute lease, and `dispatched` rows are due after that lease. Rows superseded under `supersededBy` (steering no longer `queued`, or HITL no longer an open matching question) or at `MAX_ATTEMPTS` become `failed`; successful HTTP 2xx responses become `done`, other outcomes return to `pending` or become `failed` at the attempt cap, and a failed result is ignored when the row is no longer `dispatched` at the claimed attempt count.
- `infra/spacetime-control-plane/src/index.ts` declares `cp_seam_request.ref` last with default `''`. The publish script refuses `--delete-data*`, `--clear-database*`, `-c*`, and combined short flags containing `c`, requires distinct live and scratch names, extracts a 64-hex-digit publishing identity, canonicalises and compares both `describe --json` outputs, requires both `cp_seam_request` tables to have exactly the pre-`ref` column list, and requires at least one scratch seam row before publishing the scratch database, verifying its pre-existing seam columns are unchanged and that `ref` is selectable, then seeding and verifying the owner there before publishing and verifying the live database; a live table already ending in `ref` short-circuits to owner seeding and verification only.

## Connections

- `infra/spacetime-control-plane/src/index.ts` depends on `spacetimedb/server` and `claimBootstrapOwner` from `infra/spacetime-control-plane/src/bootstrap.ts`; `infra/spacetime-control-plane/src/bootstrap.ts` depends on `SenderError` from `spacetimedb/server` and the `Ctx` type from `infra/spacetime-control-plane/src/index.ts`.
- `infra/spacetime-control-plane/scripts/publish-upgrade.sh` depends on the `spacetime` CLI, `python3`, and the module's `bootstrap_owner` reducer and `cp_seam_request`/`cp_operator` tables.
- `infra/spacetime-control-plane/vitest.config.ts` depends on `vitest/config` and `spacetimedb/server/test-utils/vitest`.

## Review notes

- Check that any new reducer or procedure in `infra/spacetime-control-plane/src/index.ts` calls `requireOperator` or `requireOwner`, and that state changes extend the `mustTransition` arguments rather than bypassing them.
- Check that changes to `cp_seam_request` column order, the `ref` default, `SEAM_KINDS`, `supersededBy` ref parsing, or the `enqueue` payload shapes stay consistent with the pre-`ref` column string and seam-row comparison in `infra/spacetime-control-plane/scripts/publish-upgrade.sh`.
- Check that changes to `claimBootstrapOwner`, the `BOOTSTRAP_OWNER` schema env entry, or owner verification in `infra/spacetime-control-plane/scripts/publish-upgrade.sh` still require the publishing identity to end as the single counted owner on both databases.
- Check drain changes against the claim lease, backoff cap, attempt cap, stale-claim guard, and the 100-row claim ceiling, and publish-script changes against its refusal patterns, recovery short-circuit, and scratch-before-live ordering.

<!-- openwiki:generated -->

## Files

- `infra/spacetime-control-plane/scripts/publish-upgrade.sh`
- `infra/spacetime-control-plane/src/bootstrap.ts`
- `infra/spacetime-control-plane/src/index.ts`
- `infra/spacetime-control-plane/vitest.config.ts`
