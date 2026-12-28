<!-- openwiki:v1 {"module":"packages/mcp-server/src/insights (2/2)","sourcesHash":"a0bd7b1531c284597b08b522cb670af2482b1c96b8edf9a82c90002296e52052","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/insights/sources.ts","packages/mcp-server/src/insights/testkit.ts","packages/mcp-server/src/insights/types.ts"]} -->
# packages/mcp-server/src/insights (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the typed data ports, result shapes, and test fakes through which insights read Substrate data without querying stores directly.

## Interface

In `packages/mcp-server/src/insights/types.ts`, `Loaded<​T>` is `{ ok: true; data: T; partial?: string } | { ok: false; reason: string }`, `InsightContext` carries `InsightSources` and `now`, `InsightArgs` has optional `repo`, `scope`, `ref`, `graph_id`, `pr_url` and required `limit`, and `Insight` has `id`, `title`, `sources`, `requires` (`"surface" | "operator"`), and `run(ctx, args)`. It also exports `InsightState`, `Cell`, `Row`, `InsightOutput`, `InsightAuthority`, and `RecentMemoryReceipt`.

In `packages/mcp-server/src/insights/sources.ts`, exports are `SOURCE_TIMEOUT_MS` (`5_000`), `InsightCaller`, `InsightSources`, `InsightHost`, `settle`, `namesRef`, `substrateSources`, and fact types including `GraphRef`, `LoopFacts`, `EventWindow`, `EventFacts`, `GraphNodes`, `CrewPhaseFacts`, `ProgrammeFacts`, `WorktreeFacts`, `LiveSessions`, `DriftFacts`, `MemoryFacts`, `PlaneFacts`, `FlagFacts`, and `EmbeddingPlaneFacts`. `InsightSources` is the port surface consumed via `InsightContext`; its methods cover graphs, loops, verdicts, events, memory, worktrees, sessions, and operator-only reads such as `deadLetters`, `planes`, `denials`, `flags`, and `embeddingPlanes`. `substrateSources(host, caller, deadline?)` builds an `InsightSources` from an `InsightHost`, which is a `Pick` of named `Substrate` methods. `settle(read, timeoutMs?, deadline?)` runs one read and returns a `Loaded<​T>`; `namesRef(text, ref)` tests whole-token reference naming and is used by `memoryTrail`.

In `packages/mcp-server/src/insights/testkit.ts`, `ok`, `gone`, `fakeSources`, `run`, `NOW`, and `node` support tests: `fakeSources` returns empty or `gone(...)` defaults per port with overrides spread last, and `run` calls `runInsight` as surface `"omp"` with `isOperator: true` at fixed `NOW`.

## Contracts

`settle` races the read against a timer; timeout returns `{ ok: false, reason: "timeout" }`, a throw when `stop.aborted` also returns `"timeout"`, and other throws return `redact(message).slice(0, 120)`. `substrateSources` returns `"timeout"` without starting a read if `deadline` is already aborted. Operator ports return `{ ok: false, reason: "operator-required" }` when `caller.isOperator` is false. `fromReply` returns `body.error ?? body.reason` or `` `status-${status}` `` for non-200 replies, and `"unreadable-reply"` when the zod schema fails. `bounds` clamps limits to `1..500` by default, with `crossRepoOperations` clamped to `50`. Truncation or degradation is surfaced as `partial` values such as `"window-full"`, `"list-truncated"`, `"members-truncated"`, and `"registry-degraded"` on otherwise `ok` results. `repoRefusal` maps any non-null host refusal to `"repo-not-granted"` and is not wrapped by `bounded`.

## Connections

`packages/mcp-server/src/insights/sources.ts` depends on `zod` schemas for reply validation, `Substrate` and `EventQueryInput`/`EventQueryResult` types, `redact`, `FLAGS` and `unregisteredSettings` from the flag registry, `canonicalMemoryScope`, `MESSAGE_QUEUED_ACTION`, and domain types from `../diff-risk.ts`, `../failure-modes.ts`, `../gate-precedent.ts`, `../slo-forecast.ts`, `../verdict-graph.ts`, and `../types.ts`. `packages/mcp-server/src/insights/testkit.ts` depends on `runInsight` and `InsightRunDeps` from `./registry.ts`, which is not shown here.

## Review notes

When a port changes, check that grant checks happen before the data read where the port does so today (`handoffs`, `graphNodes`, `docsFreshness`, `brief`), and note ports that filter after reading (`sessionNodeEvents`, `steeringTrail`, `memoryTrail`). Check multi-step ports for `stop.throwIfAborted()` between awaits, since only some ports check it. Adding an `InsightSources` method requires a matching implementation in `substrateSources` and in `fakeSources`. For `flags`, verify only environment presence is read (`env[name] !== undefined`), not values. For `namesRef`, test boundary cases around suffixes and separators, since the regex uses lookbehind/lookahead guards.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/admission.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/observe.ts`
- `packages/mcp-server/src/route-policy.ts`
- `packages/mcp-server/src/server.ts`

## Files

- `packages/mcp-server/src/insights/sources.ts`
- `packages/mcp-server/src/insights/testkit.ts`
- `packages/mcp-server/src/insights/types.ts`
