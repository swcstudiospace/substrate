<!-- openwiki:v1 {"module":"packages/mcp-server/src/gpc","sourcesHash":"db1fa5e9031fed60a0fbbfb6f8f6fcfcdfbc7bf35ce6b09bd047941a80a86709","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/gpc/databend.testkit.ts","packages/mcp-server/src/gpc/evidence.ts","packages/mcp-server/src/gpc/flow.ts","packages/mcp-server/src/gpc/gate.ts","packages/mcp-server/src/gpc/ledger.ts","packages/mcp-server/src/gpc/machine.ts","packages/mcp-server/src/gpc/reconcile.ts","packages/mcp-server/src/gpc/runtime.ts","packages/mcp-server/src/gpc/settings.ts"]} -->
# packages/mcp-server/src/gpc

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module folds stored `loop.transition` events through a kernel phase machine and keeps the resulting per-node records in a Databend ledger and a NATS JetStream flow.

## Interface

`packages/mcp-server/src/gpc/machine.ts` exports `GPC_STATE_MAP`, `transitionFromPayload`, `orderTransitions`, `evidenceCandidates`, `GpcNodeFolder`, `foldNode`, `foldGraph`, and the `GpcTransition`, `GpcRecord`, `GpcRefusal`, and `GpcNodeFold` types. `packages/mcp-server/src/gpc/evidence.ts` exports `EVENT_REF`, `ReceiptEvent`, and `resolveEvidence`. `packages/mcp-server/src/gpc/gate.ts` exports `GpcJudged`, `unjudgedEvent`, `couldBeLoopTransition`, and `judgeTransition`. `packages/mcp-server/src/gpc/ledger.ts` exports `GPC_LEDGER_TABLE`, `GpcHead`, `GpcStoreAnswer`, `GpcLedger`, and `createGpcLedger`. `packages/mcp-server/src/gpc/flow.ts` exports `GPC_SUBJECT_PREFIX`, `gpcSubject`, `GpcFlow`, and `createGpcFlow`. `packages/mcp-server/src/gpc/reconcile.ts` exports `GpcAgreement`, `GpcStoreReading`, `compareHead`, and `worstAgreement`. `packages/mcp-server/src/gpc/runtime.ts` exports `GpcHistory`, `GpcRuntimeDeps`, `GpcRefused`, `GpcNodeReport`, `GpcReport`, `attemptSpans`, and `GpcRuntime`. `packages/mcp-server/src/gpc/settings.ts` exports `GpcMode`, `GpcSettings`, and `loadGpcSettings`. `packages/mcp-server/src/gpc/databend.testkit.ts` exports `fakeDatabend` for tests. Within the provided source, `GpcRuntime` calls the fold, ledger, flow, evidence, and reconcile functions; external callers are not shown.

## Contracts

`transitionFromPayload` returns `null` unless the payload has action `loop.transition`, non-empty key, graph, node, from/to states, actor, parseable `wall_ts`, an `evidence_refs` array, and a numeric `seq`. `GpcNodeFolder.apply` refuses with `unknown-state`, `state-mismatch`, `illegal-transition`, or `unresolved-evidence`; a refusal adds no records. Landing requires the `active` state and a resolved receipt, and `landed` is terminal. `orderTransitions` sorts by `seq`, `wall_ts`, then key and drops later duplicates of a key. `resolveEvidence` returns only refs whose event is in the same graph and whose action is not `loop.transition`; no valid refs means no lookup call. In `packages/mcp-server/src/gpc/gate.ts`, `judgeTransition` returns `null` for non-transitions and a `problem` result for normalization failure, an unreadable stored transition, or a graph mismatch. In `packages/mcp-server/src/gpc/ledger.ts`, appends are chained per ledger instance; an id already stored under another graph, or one id under two graphs in one batch, is an error; a failed insert succeeds only if a re-select shows every fresh id stored under its own graph. `heads` returns `count(*)` as `node_seq` and the state from `arg_max(to_state, tuple(seq, at, source_key, id))`. In `packages/mcp-server/src/gpc/flow.ts`, a missing plane returns `nats-not-wired`; `head` returns `bad-message` when the last payload lacks a numeric `node_seq` and string `to`. `GpcRuntime.report` reads ledger heads with `ensure: false` and bounds each flow-head read at 2,000 ms. `loadGpcSettings` throws `PlaneConfigError` for an unrecognized `SUBSTRATE_GPC` value, and for `enforce` without both `DATABEND_URL` and `GREPTIME_URL`.

## Connections

`packages/mcp-server/src/gpc/machine.ts` depends on `createPhaseNode` from `@​continuum/kernel`. `packages/mcp-server/src/gpc/flow.ts` depends on `NatsPlane` from `../planes/nats.ts`. `packages/mcp-server/src/gpc/ledger.ts` depends on `DatabendClient` and `escapeDatabendString` from `../planes/databend.ts`. `packages/mcp-server/src/gpc/gate.ts` depends on `../event.ts` and `../types.ts`. `packages/mcp-server/src/gpc/settings.ts` depends on `PlaneConfigError` from `../planes/plane-kit.ts`. `packages/mcp-server/src/gpc/runtime.ts` also uses `node:crypto` and span types from `@​substrate/observability`.

## Review notes

Check any change to record-id formation, `orderTransitions`, or the `heads` ordering tuple against inserted or replayed transitions. Check state-map additions against every branch of the internal `plan` and preamble logic, including hold origin. Check evidence changes against same-graph and non-transition receipt filtering, plus the batch-receipt path in `GpcRuntime.refusal`. Check ledger changes for cross-graph id collisions, duplicate ids in one batch, and the serialized append chain. Check flow changes for subject encoding, publish order, and the `bad-message` handling in `GpcRuntime.sync`. Check settings changes so partial Langfuse configuration yields `langfuse: null` with a problem string rather than a partial endpoint.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/features/core/control.ts`
- `packages/mcp-server/src/dataplane/features/core/shared.ts`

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
