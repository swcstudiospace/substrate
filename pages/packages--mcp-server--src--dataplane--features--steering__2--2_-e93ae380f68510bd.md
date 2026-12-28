<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/steering (2/2)","sourcesHash":"ad1443b58ffe999f9e501d4cb50e9e4ee7483919b6ae0b4394e2955086f2eaa9","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/steering/supersede.ts","packages/mcp-server/src/dataplane/features/steering/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/steering (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part implements revoking, superseding, and sequencing steering directives, plus a fake-server harness for testing the steering features.

## Interface

`packages/mcp-server/src/dataplane/features/steering/supersede.ts` exports `SupersessionData`, `SequenceData`, `supersession` (`CF-STEERING-09`), `sequences` (`CF-STEERING-12`), and `SUPERSEDE_MODULES` containing the latter two features. `supersession` offers `revoke`, `supersede`, and `acknowledge` actions; `sequences` offers `start`, `advance`, `complete`, `abort`, and an `offers` query. Both features define periodic `sweep` handlers that call `context.features.act`.

`packages/mcp-server/src/dataplane/features/steering/testkit.ts` exports actor fixtures (`operator`, `second`, `agent`, `server`), constants `REPO` and `BINDING`, `sid`, types `Session`, `NodeLease`, and `World`, and functions `world` and `ok`. `world` returns a harness with helpers including `failStore`, `advance`, `restart`, `session`, `queue`, `answer`, and `hint`.

## Contracts

`supersession` creation requires role `surface`, `directive_id`, and optional `superseded_by`, keyed by `directive_id:superseded_by`. Its guard rejects when the inbox is absent, the directive is not held, the held record is not `queued`, the directive would replace itself, or `mayWithdraw` refuses. `mayWithdraw` permits operators, the server, or an actor whose `surface` equals the author. `revoke` requires `supersededBy` to be null; `supersede` requires a held, `queued` replacement targeting the same session. Both then call `answerDirective` with `declined`/`withdrawn`, unless already acknowledged as withdrawn, and their effect queues a `retract-<​directiveId>` `annotate` directive at `high` priority, throwing if queueing returns a problem. `acknowledge` requires role `server` and a non-null `sessionAnswer`.

`sequences` creation requires role `operator`, 1–20 steps, and `depends_on` entries that reference only earlier indices. Unset dependencies default to the previous step, except the first step, and unset priority defaults to `normal`. Step directive ids are `seq-<​sequence_id>-<​index+1>`. `start`, `advance`, and `complete` release only steps whose dependencies are in the applied set; `advance` requires the recomputed applied count to equal the supplied `cursor` and exceed the stored count. `abort` requires a released step with `declined` outcome and sets `resumeOffered` only if an applied step has action `pause`. The `offers` query returns `{found: false}` for missing records or, for non-operators, failed `sessionProof`, and returns a resume offer only when `resumeOffered` is true.

In `testkit.ts`, `failStore` makes directive persistence throw, `restart` replaces the inbox, and `ok` throws when an `Outcome` is not `ok`.

## Connections

`packages/mcp-server/src/dataplane/features/steering/supersede.ts` depends on `zod`, `STEERING_PRIORITIES`, catalogue steering types, the dataplane engine types, and `lib.ts` helpers including `held`, `inboxOf`, `queueDirective`, `answerDirective`, `sessionAnswer`, `sessionProof`, and `records`.

`packages/mcp-server/src/dataplane/features/steering/testkit.ts` depends on `SteeringInbox`, `HtilBus` with an in-memory driver, `steeringQueuedEvent`, `testHarness`, `stub`, `persistDirective` from `directive.ts`, `STEERING_MODULES` from `index.ts`, and substrate, config, lease, session-store, and contract types and helpers.

## Review notes

Check both authorization paths for withdrawal — creation uses the held directive's author, while the action guard uses the stored `author` — and that read access, actor roles, and `sessionProof` handling stay consistent. Check the ordering of withdrawal, state transition, and the throwing `retract` effect, and the partial-release case where `release` returns a problem after queueing earlier steps. Verify `cursor`, `released`, and `applied` recomputation in `afterStep`, `drive`, and the sweeps, including declined-before-completion handling.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/features/ledger/common.ts`
- `packages/mcp-server/src/dataplane/features/observability/shared.ts`
- `packages/mcp-server/src/dataplane/hooks/steering.ts`

## Files

- `packages/mcp-server/src/dataplane/features/steering/supersede.ts`
- `packages/mcp-server/src/dataplane/features/steering/testkit.ts`
