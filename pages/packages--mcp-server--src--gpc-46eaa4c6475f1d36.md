<!-- openwiki:v1 {"module":"packages/mcp-server/src/gpc","sourcesHash":"84822c4a66cdb577c7bb80d3a615ffea5af58dbd3f5148e65d0c62943874a078","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/gpc/databend.testkit.ts","packages/mcp-server/src/gpc/evidence.ts","packages/mcp-server/src/gpc/flow.ts","packages/mcp-server/src/gpc/gate.ts","packages/mcp-server/src/gpc/ledger.ts","packages/mcp-server/src/gpc/machine.ts","packages/mcp-server/src/gpc/reconcile.ts","packages/mcp-server/src/gpc/runtime.ts","packages/mcp-server/src/gpc/settings.ts"]} -->
# packages/mcp-server/src/gpc

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module folds stored `loop.transition` events through a kernel phase machine and keeps the derived heads in agreement across Databend and JetStream.

## Interface

- `packages/mcp-server/src/gpc/machine.ts` exports `GPC_STATE_MAP`, `transitionFromPayload`, `orderTransitions`, `evidenceCandidates`, `GpcNodeFolder`, `foldNode`, `foldGraph`, and types `GpcTransition`, `GpcRecord`, `GpcRefusal`, `GpcNodeFold`. `packages/mcp-server/src/gpc/runtime.ts` and `packages/mcp-server/src/gpc/gate.ts` call these.
- `packages/mcp-server/src/gpc/ledger.ts` exports `GPC_LEDGER_TABLE`, `createGpcLedger`, and types `GpcHead`, `GpcStoreAnswer`, `GpcLedger`. `packages/mcp-server/src/gpc/flow.ts` and `packages/mcp-server/src/gpc/runtime.ts` use `GpcHead`/`GpcStoreAnswer`.
- `packages/mcp-server/src/gpc/flow.ts` exports `GPC_SUBJECT_PREFIX`, `gpcSubject`, `createGpcFlow`, and `GpcFlow`, consumed as a dependency by `packages/mcp-server/src/gpc/runtime.ts`.
- `packages/mcp-server/src/gpc/evidence.ts` exports `EVENT_REF`, `ReceiptEvent`, and `resolveEvidence`, called by `packages/mcp-server/src/gpc/machine.ts` and `packages/mcp-server/src/gpc/runtime.ts`.
- `packages/mcp-server/src/gpc/gate.ts` exports `GpcJudged`, `unjudgedEvent`, `couldBeLoopTransition`, and `judgeTransition`. No caller is shown in the given sources.
- `packages/mcp-server/src/gpc/reconcile.ts` exports `compareHead`, `worstAgreement`, `GpcAgreement`, and `GpcStoreReading`, called by `packages/mcp-server/src/gpc/runtime.ts`.
- `packages/mcp-server/src/gpc/runtime.ts` exports `attemptSpans`, `GpcRuntime`, and types `GpcHistory`, `GpcRuntimeDeps`, `GpcRefused`, `GpcNodeReport`, `GpcReport`. `GpcRuntime` provides `refusal`, `noteStored`, `appendHistory`, `resync`, `report`, `turn`, `idle`, `idleGraph`, `stats`, `start`, and `stop`.
- `packages/mcp-server/src/gpc/settings.ts` exports `GpcMode`, `GpcSettings`, and `loadGpcSettings`.
- `packages/mcp-server/src/gpc/databend.testkit.ts` exports `fakeDatabend`, returning `fetch`, `rows`, `statements`, and mutable `state.down`.

## Contracts

- `transitionFromPayload` in `packages/mcp-server/src/gpc/machine.ts` returns `null` unless the payload is a non-array object with `action: "loop.transition"`, non-empty `idempotency_key`, `graph_id`, `node_id`, `from_state`, `to_state`, `actor`, parseable `wall_ts`, array `evidence_refs`, and numeric `seq`; `wall_ts` is normalized to ISO.
- `orderTransitions` sorts by `seq`, then `wall_ts`, then `key`, and drops later duplicates of a `key`. `GpcNodeFolder.apply` records `id` as `<​key>#<​step>` with sequential `node_seq`; a refused transition adds a `GpcRefusal` and adds no records for that transition. Unmapped states refuse as `unknown-state`, mismatched `from_state` as `state-mismatch`, `landed` as source refuses further work, and landing requires a resolved receipt or refuses as `unresolved-evidence`.
- `resolveEvidence` in `packages/mcp-server/src/gpc/evidence.ts` only resolves refs matching `EVENT_REF` whose looked-up event has the same `graph_id` and `action !== "loop.transition"`. `GpcRuntime.resolve` converts a throwing lookup to an empty set.
- `createGpcLedger` in `packages/mcp-server/src/gpc/ledger.ts` serializes `append` and `supersede` through one promise chain per instance. Known-ness is by `id` alone: a stored id under another graph, or one id under two graphs in one call, returns `ok: false`. An empty append returns `[]` without ensuring the table. `heads` uses `count(*)` for `node_seq` and `arg_max(to_state, tuple(seq, at, source_key, id))` for state, excluding `SUPERSEDE` rows before each node's latest `recorded_at` cut. `heads` with `ensure: false` skips creation.
- `gpcSubject` in `packages/mcp-server/src/gpc/flow.ts` base64url-encodes graph and node ids. `publish` returns `{ok: false, reason: "nats-not-wired"}` when the plane getter returns `null`, and stops at the first failed publish. `head` returns `bad-message` when the last payload does not parse to numeric `node_seq` and string `to`.
- `judgeTransition` in `packages/mcp-server/src/gpc/gate.ts` returns `null` for non-transitions, a `problem` when normalization throws or yields no readable transition, and a `graph-mismatch` problem when `event.graph_id` differs from the normalized payload graph.
- `loadGpcSettings` in `packages/mcp-server/src/gpc/settings.ts` defaults unset `SUBSTRATE_GPC` to `off`, throws `PlaneConfigError` for other values, and throws for `enforce` without both `DATABEND_URL` and `GREPTIME_URL`. Langfuse is non-null only when host and both keys are set and the host is `https:` or loopback `http:`.
- `compareHead` in `packages/mcp-server/src/gpc/reconcile.ts` classifies `null` at `node_seq: 0` as `agreed`, lower store seq as `lagging`, higher seq or different state as `diverged`, and `"unavailable"` as `unavailable`.

## Connections

- `packages/mcp-server/src/gpc/machine.ts` depends on `createPhaseNode` from `@​continuum/kernel`.
- `packages/mcp-server/src/gpc/ledger.ts` depends on `DatabendClient` and `escapeDatabendString` from `../planes/databend.ts`; `packages/mcp-server/src/gpc/flow.ts` depends on `NatsPlane` from `../planes/nats.ts`.
- `packages/mcp-server/src/gpc/gate.ts` depends on `isLoopTransition`, `normalizeEvent`, and `normalizeIdentifier` from `../event.ts`.
- `packages/mcp-server/src/gpc/runtime.ts` depends on injected `history`, `receiptEvents`, `ledger`, `flow`, `exportSpans`, `log`, and `alert`, plus `@​substrate/observability` span types and `node:crypto` hashing in `attemptSpans`.
- `packages/mcp-server/src/gpc/settings.ts` depends on `PlaneConfigError` from `../planes/plane-kit.ts`.

## Review notes

- Check any change to `GPC_STATE_MAP`, `BLOCKING`, `REJECTING`, or `plan`/`preamble` in `packages/mcp-server/src/gpc/machine.ts` against every `PhaseState` branch, including rework, gate-origin holds, and resume targets.
- Check ordering changes in both `orderTransitions` and the incremental-fold path in `GpcRuntime.refusal`; out-of-order candidates must fall back to refolding.
- Check SQL construction in `packages/mcp-server/src/gpc/ledger.ts` for `literal` escaping, database-name validation, id-collision handling, the post-INSERT re-SELECT, and supersede marker ids.
- Check `packages/mcp-server/src/gpc/databend.testkit.ts` when ledger SQL changes: it only handles `SELECT id`, `INSERT INTO`, and the `arg_max(to_state, tuple(seq, at, source_key, id))` heads query, and returns empty success otherwise.
- Check `packages/mcp-server/src/gpc/runtime.ts` sync ordering: ledger append, span export gating by exported `spanId`, divergence alerting once per node/store, and flow republishing from the earlier of first unpublished record or flow head.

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
