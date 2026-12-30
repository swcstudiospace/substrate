<!-- openwiki:v1 {"module":"packages/mcp-server/src/gpc","sourcesHash":"372d88388953fc3140c450c38927cbcb7d57074ab720629a190cefc4b1776263","sourceSha":"28efc461a8f7ed96b74997fe70ee5d1462c01b76","sources":["packages/mcp-server/src/gpc/databend.testkit.ts","packages/mcp-server/src/gpc/evidence.ts","packages/mcp-server/src/gpc/flow.ts","packages/mcp-server/src/gpc/gate.ts","packages/mcp-server/src/gpc/ledger.ts","packages/mcp-server/src/gpc/machine.ts","packages/mcp-server/src/gpc/reconcile.ts","packages/mcp-server/src/gpc/runtime.ts","packages/mcp-server/src/gpc/settings.ts"]} -->
# packages/mcp-server/src/gpc

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module folds stored `loop.transition` events through a kernel phase machine and checks the resulting per-node heads against a Databend ledger and a NATS JetStream flow.

## Interface

- `packages/mcp-server/src/gpc/machine.ts` exports `GPC_STATE_MAP`, `transitionFromPayload`, `orderTransitions`, `evidenceCandidates`, `GpcNodeFolder`, `foldNode`, `foldGraph`, and types `GpcTransition`, `GpcRecord`, `GpcRefusal`, `GpcNodeFold`. `gate.ts` and `runtime.ts` in this module call them.
- `packages/mcp-server/src/gpc/evidence.ts` exports `EVENT_REF`, `ReceiptEvent`, and `resolveEvidence(graphId, refs, lookup)`, called by `runtime.ts`; `machine.ts` uses `EVENT_REF`.
- `packages/mcp-server/src/gpc/ledger.ts` exports `GPC_LEDGER_TABLE`, `createGpcLedger(client, database, now)`, and types `GpcHead`, `GpcStoreAnswer`, `GpcLedger` with `ensure`, `append`, `supersede`, `heads`, `headsAt`.
- `packages/mcp-server/src/gpc/flow.ts` exports `GPC_SUBJECT_PREFIX`, `gpcSubject`, `createGpcFlow(plane)`, and `GpcFlow` with `publish` and `head`.
- `packages/mcp-server/src/gpc/gate.ts` exports `unjudgedEvent`, `couldBeLoopTransition`, and `judgeTransition`, which returns `GpcJudged | null`.
- `packages/mcp-server/src/gpc/reconcile.ts` exports `compareHead` and `worstAgreement` over `GpcAgreement`.
- `packages/mcp-server/src/gpc/runtime.ts` exports `attemptSpans` and `GpcRuntime` with `start`, `stop`, `turn`, `idle`, `idleGraph`, `stats`, `refusal`, `noteStored`, `appendHistory`, `resync`, `report`, `windowReport`, `attributeEvent`, plus report and dependency types.
- `packages/mcp-server/src/gpc/settings.ts` exports `loadGpcSettings(env)` returning `GpcSettings`.
- `packages/mcp-server/src/gpc/databend.testkit.ts` exports `fakeDatabend()` returning `{fetch, rows, statements, state}`.

## Contracts

- `transitionFromPayload` returns `null` unless `action` is `loop.transition` and key, graph, node, from/to states, actor, parseable `wall_ts`, array `evidence_refs`, and numeric `seq` are present; `orderTransitions` sorts by `seq`, `wall_ts`, `key` and drops later duplicates of a key.
- `GpcNodeFolder.apply` records no steps for a refused transition and adds a `GpcRefusal` with code `unknown-state`, `state-mismatch`, `illegal-transition`, `unresolved-evidence`, `unrecordable`, or `graph-mismatch`; `landed` accepts no further transition, and a landing requires a resolved receipt ref. Kernel refusal of a planned step throws.
- `resolveEvidence` keeps only refs matching `EVENT_REF` whose looked-up event has the same `graph_id` and `action !== "loop.transition"`; `runtime.ts` converts a throwing lookup to an empty set.
- Ledger `append` serializes calls per instance, checks known ids by `SELECT id`, rejects an id already stored under another graph or appearing under two graphs in one call, and after a failed `INSERT` returns success only if a re-`SELECT` shows every fresh id stored under its own graph. `supersede` inserts a `SUPERSEDE` marker row and re-inserts records, suffixing already-known ids with the timestamp.
- Ledger `heads`/`headsAt` count non-`SUPERSEDE` rows at or after the latest `SUPERSEDE` `recorded_at` per node, take state via `arg_max(to_state, tuple(seq, at, source_key, id))`, and `headsAt` also requires `at <​= bound`; `ensure: false` skips database/table creation.
- Flow `publish` and `head` return `{ok: false, reason: "nats-not-wired"}` when the plane getter returns `null`; `head` returns `{ok: false, reason: "bad-message"}` when the last payload lacks numeric `node_seq` and string `to`.
- `judgeTransition` returns `null` for non-transitions, a `problem` result when normalization throws, when the stored payload yields no transition, or when `event.graph_id` differs from the normalized payload graph id. `couldBeLoopTransition` returns `true` on several throwing or transition-shaped paths.
- `loadGpcSettings` throws `PlaneConfigError` for an unrecognized `SUBSTRATE_GPC` value, and for `enforce` without `DATABEND_URL` and `GREPTIME_URL`; Langfuse settings yield `langfuse: null` with a `langfuseProblem` string unless host and both keys are usable.
- `compareHead` returns `unavailable`, `lagging`, `diverged`, or `agreed` from store versus history `node_seq`/`state`; `worstAgreement` picks the highest severity in order `agreed <​ unavailable <​ lagging <​ diverged`.

## Connections

- `machine.ts` depends on `createPhaseNode` and phase types from `@​continuum/kernel`.
- `ledger.ts` depends on `DatabendClient` and `escapeDatabendString` from `packages/mcp-server/src/planes/databend.ts`; `flow.ts` depends on `NatsPlane` from `packages/mcp-server/src/planes/nats.ts`.
- `gate.ts` depends on `isLoopTransition`, `normalizeEvent`, `normalizeIdentifier` from `packages/mcp-server/src/event.ts` and event types from `packages/mcp-server/src/types.ts`.
- `runtime.ts` depends on `node:crypto`, span types from `@​substrate/observability`, and on `evidence.ts`, `flow.ts`, `ledger.ts`, `machine.ts`, `reconcile.ts`, `settings.ts` in this module.
- `settings.ts` depends on `PlaneConfigError` from `packages/mcp-server/src/planes/plane-kit.ts`.
- `databend.testkit.ts` implements a fetch-shaped fake handling only `SELECT id`, `INSERT INTO`, and the `arg_max(to_state, tuple(seq, at, source_key, id))` heads shape; other statements return a `Failed` response, and `state.down` makes fetch throw.

## Review notes

- Check any change to ordering keys (`seq`, `wall_ts`, `key` in `machine.ts`; `seq, at, source_key, id` in ledger and testkit heads) against all three places together.
- Check `GpcNodeFolder` preamble and fresh-origin handling for `held` and gate-rejected first transitions, and that refused transitions still append no records.
- Check ledger id collision, duplicate-in-one-append, and failed-`INSERT` re-`SELECT` paths, and that `heads` with `ensure: false` stays read-only.
- Check `GpcRuntime.sync` publish start calculation, `publishedIds` handling, span export marking only after exporter acceptance, and once-per-process divergence alerts.
- In the shown `runtime.ts`, `resync` iterates `this.published.keys()` although the class declares `publishedIds` and no `published` field; verify this path.
- Check `report` as-of filtering, the 2-second flow-head timeout, and that `windowReport` leaves stored-history refusals in `unattributed`.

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
