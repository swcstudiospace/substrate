<!-- openwiki:v1 {"module":"packages/mcp-server/src/insights (2/2)","sourcesHash":"84291c19d5bfac65d4a707007140e3dc1dddd76dab2b7a768d59955469388df1","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/insights/sources.ts","packages/mcp-server/src/insights/testkit.ts","packages/mcp-server/src/insights/types.ts"]} -->
# packages/mcp-server/src/insights (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the typed data ports that insights read through, their adapter over the Substrate service, and the shared result and test-helper types for the insight framework.

## Interface

`packages/mcp-server/src/insights/types.ts` exports `Loaded<​T>` (`{ ok: true, data, partial? } | { ok: false, reason }`), `InsightState`, `Cell`, `Row`, `InsightOutput`, `InsightArgs`, `InsightContext`, `InsightAuthority` (`"surface" | "operator"`), `Insight` (`id`, `title`, `sources`, `requires`, `run(ctx, args)`), and `RecentMemoryReceipt`. `InsightContext` carries `sources: InsightSources` and `now: number`.

`packages/mcp-server/src/insights/sources.ts` exports `SOURCE_TIMEOUT_MS` (5000), `InsightCaller` (`surface: Surface | null`, `isOperator`), `settle`, `namesRef`, and `substrateSources(host, caller, deadline?)`, which returns an `InsightSources`. It also exports the fact shapes consumed by insights, including `GraphRef`, `LoopFacts`, `HandoffFacts`, `SteeringTrail`, `CourtCaseFacts`, `OpenQuestion`, `LessonFacts`, `SkillFacts`, `LendFacts`, `EventWindow`, `EventFacts`, `NodeFacts`, `GraphNodes`, `CrewPhaseFacts`, `ProgrammeFacts`, `PhaseHistory`, `WorktreeFacts`, `LiveSessions`, `ObservatoryFacts`, `DriftFacts`, `DeadLetterFacts`, `CrossRepoFacts`, `MemoryFacts`, `CorpusGapFacts`, `DocsDatasetFacts`, `ForgetPlanFacts`, `BriefComposition`, `ConsumerLagFacts`, `PlaneFacts`, `WarehouseFacts`, `RetentionFacts`, `LedgerJobFacts`, `ScaleFacts`, `DenialFacts`, `FlagFacts`, `GoldenRowFacts`, and `EmbeddingPlaneFacts`. `InsightSources` lists about fifty ports, from `repoRefusal`, `graphs`, `loopHealth`, `verdicts`, `events`, and `graphNodes` to the operator-only group (`deadLetters` through `embeddingPlanes`). `InsightHost` is a `Pick<​Substrate, …>` of the service methods the adapter calls.

`packages/mcp-server/src/insights/testkit.ts` exports `ok`, `gone`, `fakeSources(overrides)`, `NOW` (2026-03-01T12:00:00Z), `run(id, overrides, args, deps)`, which calls `runInsight` from `packages/mcp-server/src/insights/registry.ts` as an operator over fake sources, and `node(fields)` for building `VerdictNode` fixtures.

## Contracts

Every port returns `Loaded<​T>`; failures are values, not throws, at this layer. `settle` races a read against `timeoutMs` (default `SOURCE_TIMEOUT_MS`), combines the timeout signal with an optional caller `deadline` via `AbortSignal.any`, returns `{ ok: false, reason: "timeout" }` on abort or timeout, and otherwise redacts a thrown message and truncates it to 120 characters as the `reason`. `substrateSources` wraps reads in `bounded`, which returns `timeout` immediately if `deadline` is already aborted. Operator ports return `operator-required` without reading when `caller.isOperator` is false. Reply-based ports go through `fromReply`: non-200 yields the body's `error`/`reason` string or `status-<​n>`, and a schema mismatch yields `unreadable-reply`. Several ports check a scoped refusal first and return `repo-not-granted` without the main read (`handoffs`, `handoffAcks`, `graphNodes`, `docsFreshness`, `brief`, and per-graph filtering in `sessionNodeEvents`); `courtCases` maps a `repo:` or `graph:` memory scope onto the matching refusal check, and `memoryTrail` only attributes an entry whose subject or text `namesRef` matches as a whole token. Limits are clamped by `bounds` to `1..500` by default (50 for `crossRepoOperations`). Truncation and degradation surface as `partial` strings (for example `window-full`, `list-truncated`, `registry-degraded`) rather than failures. `factsOf` copies only named event fields, taking `outcome` from payload `outcome` then `status`, and keeps payload numbers only when finite. `flagFacts` reports only whether each environment variable is set, plus `SUBSTRATE_` variables with no registry row as `registered: false`.

## Connections

`packages/mcp-server/src/insights/sources.ts` imports `z` from `zod`, `FLAGS` and `unregisteredSettings` from `../flag-registry.ts`, `canonicalMemoryScope` from `../memory-scope.ts`, `redact` from `../redact.ts`, `MESSAGE_QUEUED_ACTION` from `../steering-messaging.ts`, and types from `../service.ts`, `../types.ts`, `../diff-risk.ts`, `../failure-modes.ts`, `../gate-precedent.ts`, `../slo-forecast.ts`, and `../verdict-graph.ts`. `packages/mcp-server/src/insights/types.ts` imports `InsightSources` from `./sources.ts`, forming a type-only cycle. `packages/mcp-server/src/insights/testkit.ts` imports `runInsight` and `InsightRunDeps` from `./registry.ts`. The adapter reads `process.env` only inside `flags`, and uses `Buffer.byteLength` to size brief sections.

## Review notes

When adding or changing a port, update `InsightSources`, the `substrateSources` implementation, the `InsightHost` pick list, and `fakeSources` together, since `fakeSources` must satisfy the full interface. Check that refusal and `stop.throwIfAborted()` checks still precede each follow-on read in multi-step ports, and that new sequential reads consult the abort signal between steps. Verify any new reply schema against the actual service body, because `fromReply` collapses all mismatches into `unreadable-reply`. Confirm `partial` is propagated or deliberately dropped when mapping results. For `namesRef`, test token boundaries such as `F-1` against `F-10` and `F-1.2`. For `flags`, confirm no environment value, as opposed to presence, reaches the output.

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
