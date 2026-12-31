<!-- openwiki:v1 {"module":"packages/mcp-server/src/gpc","sourcesHash":"7581430ffdff13919fbd5ec5e1979e7c382115d24f41493f0dc84d17040af69b","sourceSha":"a20810ac2abc4721bb9a1fc55bf84c72b81a6de9","sources":["packages/mcp-server/src/gpc/databend.testkit.ts","packages/mcp-server/src/gpc/evidence.ts","packages/mcp-server/src/gpc/flow.ts","packages/mcp-server/src/gpc/gate.ts","packages/mcp-server/src/gpc/ledger.ts","packages/mcp-server/src/gpc/machine.ts","packages/mcp-server/src/gpc/reconcile.ts","packages/mcp-server/src/gpc/runtime.ts","packages/mcp-server/src/gpc/settings.ts"]} -->
# packages/mcp-server/src/gpc

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module folds stored `loop.transition` events through a kernel phase machine and keeps the resulting heads in agreement across the event history, a Databend ledger, and a JetStream flow.

## Interface

- `packages/mcp-server/src/gpc/machine.ts` exports `GPC_STATE_MAP`, `GpcTransition`, `GpcRecord`, `GpcRefusal`, `transitionFromPayload`, `orderTransitions`, `evidenceCandidates`, `GpcNodeFolder`, `foldNode`, and `foldGraph`; `packages/mcp-server/src/gpc/runtime.ts` calls the folder and fold functions, and `packages/mcp-server/src/gpc/gate.ts` calls `transitionFromPayload`.
- `packages/mcp-server/src/gpc/evidence.ts` exports `EVENT_REF`, `ReceiptEvent`, and `resolveEvidence`, called by `packages/mcp-server/src/gpc/runtime.ts`; `packages/mcp-server/src/gpc/machine.ts` also uses `EVENT_REF` to detect malformed landing receipts.
- `packages/mcp-server/src/gpc/ledger.ts` exports `GPC_LEDGER_TABLE`, `GpcHead`, `GpcStoreAnswer`, `GpcLedger`, and `createGpcLedger`; `packages/mcp-server/src/gpc/flow.ts` exports `GPC_SUBJECT_PREFIX`, `gpcSubject`, `GpcFlow`, and `createGpcFlow`. Both interfaces are consumed via `GpcRuntimeDeps` in `packages/mcp-server/src/gpc/runtime.ts`.
- `packages/mcp-server/src/gpc/gate.ts` exports `GpcJudged`, `unjudgedEvent`, `couldBeLoopTransition`, and `judgeTransition`. No caller of these is shown in the given sources.
- `packages/mcp-server/src/gpc/reconcile.ts` exports `GpcAgreement`, `GpcStoreReading`, `compareHead`, and `worstAgreement`, called by `GpcRuntime.report`, `sync`, and `windowReport`.
- `packages/mcp-server/src/gpc/runtime.ts` exports `GpcHistory`, `GpcRuntimeDeps`, `GpcRefused`, `GpcNodeReport`, `GpcReport`, `GpcWindowReport`, `GpcAttribution`, `attemptSpans`, and `GpcRuntime` with `start`, `stop`, `turn`, `idle`, `idleGraph`, `stats`, `refusal`, `noteStored`, `appendHistory`, `resync`, `report`, `windowReport`, and `attributeEvent`.
- `packages/mcp-server/src/gpc/settings.ts` exports `GpcMode`, `GpcSettings`, and `loadGpcSettings`. `packages/mcp-server/src/gpc/databend.testkit.ts` exports `fakeDatabend`, returning `{ fetch, rows, statements, state }`; no caller is shown.

## Contracts

- `transitionFromPayload` returns `null` unless the payload is a non-array object with `action === "loop.transition"`, non-empty text `idempotency_key`, `graph_id`, `node_id`, `from_state`, `to_state`, `actor`, a parseable `wall_ts` (number or date string, converted to ISO), an array `evidence_refs`, and numeric `seq`. `orderTransitions` sorts by `seq`, then `wall_ts`, then `key`, and drops later duplicates of a `key`.
- `GpcNodeFolder.apply` refuses with `unknown-state` when either state is absent from `GPC_STATE_MAP`, and with `state-mismatch` when the mapped `from_state` differs from the node's current state (for a fresh node, the transition's own `from_state`, except a fresh `landed` start is treated as `proposed`). Refused transitions add no records. `plan` refuses `landed` as a source, refuses landing from any state except `active`, and refuses `unresolved-evidence` when no cited ref is in the resolved set; `active` to `proposed` and `gated` to `proposed` are also `illegal-transition`. A kernel `send` returning `null` for a planned step throws.
- `resolveEvidence` ignores refs not matching `EVENT_REF`, performs no lookup when no valid ref exists, and returns only refs whose looked-up event has the requested `graph_id`, an `action` other than `loop.transition`, and an id among those requested. It does not catch lookup rejection; `GpcRuntime.resolve` catches and returns an empty set.
- `judgeTransition` returns `null` when `isLoopTransition` is false. Otherwise a `normalizeEvent` throw or a null `transitionFromPayload` yields a `problem` result, as does a `graph_id` that is not the normalized payload graph. `couldBeLoopTransition` returns `true` on several throw paths and when the payload action contains `transition` or the payload has non-empty `node_id`, `from_state`, `to_state`, and `idempotency_key` with no contradicting action.
- `createGpcLedger` falls back to database `substrate_warehouse` unless the name matches `/^[A-Za-z_][A-Za-z0-9_]*$/`. `append` and `supersede` are serialized through one promise chain per instance. `append` returns `[]` for empty input, selects known ids unfiltered by graph, fails when an id is already stored under another graph or appears under two graphs in one batch, skips same-graph duplicates, and after a failed insert returns success with `[]` only if a re-select shows every fresh id stored under its own graph. `supersede` inserts a `SUPERSEDE` marker row plus all records, re-keying already-known records as `<​id>~<​recorded_at>`. `heads`/`headsAt` with `ensure: false` skip `ensure()`; otherwise they run it first.
- `createGpcFlow` returns `{ ok: false, reason: "nats-not-wired" }` when the plane getter returns `null`, propagates the first publish failure reason, and returns `bad-message` when the last subject message does not parse to an object with numeric `node_seq` and string `to`. `gpcSubject` base64url-encodes both ids.
- `compareHead` maps a null store to `agreed` only when `history.node_seq === 0`, else `lagging`; lower store seq is `lagging`; higher seq or a different state at any seq is `diverged`. `worstAgreement` ranks `diverged` above `lagging` above `unavailable` above `agreed`.
- `GpcRuntime.refusal` checks ledger heads before reading history and refuses `ledger-unavailable`, `history-unreadable`, or `history-truncated` at index 0; replays of stored keys are skipped. `report` reads the ledger with `ensure: false`, bounds each flow head read with a 2-second race, and in as-of mode filters transitions to `wall_ts <​= at`, uses `headsAt`, and forces the flow leg to `unavailable`. `windowReport` counts history refusals only in `unattributed`, never inside a window.
- `loadGpcSettings` throws `PlaneConfigError` for a `SUBSTRATE_GPC` value other than unset/`off`/`shadow`/`enforce`, and for `enforce` without both `DATABEND_URL` and `GREPTIME_URL`. Langfuse is null with a `langfuseProblem` unless all three `LANGFUSE_*` values are set, the host parses as a URL, and it is `https:` or `http:` on a loopback hostname.
- `fakeDatabend` throws `connection refused` when `state.down` is set, records every SQL string, answers only `CREATE `/`ALTER ` prefixes, `SELECT id`, `INSERT INTO`, and queries containing `arg_max(to_state, tuple(seq, at, source_key, id))`, and returns a `Failed` response with code 1005 for anything else.

## Connections

- Kernel: `createPhaseNode` and the `PhaseEvent`/`PhaseNode`/`PhaseState` types from `@​continuum/kernel` in `packages/mcp-server/src/gpc/machine.ts`.
- Host modules: `isLoopTransition`, `normalizeEvent`, `normalizeIdentifier`, `EventInput`, and `SubstrateEvent` from `../event.ts` and `../types.ts` in `packages/mcp-server/src/gpc/gate.ts`; `NatsPlane` from `../planes/nats.ts` in `packages/mcp-server/src/gpc/flow.ts`; `DatabendClient` and `escapeDatabendString` from `../planes/databend.ts` in `packages/mcp-server/src/gpc/ledger.ts`; `PlaneConfigError` from `../planes/plane-kit.ts` in `packages/mcp-server/src/gpc/settings.ts`.
- Observability and platform: `SPAN_KIND`, `SPAN_STATUS`, `ExportResult`, and `SpanRecord` from `@​substrate/observability`, and `createHash` from `node:crypto`, in `packages/mcp-server/src/gpc/runtime.ts`. All other cross-file dependencies are between the `gpc` files listed above.

## Review notes

- Check any change to `GPC_STATE_MAP`, `BLOCKING`, or `REJECTING` against every `plan` and `preamble` branch, including the review-rework and `gaps_found` scope-reset paths and hold-origin handling for fresh nodes.
- Check changes to ledger SQL string construction, since values are interpolated via `literal`/`escapeDatabendString` and table/database names are interpolated directly; verify the `SUPERSEDE` cut, the `arg_max` tuple ordering, and the fake's matching query shapes in `packages/mcp-server/src/gpc/databend.testkit.ts` still align.
- Check the append serialization chain and cross-graph id collision paths before altering `appendNow`, and the flow publish start-index and `publishedIds` logic in `sync` before altering either, since both govern which records are re-offered.
- Check that `report` and `windowReport` remain read-only (`ensure: false`, no append/publish/alert) and that refusal attribution in `refusal` still distinguishes a candidate's own refusal from one invalidating a stored transition.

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
