<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/48)","sourcesHash":"bf4412a9706ced9cf272f50a7e6d9d664e526c18fd776a67b694d5b784cbf1d7","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts","packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts"]} -->
# packages/mcp-server/src (39/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides parity checks, phase-memory helpers, planning-document utilities, presence and programme tracking, cache preload, R2 and Railway integrations, and devnet re-anchor planning for the MCP server.

## Interface

- `packages/mcp-server/src/parity-run.ts` exports `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, and `runParity`; `runParity` validates `--part A|B`, builds config via `lightragFromEnv`, and dispatches to the part functions.
- `packages/mcp-server/src/phase-entry.ts` exports `phaseEntryFromEnv`, `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, and `summarizeSimilar`, plus window, scan, and limit constants.
- `packages/mcp-server/src/phase-retrieval.ts` exports `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, and `rankAndCap`, plus snippet and limit constants.
- `packages/mcp-server/src/plan-hint.ts` exports `hintQuery`, `shapeHint`, and `planHintFor`.
- `packages/mcp-server/src/planning-backlog.ts` exports `PlanningBacklog`, `PlanningSelectionRules`, and `PlanningSelection`; `select` returns ordered pages and refusal counts, while `stored` and `failed` update per-page history.
- `packages/mcp-server/src/planning-coedit.ts` exports `sectionSubject`, `parseSectionRef`, `parseSectionText`, and `sectionOfSubject`.
- `packages/mcp-server/src/planning-hash-store.ts` exports `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, and `bunPlanningHashStore`.
- `packages/mcp-server/src/preload.ts` exports `RepoAccess`, `requireComplete`, and `startPreloader`.
- `packages/mcp-server/src/presence.ts` exports `presenceFromEnv`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, and `PresenceBoard`.
- `packages/mcp-server/src/programme-graph.ts` exports `programmeFromEnv`, `parseMember`, `memberKey`, `foldMembers`, and `estateFrontier`.
- `packages/mcp-server/src/r2.ts` exports `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, and `r2RetentionProbe`.
- `packages/mcp-server/src/rag-retry.ts` exports `ragRetryDelay`.
- `packages/mcp-server/src/railway.ts` exports `RailwayResourceOrchestrator`, `RailwayClient`, `railwayFromEnv`, `resolveLightragHostingState`, `planningNodeCount`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`, and `RailwayRequestError`.
- `packages/mcp-server/src/reanchor-plan.ts` exports `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, and `buildReanchorEvent`.
- `packages/mcp-server/src/reanchor-plan-run.ts` exports `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, and `openRealContext`; its `import.meta.main` block calls `runReanchorPlan`, writes stdout/stderr, and sets the process exit code. No other external callers are shown in the supplied source.

## Contracts

- Invalid parity arguments return exit code `2`; a missing `LIGHTRAG_URL` or docs state file also returns `2`, a plane or mismatch failure returns `1`, and success returns `0`. `reasonCategory` returns only text matching `REASON_CATEGORY` before the first colon, otherwise `plane-unavailable`.
- `parsePhaseEntryInput`, `parsePhaseFindInput`, `parseMember`, `parseSectionRef`, and `parseSectionText` reject values outside their regexes, lengths, or integer ranges with `{ok:false, problem}` or the corresponding parse type.
- `matchSimilarNode` prefers an exact node id, then the first node with the same suffix after the last `/`. `summarizeSimilar` counts `completed` as worked and `canceled` or `duplicate` as failed.
- `snippetOf` applies `redact` before truncating to `SNIPPET_MAX`. `cardFrom` returns `null` for non-artefacts and sets `corroborated` only when `ownerOf(programme)` equals the writer. `rankAndCap` places `entry` cards before `recall` cards, filters by programme, deduplicates with a `Set`, and stops at `limit`.
- `shapeHint` drops non-finite scores, scores below `minScore`, and empty text, sorts by descending score then concept, and caps results. `planHintFor` races recall against a deadline and returns `null` on timeout, refusal, or exception.
- `PlanningBacklog.select` forgets keys no longer pending, orders by failure count then urgency, remembers gate refusals by SHA-256 of page body, and yields every 64 gated pages. A changed body resets both refusal and failure history because keys compare against the stored content hash.
- `PresenceBoard` keys entries by surface and session id, prunes expired entries on reads and writes, enforces total and per-surface caps, and filters `who` by repository, granted repositories, and file overlap.
- `foldMembers` skips rows with the wrong action, programme, or malformed member fields; a later `removed:true` row deletes the membership. `estateFrontier` aggregates ready, blocked, landed, and waiting members with counts.
- `RepoAccess.record` ignores shapes with repo, branch, or graph id over `PRELOAD_FIELD_CAP`, evicts the least recently seen repo at `PRELOAD_REPO_CAP`, and keeps at most `PRELOAD_EVENTS_PER_REPO` times. `startPreloader` returns an inert handle when disabled, skips overlapping ticks, counts compose failures, and clears its timer on `stop`.
- `loadR2Settings` returns `null` without an endpoint and throws `PlaneConfigError` when required keys are empty. `countedR2Client` counts calls by class and rethrows failures as an error containing only a validated code or `unknown`. `R2Counters` resets class A/B counts at UTC month rollover.
- `ragRetryDelay` waits `baseMs * 2^(attempt-1)` only when both values are positive.
- `writeRefusal` checks unconfigured, writes-disabled, operator-required, then approval-ref-missing, in that order. `RailwayClient` write methods apply bounds and refusal checks before sending; transport failure or HTTP 5xx after sending returns `{applied:false, outcome:"unknown"}`. `costReport` caches non-`unavailable` reports and shares one in-flight read.
- `planReanchor` only plans hours with `reset-suspected` evidence, `not-found` signature status, and a non-null observed genesis; other verdicts become skipped entries. `parseReanchorPayload` rejects unknown keys, missing fields, malformed signatures or genesis hashes, and identical previous/new signatures.

## Connections

- `packages/mcp-server/src/parity-run.ts` depends on `node:fs/promises`, `./config.ts`, `./parity-gate.ts`, `./planes/lightrag-bulk.ts`, and `./planes/lightrag.ts`.
- `packages/mcp-server/src/phase-retrieval.ts` depends on `./redact.ts` and `./repo-scope.ts`; `packages/mcp-server/src/plan-hint.ts` depends on `./anda/port.ts`.
- `packages/mcp-server/src/planning-backlog.ts` depends on `node:crypto`, `./docs-ingest.ts`, and `./planning-hash-store.ts`; `packages/mcp-server/src/planning-coedit.ts` depends on `./repo-scope.ts`.
- `packages/mcp-server/src/planning-hash-store.ts` depends on `node:crypto` and a caller-supplied SQL template tag for the Bun adapter.
- `packages/mcp-server/src/preload.ts` depends on `./brief.ts`, `./config.ts`, and `./redact.ts`; `packages/mcp-server/src/presence.ts` depends on `./types.ts`; `packages/mcp-server/src/r2.ts` depends on `zod`, `./blob-store-s3.ts`, `./ledger-period-archive.ts`, and `./planes/plane-kit.ts`.
- `packages/mcp-server/src/railway.ts` depends on `./config.ts` and `./types.ts`.
- `packages/mcp-server/src/reanchor-plan.ts` depends on `@​substrate/ledger` and `./greptime.ts`; `packages/mcp-server/src/reanchor-plan-run.ts` depends on `@​substrate/ledger`, `./anchor.ts`, `./config.ts`, `./greptime.ts`, `./reanchor-plan.ts`, and `./redact.ts`.

## Review notes

- Check changes to exit codes, refusal reasons, and `reasonCategory`, since reports expose those strings.
- Check regexes, length caps, limit bounds, and truncation points in the parse and shaping functions; several silently return `null`, an empty result, or a skipped hour.
- Check ordering rules: entry-before-recall in `rankAndCap`, failure-then-urgency in `PlanningBacklog.select`, gate order in `writeRefusal`, and exact-node before same-step in `matchSimilarNode`.
- Check that redaction still happens before truncation in `snippetOf` and that R2 and Railway error paths still reduce errors to codes or bounded, token-stripped text.
- Check timer, deadline, cache, and month-rollover behaviour in `planHintFor`, `startPreloader`, `RailwayClient.costReport`, and `R2Counters`.
- Check that `planReanchor` still requires reset-suspected evidence plus `not-found`, and that `PlanningBacklog` still keys refusal and failure state by current content hash.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/parity-run.ts`
- `packages/mcp-server/src/phase-entry.ts`
- `packages/mcp-server/src/phase-retrieval.ts`
- `packages/mcp-server/src/plan-hint.ts`
- `packages/mcp-server/src/planning-backlog.ts`
- `packages/mcp-server/src/planning-coedit.ts`
- `packages/mcp-server/src/planning-hash-store.ts`
- `packages/mcp-server/src/preload.ts`
- `packages/mcp-server/src/presence.ts`
- `packages/mcp-server/src/programme-graph.ts`
- `packages/mcp-server/src/r2.ts`
- `packages/mcp-server/src/rag-retry.ts`
- `packages/mcp-server/src/railway.ts`
- `packages/mcp-server/src/reanchor-plan-run.ts`
- `packages/mcp-server/src/reanchor-plan.ts`
