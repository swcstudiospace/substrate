<!-- openwiki:v1 {"module":"packages/mcp-server/src/gpc","sourcesHash":"3b3b63b6cde316bc178603618d5e7112777dc8607cba7de986ef746334268c00","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/gpc/databend.testkit.ts","packages/mcp-server/src/gpc/evidence.ts","packages/mcp-server/src/gpc/flow.ts","packages/mcp-server/src/gpc/gate.ts","packages/mcp-server/src/gpc/ledger.ts","packages/mcp-server/src/gpc/machine.ts","packages/mcp-server/src/gpc/reconcile.ts","packages/mcp-server/src/gpc/runtime.ts","packages/mcp-server/src/gpc/settings.ts"]} -->
# packages/mcp-server/src/gpc

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module folds stored `loop.transition` events through a kernel phase machine and keeps Databend and NATS copies aligned with that fold.

## Interface

- `packages/mcp-server/src/gpc/machine.ts` exports `GPC_STATE_MAP`, `GpcTransition`, `GpcRecord`, `GpcRefusal`/`GpcRefusalCode`, `GpcNodeFold`, `transitionFromPayload`, `orderTransitions`, `evidenceCandidates`, `GpcNodeFolder`, `foldNode`, and `foldGraph`. `packages/mcp-server/src/gpc/runtime.ts` calls `foldGraph`, `GpcNodeFolder`, `orderTransitions`, and `evidenceCandidates`.
- `packages/mcp-server/src/gpc/evidence.ts` exports `EVENT_REF`, `ReceiptEvent`, and `resolveEvidence`; `machine.ts` imports `EVENT_REF` and `runtime.ts` calls `resolveEvidence`.
- `packages/mcp-server/src/gpc/ledger.ts` exports `GPC_LEDGER_TABLE`, `GpcHead`, `GpcStoreAnswer<​T>`, `GpcLedger` (`ensure`/`append`/`supersede`/`heads`), and `createGpcLedger`.
- `packages/mcp-server/src/gpc/flow.ts` exports `GPC_SUBJECT_PREFIX`, `gpcSubject`, `GpcFlow` (`publish`/`head`), and `createGpcFlow`. `runtime.ts` consumes both stores through injected `GpcLedger` and `GpcFlow | null`.
- `packages/mcp-server/src/gpc/gate.ts` exports `GpcJudged`, `unjudgedEvent`, `couldBeLoopTransition`, and `judgeTransition`. No caller appears in the provided sources.
- `packages/mcp-server/src/gpc/reconcile.ts` exports `GpcAgreement`, `GpcStoreReading`, `compareHead`, and `worstAgreement`, called by `runtime.ts`.
- `packages/mcp-server/src/gpc/runtime.ts` exports `GpcHistory`, `GpcRuntimeDeps`, `GpcRefused`, `GpcNodeReport`, `GpcReport`, `attemptSpans`, and `GpcRuntime` with `start`/`stop`/`turn`/`idle`/`idleGraph`/`stats`/`refusal`/`noteStored`/`appendHistory`/`resync`/`report`.
- `packages/mcp-server/src/gpc/settings.ts` exports `GpcMode`, `GpcSettings`, and `loadGpcSettings`. No caller appears in the provided sources.
- `packages/mcp-server/src/gpc/databend.testkit.ts` exports `fakeDatabend`, returning `{ fetch, rows, statements, state }`.

## Contracts

- `transitionFromPayload` returns non-null only for `action === "loop.transition"` with non-empty `idempotency_key`, `graph_id`, `node_id`, `from_state`, `to_state`, `actor`, parseable `wall_ts`, array `evidence_refs`, and numeric `seq`.
- `orderTransitions` sorts by `seq`, `wall_ts`, then `key`, and drops later duplicates of a `key`.
- `GpcNodeFolder.apply` emits refusal codes `unknown-state`, `state-mismatch`, `illegal-transition`, `unresolved-evidence`, `unrecordable`, and `graph-mismatch` via its planning path; refused transitions add no records. Landing requires current kernel state `active` and a resolved receipt; `landed` rejects further transitions. A kernel `send` returning null throws.
- `resolveEvidence` keeps only refs matched by `EVENT_REF` whose looked-up event has the same `graph_id` and `action !== "loop.transition"`. Lookup exceptions in `GpcRuntime.resolve` yield an empty set.
- `judgeTransition` returns null for non-transitions, otherwise judges the `normalizeEvent` output, returning a `problem` string for normalization failure, unreadable transition, or payload/`graph_id` mismatch.
- `createGpcLedger` serializes `append`/`supersede` per instance, checks known ids by id alone, errors on cross-graph id collisions, and retries a failed insert by re-selecting. `heads` uses `count(*)` and `arg_max(to_state, tuple(seq, at, source_key, id))`, excluding `SUPERSEDE` rows before their cut. `heads(..., { ensure: false })` skips creation.
- `createGpcFlow` returns `{ ok: false, reason: "nats-not-wired" }` when the plane callback returns null, propagates publish/head failures, and returns `bad-message` when the last payload lacks numeric `node_seq` and string `to`.
- `compareHead` maps store readings to `agreed`/`lagging`/`diverged`/`unavailable`; `worstAgreement` orders them `agreed <​ unavailable <​ lagging <​ diverged`.
- `GpcRuntime.refusal` refuses on ledger failure, unreadable or truncated history, or the first candidate producing a new refusal. `sync` appends all fold records, publishes from the earliest unconfirmed record, alerts once per node/store on divergence, and marks graphs failed for retry. `report` performs no appends, publishes, or alerts and reads ledger heads with `ensure: false`.
- `loadGpcSettings` throws `PlaneConfigError` for unknown `SUBSTRATE_GPC` values and for `enforce` without `DATABEND_URL` and `GREPTIME_URL`; incomplete or non-https/non-loopback Langfuse configuration yields `langfuse: null` with a problem string.

## Connections

- `packages/mcp-server/src/gpc/machine.ts` depends on `@​continuum/kernel` (`createPhaseNode`, `PhaseEvent`, `PhaseNode`, `PhaseState`).
- `packages/mcp-server/src/gpc/gate.ts` depends on `../event.ts` and `../types.ts`; `packages/mcp-server/src/gpc/ledger.ts` and `packages/mcp-server/src/gpc/flow.ts` depend on `../planes/databend.ts` and `../planes/nats.ts` respectively.
- `packages/mcp-server/src/gpc/runtime.ts` depends on `node:crypto`, `@​substrate/observability`, and injected `history`, `receiptEvents`, `ledger`, `flow`, `exportSpans`, `log`, and `alert` callbacks. `packages/mcp-server/src/gpc/settings.ts` depends on `../planes/plane-kit.ts`.
- `packages/mcp-server/src/gpc/databend.testkit.ts` pattern-matches `SELECT id`, `INSERT INTO`, and the `arg_max(...)` heads query, returning empty results otherwise and throwing when `state.down` is set.

## Review notes

- Check changes to `GPC_STATE_MAP`, `BLOCKING`/`REJECTING`, `plan`, and `preamble` together; they jointly determine kernel edges, `origin`, and resume behaviour.
- Check any change to record id (`<​key>#<​step>`), ordering keys, or ledger `heads` ordering against `runtime.ts` publish/export deduplication by record id and span id.
- Check SQL string construction in `ledger.ts` (`literal`, `escapeDatabendString`, database-name regex) and subject encoding in `gpcSubject` for injection or token-boundary regressions.
- Check `couldBeLoopTransition` and `judgeTransition` for fail-closed behaviour on malformed, clone-failing, or normalization-altered inputs.
- Check `GpcRuntime.sync` ordering: ledger append precedes span export marking and flow publish, and divergence paths must not rewrite either store.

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
