<!-- openwiki:v1 {"module":"packages/mcp-server/src/gpc","sourcesHash":"7ac846d0181fd69e082e6d78ea79f8684f710f1cadefa49692b8c3b88c86acba","sourceSha":"cd64c3f307e8e85a5638c27be23aca820640650a","sources":["packages/mcp-server/src/gpc/databend.testkit.ts","packages/mcp-server/src/gpc/evidence.ts","packages/mcp-server/src/gpc/flow.ts","packages/mcp-server/src/gpc/gate.ts","packages/mcp-server/src/gpc/ledger.ts","packages/mcp-server/src/gpc/machine.ts","packages/mcp-server/src/gpc/reconcile.ts","packages/mcp-server/src/gpc/runtime.ts","packages/mcp-server/src/gpc/settings.ts"]} -->
# packages/mcp-server/src/gpc

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module folds stored `loop.transition` events through a kernel phase machine and keeps that fold, a Databend ledger, and a NATS flow in agreement.

## Interface

- `packages/mcp-server/src/gpc/machine.ts`: `GPC_STATE_MAP`, `transitionFromPayload`, `orderTransitions`, `evidenceCandidates`, `GpcNodeFolder`, `foldNode`, `foldGraph`, and types `GpcTransition`, `GpcRecord`, `GpcRefusal`, `GpcNodeFold`. Called by `packages/mcp-server/src/gpc/gate.ts` and `packages/mcp-server/src/gpc/runtime.ts`.
- `packages/mcp-server/src/gpc/evidence.ts`: `EVENT_REF`, `ReceiptEvent`, `resolveEvidence`. Called by `packages/mcp-server/src/gpc/machine.ts` for the pattern and by `packages/mcp-server/src/gpc/runtime.ts` via a `receiptEvents` lookup.
- `packages/mcp-server/src/gpc/gate.ts`: `GpcJudged`, `unjudgedEvent`, `couldBeLoopTransition`, `judgeTransition`. No caller is shown in the given source.
- `packages/mcp-server/src/gpc/ledger.ts`: `GPC_LEDGER_TABLE`, `GpcHead`, `GpcStoreAnswer`, `GpcLedger`, `createGpcLedger` with `ensure`, `append`, `supersede`, `heads`, `headsAt`.
- `packages/mcp-server/src/gpc/flow.ts`: `GPC_SUBJECT_PREFIX`, `gpcSubject`, `GpcFlow`, `createGpcFlow` with `publish` and `head`.
- `packages/mcp-server/src/gpc/reconcile.ts`: `GpcAgreement`, `GpcStoreReading`, `compareHead`, `worstAgreement`. Used by `packages/mcp-server/src/gpc/runtime.ts`.
- `packages/mcp-server/src/gpc/runtime.ts`: `GpcRuntime` (`start`, `stop`, `turn`, `idle`, `idleGraph`, `stats`, `refusal`, `noteStored`, `appendHistory`, `resync`, `report`, `windowReport`, `attributeEvent`), `attemptSpans`, and report/history/dependency types. It is constructed from injected `history`, `receiptEvents`, `ledger`, `recentGraphs`, `flow`, optional `exportSpans`, `log`, and `alert`.
- `packages/mcp-server/src/gpc/settings.ts`: `GpcMode`, `GpcSettings`, `loadGpcSettings`.
- `packages/mcp-server/src/gpc/databend.testkit.ts`: `fakeDatabend` returning `fetch`, `rows`, `statements`, and mutable `state`.

## Contracts

- `transitionFromPayload` returns `null` unless `action` is `loop.transition` and non-empty `idempotency_key`, `graph_id`, `node_id`, `from_state`, `to_state`, `actor`, a parseable `wall_ts`, an array `evidence_refs`, and numeric `seq` are present. `orderTransitions` sorts by `seq`, then `wall_ts`, then `key`, and keeps one transition per `key`.
- `GpcNodeFolder.apply` records refusals with codes `unknown-state`, `state-mismatch`, `illegal-transition`, `unresolved-evidence`, `unrecordable`, or `graph-mismatch` instead of records. `landed` has no outgoing plan; landing requires `current` mapped from `active` and a cited ref present in the resolved set. A kernel `send` returning `null` for a planned step throws.
- `resolveEvidence` only returns refs matching `EVENT_REF` whose looked-up event has the same `graph_id` and `action !== "loop.transition"`. No valid refs means no lookup call.
- `judgeTransition` returns `null` for non-loop inputs, a `problem` when normalization throws, when the stored payload yields no transition, or when `event.graph_id` differs from the normalized payload graph. `couldBeLoopTransition` separately checks raw payload/typed actions, transition shape, and a cloned normalization with typed fields enabled.
- `createGpcLedger` serializes `append` and `supersede` through one promise chain per instance. Known-ness is checked by `id` across graphs; an id under another graph, or one id under two graphs in one batch, fails the append. A failed `INSERT` succeeds as empty only if a re-`SELECT` shows every fresh id under its own graph. `heads`/`headsAt` exclude `SUPERSEDE` rows and rows with `recorded_at` before the node's latest marker; `headsAt` also requires `at <​= bound`. `ensure: false` skips `ensure`.
- `createGpcFlow` returns `{ ok: false, reason: "nats-not-wired" }` when the plane accessor returns `null`, propagates publish/head failure reasons, and returns `bad-message` when the last payload is not JSON with numeric `node_seq` and string `to`.
- `compareHead` maps missing store head to `agreed` only at `node_seq === 0`, otherwise `lagging`; lower `node_seq` is `lagging`; higher `node_seq` or different state is `diverged`. `worstAgreement` orders `diverged` above `lagging` above `unavailable` above `agreed`.
- `GpcRuntime.refusal` fails before folding when ledger heads fail, history rejects, or history is truncated. `report` and `windowReport` read the ledger with `ensure: false`; as-of reports filter transitions by `wall_ts <​= at`, use `headsAt`, and read flow as `unavailable`. `loadGpcSettings` throws `PlaneConfigError` for an unknown `SUBSTRATE_GPC` value, and for `enforce` without both `DATABEND_URL` and `GREPTIME_URL`.

## Connections

- `packages/mcp-server/src/gpc/machine.ts` depends on `createPhaseNode` and phase types from `@​continuum/kernel`.
- `packages/mcp-server/src/gpc/gate.ts` depends on `isLoopTransition`, `normalizeEvent`, `normalizeIdentifier` from `../event.ts` and event types from `../types.ts`.
- `packages/mcp-server/src/gpc/ledger.ts` depends on `DatabendClient` and `escapeDatabendString` from `../planes/databend.ts`; `packages/mcp-server/src/gpc/flow.ts` depends on `NatsPlane` from `../planes/nats.ts`.
- `packages/mcp-server/src/gpc/runtime.ts` depends on `node:crypto` and span types/constants from `@​substrate/observability`; `packages/mcp-server/src/gpc/settings.ts` depends on `PlaneConfigError` from `../planes/plane-kit.ts`.
- `packages/mcp-server/src/gpc/databend.testkit.ts` implements only `CREATE`/`ALTER`, `SELECT id`, `INSERT INTO`, and the `arg_max(to_state, tuple(seq, at, source_key, id))` heads shape; other statements get a `Failed` response, and `state.down` makes `fetch` throw.

## Review notes

- Check any new state string against `GPC_STATE_MAP`, `BLOCKING`, `REJECTING`, `plan`, and `preamble` together; unmapped states become `unknown-state` refusals.
- Check changes to record ordering in all three places that encode it: `orderTransitions`, ledger head selection by `tuple(seq, at, source_key, id)`, and `compareHead`'s use of `node_seq` as record count.
- Check ledger SQL changes against the statement shapes `fakeDatabend` accepts, the serialized append chain, cross-graph id collision handling, and `SUPERSEDE` marker id construction.
- Check gate changes for inputs where raw payload, typed `action`, and normalized stored event disagree, including the exact `slo.transition` exemption in `isTransitionAction`.
- Check runtime changes in both the incremental-folder and refold paths of `refusal`, plus span export keyed by graph and `spanId`, once-per-process divergence alerts, and the 2-second flow-head timeout in `report`.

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
