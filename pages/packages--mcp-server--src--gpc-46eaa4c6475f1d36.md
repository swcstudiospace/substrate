<!-- openwiki:v1 {"module":"packages/mcp-server/src/gpc","sourcesHash":"52beae8c72a1a3e8f82a25f5d5ee2216aa15015b6a1bd6f120c04817fa9ed4d0","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/gpc/databend.testkit.ts","packages/mcp-server/src/gpc/evidence.ts","packages/mcp-server/src/gpc/flow.ts","packages/mcp-server/src/gpc/gate.ts","packages/mcp-server/src/gpc/ledger.ts","packages/mcp-server/src/gpc/machine.ts","packages/mcp-server/src/gpc/reconcile.ts","packages/mcp-server/src/gpc/runtime.ts","packages/mcp-server/src/gpc/settings.ts"]} -->
# packages/mcp-server/src/gpc

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module folds stored `loop.transition` events through the kernel phase machine and keeps the resulting per-node heads in a Databend ledger and a JetStream flow.

## Interface

- `packages/mcp-server/src/gpc/machine.ts` exports `GPC_STATE_MAP`, `GpcTransition`, `GpcRecord`, `GpcRefusal`, `transitionFromPayload`, `orderTransitions`, `evidenceCandidates`, `GpcNodeFolder`, `foldNode`, and `foldGraph`; `GpcRuntime` in `packages/mcp-server/src/gpc/runtime.ts` calls the folder and graph folds.
- `packages/mcp-server/src/gpc/evidence.ts` exports `EVENT_REF`, `ReceiptEvent`, and `resolveEvidence`; `packages/mcp-server/src/gpc/runtime.ts` calls it through its private `resolve`.
- `packages/mcp-server/src/gpc/ledger.ts` exports `GPC_LEDGER_TABLE`, `GpcHead`, `GpcStoreAnswer`, `GpcLedger`, and `createGpcLedger`; `packages/mcp-server/src/gpc/flow.ts` exports `GPC_SUBJECT_PREFIX`, `gpcSubject`, `GpcFlow`, and `createGpcFlow`. Both are consumed via `GpcRuntimeDeps` in `packages/mcp-server/src/gpc/runtime.ts`.
- `packages/mcp-server/src/gpc/gate.ts` exports `GpcJudged`, `unjudgedEvent`, `couldBeLoopTransition`, and `judgeTransition`. No caller is shown in the supplied source.
- `packages/mcp-server/src/gpc/reconcile.ts` exports `GpcAgreement`, `GpcStoreReading`, `compareHead`, and `worstAgreement`, called by `GpcRuntime`.
- `packages/mcp-server/src/gpc/runtime.ts` exports `GpcHistory`, `GpcRuntimeDeps`, `GpcRefused`, `GpcNodeReport`, `GpcReport`, `GpcWindowReport`, `GpcAttribution`, `attemptSpans`, and `GpcRuntime` with `turn`, `idle`, `idleGraph`, `stats`, `refusal`, `noteStored`, `appendHistory`, `resync`, `report`, `windowReport`, and `attributeEvent`.
- `packages/mcp-server/src/gpc/settings.ts` exports `GpcMode`, `GpcSettings`, and `loadGpcSettings`. `packages/mcp-server/src/gpc/databend.testkit.ts` exports `fakeDatabend`, returning `{ fetch, rows, statements, state }`.

## Contracts

- `transitionFromPayload` returns `null` unless `action` is `loop.transition`, required text fields are non-empty strings, `wall_ts` parses to a date, `evidence_refs` is an array, and `seq` is a number; non-string refs are dropped. `orderTransitions` sorts by `seq`, `wall_ts`, `key`, then keeps the first transition per `key`.
- `GpcNodeFolder.apply` records refusals for `unknown-state`, `state-mismatch`, and the `plan` codes `illegal-transition` and `unresolved-evidence` without applying steps for that transition; a `null` from `node.send` throws. Records get `id` as `<​key>#<​step>` and sequential `node_seq`. Landing requires `current === "active"` and a ref present in the resolved set; `landed` rejects further transitions.
- `resolveEvidence` only looks up ids matching `EVENT_REF` and returns refs whose event has `graph_id === graphId` and `action !== "loop.transition"`. In `GpcRuntime.resolve`, a throwing lookup yields an empty set.
- `judgeTransition` returns `null` for non-transitions, a `problem` when normalization throws, when `transitionFromPayload` returns `null`, or when `event.graph_id !== normalizeIdentifier(candidate.graph_id)`. `couldBeLoopTransition` returns `true` on several throwing or transition-shaped paths.
- `createGpcLedger` falls back to database `substrate_warehouse` unless the name matches `/^[A-Za-z_][A-Za-z0-9_]*$/`. `append` and `supersede` are chained through one promise; `append` selects by `id` alone, rejects an id already stored under another graph or appearing under two graphs in one batch, skips already-known ids, and after a failed insert returns success with `[]` only if a re-select shows every fresh id stored under its own graph. `heads`/`headsAt` count rows as `node_seq`, exclude `SUPERSEDE` rows, apply the per-node maximum `recorded_at` cut, and optionally `at <​= bound`; `ensure: false` skips `ensure`.
- `createGpcFlow.publish` returns `{ ok: false, reason: "nats-not-wired" }` when the plane getter returns `null` and stops at the first failed publish. `head` returns `bad-message` for unparseable or mistyped payloads. `compareHead` maps a behind store to `lagging`, an ahead or differently-stated store to `diverged`, and `"unavailable"` through.
- `GpcRuntime.refusal` refuses index `0` with `ledger-unavailable`, `history-unreadable`, or `history-truncated` before folding candidates; stored keys are skipped as replays. `report` reads the ledger with `ensure: false` and bounds each flow head read by a 2s race.
- `loadGpcSettings` throws `PlaneConfigError` for an unrecognised `SUBSTRATE_GPC`, and for `enforce` without `DATABEND_URL` and `GREPTIME_URL`. Langfuse is `null` with a problem string unless host, public key, and secret key are all set, the host parses, and it is `https:` or `http:` on a loopback host.

## Connections

- `packages/mcp-server/src/gpc/machine.ts` depends on `createPhaseNode` from `@​continuum/kernel` and on `EVENT_REF`.
- `packages/mcp-server/src/gpc/ledger.ts` depends on `DatabendClient` and `escapeDatabendString` from `../planes/databend.ts`; `packages/mcp-server/src/gpc/flow.ts` depends on `NatsPlane` from `../planes/nats.ts`.
- `packages/mcp-server/src/gpc/gate.ts` depends on `isLoopTransition`, `normalizeEvent`, and `normalizeIdentifier` from `../event.ts`, plus types from `../types.ts`.
- `packages/mcp-server/src/gpc/runtime.ts` depends on `node:crypto`, span types from `@​substrate/observability`, and the sibling evidence, flow, ledger, machine, reconcile, and settings modules.
- `packages/mcp-server/src/gpc/settings.ts` depends on `PlaneConfigError` from `../planes/plane-kit.ts`.

## Review notes

- Check any change to ordering in `orderTransitions`, the ledger head tuple `(seq, at, source_key, id)`, and `count(*)` as `node_seq`, since they must agree.
- Check receipt changes against both `EVENT_REF` filtering and the graph and `action !== "loop.transition"` tests in `resolveEvidence`.
- Check ledger changes preserve the serialized append chain, id-only known-ness, and the `SUPERSEDE` cut in `headsQuery`.
- Check runtime changes keep `report` and `windowReport` from calling `ensure`, repair, or publish paths, and keep flow-head timeout handling.
- Check `GpcRuntime.sync` span gating by closing-record id and the once-per-node/store alert set in `divergence`.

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
