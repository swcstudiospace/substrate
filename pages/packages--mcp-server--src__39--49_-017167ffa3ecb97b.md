<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/49)","sourcesHash":"02c9f25aff5be8ea8895df23ccad434a821c7bb2716f62689f22f1b28f974581","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts","packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts"]} -->
# packages/mcp-server/src (39/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides parity checks, phase-memory helpers, planning-document handling, presence/programme state, cache preload, R2 and Railway adapters, and devnet re-anchor planning.

## Interface

- `packages/mcp-server/src/parity-run.ts`: `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, `runParity`; types `Part`, `ParityOutcome`, `ParityDeps`. `runParity` dispatches to `runPartA`/`runPartB`.
- `packages/mcp-server/src/phase-entry.ts`: `phaseEntryFromEnv`, `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, `summarizeSimilar`; constants `PHASE_ENTRY_WINDOW_MS`, `PHASE_ENTRY_SCAN`, `PHASE_ENTRY_LIMIT_DEFAULT`, `PHASE_ENTRY_LIMIT_MAX`.
- `packages/mcp-server/src/phase-retrieval.ts`: `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, `rankAndCap`; constants `SNIPPET_MAX`, `FIND_LIMIT_DEFAULT`, `FIND_LIMIT_MAX`.
- `packages/mcp-server/src/plan-hint.ts`: `hintQuery`, `shapeHint`, `planHintFor`; constants `PLAN_HINT_DEADLINE_MS`, `PLAN_HINT_MAX_HITS`, `PLAN_HINT_MAX_TEXT`.
- `packages/mcp-server/src/planning-backlog.ts`: `PlanningBacklog.select/stored/failed`, types `PlanningSelectionRules`, `PlanningSelection`.
- `packages/mcp-server/src/planning-coedit.ts`: `sectionSubject`, `parseSectionRef`, `parseSectionText`, `sectionOfSubject`; constants `PLANNING_DOC_PREFIX`, `PLANNING_SECTION_MAX_CHARS`, `PLANNING_LIST_MAX_PAGES`.
- `packages/mcp-server/src/planning-hash-store.ts`: `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, `bunPlanningHashStore`, interface `PlanningHashStore`; constant `PLANNING_HASH_MAX_ROWS`.
- `packages/mcp-server/src/preload.ts`: `RepoAccess.record/topRepos/size`, `requireComplete`, `startPreloader`; preload constants.
- `packages/mcp-server/src/presence.ts`: `presenceFromEnv`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, `PresenceBoard.publish/clear/who`.
- `packages/mcp-server/src/programme-graph.ts`: `programmeFromEnv`, `parseMember`, `foldMembers`, `estateFrontier`, `memberKey`; programme constants.
- `packages/mcp-server/src/r2.ts`: `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, `r2RetentionProbe`.
- `packages/mcp-server/src/rag-retry.ts`: `ragRetryDelay`.
- `packages/mcp-server/src/railway.ts`: `RailwayResourceOrchestrator`, `RailwayClient`, `railwayFromEnv`, `planningNodeCount`, `resolveLightragHostingState`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`, `RailwayRequestError`.
- `packages/mcp-server/src/reanchor-plan.ts`: `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, `ReanchorEventError`.
- `packages/mcp-server/src/reanchor-plan-run.ts`: `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, `openRealContext`, `ReanchorUsageError`; its `import.meta.main` block calls `runReanchorPlan`.

## Contracts

- Parsers reject malformed input as `{ok:false, problem}` or a thrown usage/event error: `parsePartArgs` accepts only `--part A|B`; `parsePhaseEntryInput` and `parseMember` enforce ID regexes and limits; `parsePhaseFindInput` requires 3–500 character queries; `parseReanchorArgs` rejects duplicate, unknown, positional, and `=`-style flags.
- `packages/mcp-server/src/parity-run.ts` returns exit codes `0|1|2`; missing configuration and unreadable state yield `2`, plane/comparator failure yields `1`. `reasonCategory` returns only a matched category head or `plane-unavailable`.
- `packages/mcp-server/src/phase-entry.ts`: `matchSimilarNode` prefers exact node ID over suffix match; `summarizeSimilar` groups only `completed` as worked and `canceled`/`duplicate` as failed.
- `packages/mcp-server/src/phase-retrieval.ts`: `cardFrom` returns `null` for non-artefacts; `snippetOf` calls `redact` before truncating; `rankAndCap` puts `entry` cards before `recall`, deduplicates, filters by programme, and caps output.
- `packages/mcp-server/src/plan-hint.ts`: `planHintFor` races recall against a deadline and returns `null` on refusal, exception, timeout, or no qualifying hits; `shapeHint` filters finite scores at or above the floor and caps hits/text.
- `packages/mcp-server/src/planning-backlog.ts`: `select` reuses refusal only for identical content hash, orders by failure count then urgency, enforces `limit`/`maxGated`, yields every 64 gates, and forgets state for non-pending pages.
- `packages/mcp-server/src/planning-coedit.ts`: section text must be non-empty and at most 4000 characters; IDs must match the lowercase pattern.
- `packages/mcp-server/src/preload.ts`: `RepoAccess` expires times outside one hour, caps repos/events/field lengths, and evicts least-recently-seen repos; `startPreloader` returns an inert handle when disabled and skips overlapping ticks.
- `packages/mcp-server/src/presence.ts`: `PresenceBoard` keys entries by surface plus session, prunes expired entries on reads/writes, and enforces total/per-surface capacity only for new keys.
- `packages/mcp-server/src/r2.ts`: `loadR2Settings` returns `null` without endpoint and throws `PlaneConfigError` for missing or half-configured key pairs; `countedR2Client` counts calls before execution and rethrows failures with only a validated error code or `unknown`.
- `packages/mcp-server/src/railway.ts`: write paths check bounds/refusal before any request; `suggestScale` returns `insufficient-data` below sample/limit requirements; `RailwayClient.costReport` shares in-flight reads and does not cache `unavailable`.
- `packages/mcp-server/src/reanchor-plan.ts`: only `reset-suspected` evidence with `not-found` signature and non-null observed genesis creates a planned hour; invalid, duplicate, missing-evidence, and present-signature hours are skipped. `parseReanchorPayload` rejects unknown/missing keys and equal previous/new signatures.

## Connections

- `packages/mcp-server/src/parity-run.ts` depends on `config.ts`, `parity-gate.ts`, `planes/lightrag-bulk.ts`, and `planes/lightrag.ts`, plus `node:fs/promises`.
- `packages/mcp-server/src/phase-retrieval.ts` depends on `redact.ts` and `repo-scope.ts`; `packages/mcp-server/src/plan-hint.ts` on `anda/port.ts`; `packages/mcp-server/src/planning-backlog.ts` on `docs-ingest.ts`, `planning-hash-store.ts`, and `node:crypto`.
- `packages/mcp-server/src/planning-hash-store.ts` uses `node:crypto` and an injected SQL template tag; `packages/mcp-server/src/r2.ts` uses `zod`, `blob-store-s3.ts`, `ledger-period-archive.ts`, and `planes/plane-kit.ts`.
- `packages/mcp-server/src/railway.ts` depends on types/config from `config.ts` and `types.ts`; `packages/mcp-server/src/reanchor-plan-run.ts` depends on `@​substrate/ledger`, `anchor.ts`, `config.ts`, `greptime.ts`, `reanchor-plan.ts`, and `redact.ts`.

## Review notes

- Check regex bounds, limit clamps, ordering, and deduplication keys when changing parsers or ranking.
- Check exit-code mapping and reason redaction/categorisation when changing parity or re-anchor reporting.
- Check content-hash invalidation in `PlanningBacklog` and `planningPageKey`/`planningDestinationKey` changes.
- Check capacity, expiry, and tie-breaking in `RepoAccess`, `PresenceBoard`, and `R2Counters`.
- Check that Railway/R2 errors still omit tokens, URLs, bucket names, and raw transport text, and that refused writes still make no request.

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
