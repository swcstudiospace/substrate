<!-- openwiki:v1 {"module":"packages/mcp-server/src/insights (2/2)","sourcesHash":"6943399ac10606e366d443687b94bf90c636991fd230e7db9e40bb8788a20d91","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/insights/sources.ts","packages/mcp-server/src/insights/testkit.ts","packages/mcp-server/src/insights/types.ts"]} -->
# packages/mcp-server/src/insights (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the typed data ports insights read through, their adapter over the Substrate service, and test fakes for running insights without that service.

## Interface

In `packages/mcp-server/src/insights/sources.ts`, `SOURCE_TIMEOUT_MS` is `5_000`, `InsightSources` is the port interface whose methods return `Promise<​Loaded<​T>>`, and `InsightHost` is a `Pick<​Substrate, …>` listing the service methods the adapter may call. `InsightCaller` carries `surface` and `isOperator`; the remaining exported interfaces (`GraphRef`, `LoopFacts`, `EventWindow`, `EventFacts`, `NodeFacts`, `GraphNodes`, `CrewPhaseFacts`, `ProgrammeFacts`, `DriftFacts`, `FlagFacts`, and the other `*Facts` types) are the per-port result shapes. `settle`, `namesRef`, and `substrateSources(host, caller, deadline?)` are the exported functions; `substrateSources` returns the `InsightSources` implementation.

In `packages/mcp-server/src/insights/types.ts`, the exported types are `Loaded<​T>` (`{ ok: true; data; partial? } | { ok: false; reason }`), `InsightState`, `Cell`, `Row`, `InsightOutput`, `InsightArgs`, `InsightContext`, `InsightAuthority`, `Insight`, and `RecentMemoryReceipt`.

In `packages/mcp-server/src/insights/testkit.ts`, `ok` and `gone` build resolved `Loaded` values, `fakeSources(overrides)` returns a full `InsightSources`, `NOW` is a fixed timestamp, `run(id, overrides, args, deps)` calls `runInsight` from `./registry.ts` with an operator caller on surface `omp`, and `node(fields)` builds a `VerdictNode` with defaults.

## Contracts

`settle` races the read against `timeoutMs`; on timeout it aborts its internal controller and resolves `{ ok: false, reason: "timeout" }`, and a thrown value becomes `timeout` if the combined signal is aborted, otherwise the redacted message truncated to 120 characters. It clears its timer in `finally`; the race does not itself cancel the underlying read, but the `stop` signal passed to the read combines the deadline and the timeout signal. In `substrateSources`, every port is wrapped by `bounded`, which returns `timeout` immediately when `deadline` is already aborted, and operator-only ports (`deadLetters`, `forgetPlan`, `memoryReceipts`, `outboxLag`, `planes`, `warehouse`, `retentionPlan`, `ledgerJobs`, `scaleSuggestion`, `denials`, `tokenInventory`, `flags`, `goldenSet`, `embeddingPlanes`) return `operator-required` when `caller.isOperator` is false.

Replies validated with zod through `fromReply` return `unreadable-reply` on parse failure and the reply's `error`/`reason` string or `status-<​n>` on a non-200 status. `repoRefusal` maps any non-null `scopedRepoRefusal` result to `repo-not-granted`; `handoffs`, `handoffAcks`, `graphNodes`, `docsFreshness`, and `brief` check a scoped refusal before reading and call `stop.throwIfAborted()` between the check and the read, while `sessionNodeEvents` caches one refusal decision per `graph_id`. Row limits pass through `bounds`, clamped to at least 1 and at most 500 by default (50 for `crossRepoOperations`). Truncation or degradation from a host result is surfaced as `partial` strings such as `window-full`, `list-truncated`, or `registry-degraded` rather than dropped. `factsOf` keeps only string payload fields and finite numbers, deriving `outcome` from `outcome` then `status`; `flagFacts` records only whether each environment variable is set, plus rows for unregistered `SUBSTRATE_` variables. `namesRef` matches a ref only as a whole token, excluding matches followed by word characters, `-`, or `./:#` sequences.

## Connections

`packages/mcp-server/src/insights/sources.ts` depends on `zod` for reply schemas, on `Substrate` and `EventQueryInput`/`EventQueryResult` from the service layer, and on `FLAGS`/`unregisteredSettings`, `canonicalMemoryScope`, `redact`, and `MESSAGE_QUEUED_ACTION`, plus types from `diff-risk.ts`, `failure-modes.ts`, `gate-precedent.ts`, `slo-forecast.ts`, `verdict-graph.ts`, and `types.ts`. `packages/mcp-server/src/insights/types.ts` imports only the `InsightSources` type. `packages/mcp-server/src/insights/testkit.ts` imports `runInsight` and `InsightRunDeps` from `./registry.ts` and `VerdictNode` from `../verdict-graph.ts`.

## Review notes

When adding a port, add it to `InsightSources`, to the `InsightHost` pick if it needs a new service method, and to `fakeSources` in `packages/mcp-server/src/insights/testkit.ts`, since the fake must satisfy the full interface. Check that grant checks happen before the read they guard and that `stop.throwIfAborted()` separates multi-step reads. Check that new limits go through `bounds`, that host truncation/degradation flags are propagated as `partial`, and that new reply shapes get a zod schema so failures surface as `unreadable-reply`. Check that operator-only ports are wrapped in `operator` and that thrown errors still pass through `settle` rather than escaping as exceptions.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/admission.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/features/insights/ports.ts`
- `packages/mcp-server/src/dataplane/features/insights/testkit.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/observe.ts`
- `packages/mcp-server/src/route-policy.ts`
- `packages/mcp-server/src/server.ts`

## Files

- `packages/mcp-server/src/insights/sources.ts`
- `packages/mcp-server/src/insights/testkit.ts`
- `packages/mcp-server/src/insights/types.ts`
