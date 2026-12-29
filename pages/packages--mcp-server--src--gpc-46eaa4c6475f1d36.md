<!-- openwiki:v1 {"module":"packages/mcp-server/src/gpc","sourcesHash":"e2119203cecbccb462c7819517feb48227fc38594cf0a4cddbf7b5e0eb76fbec","sourceSha":"9a377cb2f58152251fccc527ba2662fc43de769e","sources":["packages/mcp-server/src/gpc/databend.testkit.ts","packages/mcp-server/src/gpc/evidence.ts","packages/mcp-server/src/gpc/flow.ts","packages/mcp-server/src/gpc/gate.ts","packages/mcp-server/src/gpc/ledger.ts","packages/mcp-server/src/gpc/machine.ts","packages/mcp-server/src/gpc/reconcile.ts","packages/mcp-server/src/gpc/runtime.ts","packages/mcp-server/src/gpc/settings.ts"]} -->
# packages/mcp-server/src/gpc

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module folds stored `loop.transition` events through a kernel phase machine and keeps the derived heads in a Databend ledger and a NATS flow.

## Interface

- `packages/mcp-server/src/gpc/machine.ts`: exports `GPC_STATE_MAP`, `GpcTransition`, `GpcRecord`, `GpcRefusal`/`GpcRefusalCode`, `GpcNodeFold`, `transitionFromPayload`, `orderTransitions`, `evidenceCandidates`, `GpcNodeFolder`, `foldNode`, and `foldGraph`. `packages/mcp-server/src/gpc/runtime.ts` and `packages/mcp-server/src/gpc/gate.ts` call these.
- `packages/mcp-server/src/gpc/evidence.ts`: exports `EVENT_REF`, `ReceiptEvent`, and `resolveEvidence`; used by `packages/mcp-server/src/gpc/machine.ts` and `packages/mcp-server/src/gpc/runtime.ts`.
- `packages/mcp-server/src/gpc/ledger.ts`: exports `GPC_LEDGER_TABLE`, `GpcHead`, `GpcStoreAnswer`, `GpcLedger`, and `createGpcLedger`. `packages/mcp-server/src/gpc/runtime.ts` consumes `GpcLedger` through `GpcRuntimeDeps`; `packages/mcp-server/src/gpc/flow.ts` and `packages/mcp-server/src/gpc/reconcile.ts` reuse its types.
- `packages/mcp-server/src/gpc/flow.ts`: exports `GPC_SUBJECT_PREFIX`, `gpcSubject`, `GpcFlow`, and `createGpcFlow`; `GpcRuntimeDeps.flow` in `packages/mcp-server/src/gpc/runtime.ts` is a `GpcFlow | null`.
- `packages/mcp-server/src/gpc/gate.ts`: exports `GpcJudged`, `unjudgedEvent`, `couldBeLoopTransition`, and `judgeTransition`. No caller is shown in the given sources.
- `packages/mcp-server/src/gpc/reconcile.ts`: exports `GpcAgreement`, `GpcStoreReading`, `compareHead`, and `worstAgreement`, called by `packages/mcp-server/src/gpc/runtime.ts`.
- `packages/mcp-server/src/gpc/runtime.ts`: exports `GpcHistory`, `GpcRuntimeDeps`, `GpcRefused`, `GpcNodeReport`, `GpcReport`, `attemptSpans`, and `GpcRuntime` with `start`, `stop`, `turn`, `idle`, `idleGraph`, `stats`, `refusal`, `noteStored`, `appendHistory`, `resync`, and `report`.
- `packages/mcp-server/src/gpc/settings.ts`: exports `GpcMode`, `GpcSettings`, and `loadGpcSettings`.
- `packages/mcp-server/src/gpc/databend.testkit.ts`: exports `fakeDatabend`, returning `{fetch, rows, statements, state}`. No caller is shown in the given sources.

## Contracts

- `packages/mcp-server/src/gpc/evidence.ts`: `EVENT_REF` is `/^event:([^\s'"]{1,512})$/`. `resolveEvidence` returns only refs whose looked-up event has `graph_id === graphId` and `action !== "loop.transition"`; with no parseable refs it returns an empty set without calling `lookup`.
- `packages/mcp-server/src/gpc/machine.ts`: `transitionFromPayload` returns `null` unless `action` is `loop.transition` and non-empty `idempotency_key`, `graph_id`, `node_id`, `from_state`, `to_state`, `actor`, a parseable `wall_ts`, an array `evidence_refs`, and numeric `seq` are present. `orderTransitions` sorts by `seq`, then `wall_ts`, then `key`, and drops later duplicates of a `key`. `GpcNodeFolder.apply` records refusals with codes `unknown-state`, `state-mismatch`, `illegal-transition`, `unresolved-evidence`, `unrecordable`, or `graph-mismatch` (the last produced in `packages/mcp-server/src/gpc/gate.ts`); a landing requires current kernel state `active` and a resolved receipt, and `landed` rejects further transitions. Applied steps become `GpcRecord`s with id `` `${key}#${step}` `` and sequential `node_seq`.
- `packages/mcp-server/src/gpc/gate.ts`: `judgeTransition` returns `null` when `isLoopTransition(input)` is false; normalization failure returns a `problem` with `unjudgedEvent(input)`, and a payload mismatch between `event.graph_id` and `normalizeIdentifier(candidate.graph_id)` returns a `graph-mismatch` problem. `couldBeLoopTransition` returns `true` on several exception paths and on transition-shaped payloads.
- `packages/mcp-server/src/gpc/ledger.ts`: `createGpcLedger` falls back to database `substrate_warehouse` unless the name matches `/^[A-Za-z_][A-Za-z0-9_]*$/`. `append` and `supersede` are chained through one per-instance promise. `append` selects known ids unfiltered by graph, returns `{ok:false}` when an id is stored under another graph or appears under two graphs in one call, skips already-stored same-graph ids, and after a failed insert returns success with `[]` only if a re-select shows every fresh id stored under its own graph. `headsQuery` counts rows with `count(*)` and picks state by `arg_max(to_state, tuple(seq, at, source_key, id))`, excluding `SUPERSEDE` rows and rows with `recorded_at` before the per-node maximum `SUPERSEDE` `recorded_at`; `headsAt` adds `at <​= bound`. With `ensure: false` it skips `ensure()`.
- `packages/mcp-server/src/gpc/flow.ts`: subjects are `fabric.gpc.transition.` plus base64url-encoded graph and node ids joined by `.`. `publish` and `head` return `{ok:false, reason:"nats-not-wired"}` when the plane getter returns `null`; `head` returns `{ok:false, reason:"bad-message"}` when the last payload does not parse to an object with numeric `node_seq` and string `to`.
- `packages/mcp-server/src/gpc/reconcile.ts`: `compareHead` maps `unavailable` store to `unavailable`, `null` store to `agreed` only when `history.node_seq === 0` else `lagging`, smaller `node_seq` to `lagging`, and larger `node_seq` or different `state` to `diverged`. `worstAgreement` uses severity `agreed <​ unavailable <​ lagging <​ diverged`.
- `packages/mcp-server/src/gpc/runtime.ts`: `refusal` fails at index 0 with `ledger-unavailable`, `history-unreadable`, or `history-truncated` before folding candidates; replayed keys already in history are skipped. `sync` appends all fold records, exports attempt spans before reading flow heads, alerts each `(graphId, nodeId, store)` divergence once per process via `alerted`, and republishes from the earlier of the first unpublished record index and the flow head `node_seq`. `report` calls ledger heads with `{ensure:false}`, and with `at` it filters transitions by `wall_ts <​= at`, uses `headsAt`, and leaves flow reading as `unavailable`.
- `packages/mcp-server/src/gpc/settings.ts`: unset or `off` gives mode `off`; an unrecognized `SUBSTRATE_GPC` throws `PlaneConfigError`, and `enforce` throws unless `DATABEND_URL` and `GREPTIME_URL` are non-empty. Langfuse settings produce `langfuse: null` with a `langfuseProblem` string unless host, public key, and secret key are all set and the host is `https:` or `http:` on a loopback hostname.

## Connections

- `packages/mcp-server/src/gpc/machine.ts` depends on `createPhaseNode` and phase types from `@​continuum/kernel`.
- `packages/mcp-server/src/gpc/ledger.ts` depends on `DatabendClient` and `escapeDatabendString` from `packages/mcp-server/src/planes/databend.ts`; `packages/mcp-server/src/gpc/flow.ts` depends on `NatsPlane` from `packages/mcp-server/src/planes/nats.ts`.
- `packages/mcp-server/src/gpc/gate.ts` depends on `isLoopTransition`, `normalizeEvent`, and `normalizeIdentifier` from `packages/mcp-server/src/event.ts` and types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/gpc/runtime.ts` depends on `node:crypto`, span types and constants from `@​substrate/observability`, and `GpcMode` from `packages/mcp-server/src/gpc/settings.ts`; `packages/mcp-server/src/gpc/settings.ts` depends on `PlaneConfigError` from `packages/mcp-server/src/planes/plane-kit.ts`.
- `packages/mcp-server/src/gpc/databend.testkit.ts` implements `SELECT id`, `INSERT INTO`, and the `arg_max(to_state, tuple(seq, at, source_key, id))` heads query, returning an empty succeeded reply otherwise; setting `state.down` makes its fetch throw.

## Review notes

- Check any change to record id, `seq`, `at`, `source_key`, or the `arg_max` tuple against all three places that order heads: `packages/mcp-server/src/gpc/ledger.ts`, `packages/mcp-server/src/gpc/machine.ts` (`orderTransitions`), and `packages/mcp-server/src/gpc/databend.testkit.ts`.
- Check changes to `GPC_STATE_MAP`, `BLOCKING`, or `REJECTING` in `packages/mcp-server/src/gpc/machine.ts` against both `plan` and `preamble`, including fresh-node `freshOrigin` handling.
- Check `append` and `supersede` changes for the per-instance chain, cross-graph id collision returns, and the `~supersede:` / `` `${id}~${at}` `` id rewriting in `packages/mcp-server/src/gpc/ledger.ts`.
- Check `packages/mcp-server/src/gpc/runtime.ts` changes for span export marking only after exporter acceptance, divergence alert de-duplication, and the 2-second flow-head timeout in `report`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/features/core/control.ts`
- `packages/mcp-server/src/dataplane/features/core/shared.ts`
- `packages/mcp-server/src/dataplane/features/loops/shared.ts`
- `packages/mcp-server/src/dataplane/features/planning/gates.ts`

## Files

- `packages/mcp-server/src/gpc/databend.testkit.ts`
- `packages/mcp-server/src/gpc/evidence.ts`
- `packages/mcp-server/src/gpc/flow.ts`
- `packages/mcp-server/src/gpc/gate.ts`
- `packages/mcp-server/src/gpc/ledger.ts`
- `packages/mcp-server/src/gpc/machine.ts`
- `packages/mcp-server/src/gpc/reconcile.ts`
- `packages/mcp-server/src/gpc/runtime.ts`
- `packages/mcp-server/src/gpc/settings.ts`
