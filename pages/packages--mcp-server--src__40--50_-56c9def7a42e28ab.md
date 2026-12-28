<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/50)","sourcesHash":"1774050f232ed01cf05e05ca4ca5afc0d2de269e7db7ee6cab275e37a8109d84","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts","packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts"]} -->
# packages/mcp-server/src (40/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides parity gating, phase-memory helpers, planning-document support, cache preload, presence and programme views, R2 and Railway adapters, retry timing, and dry-run re-anchor planning.

## Interface

- `packages/mcp-server/src/parity-run.ts`: `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, and `runParity`, with types `Part`, `ParityOutcome`, and `ParityDeps`; the header names `scripts/parity-gate.ts` as the CLI caller of `runParity`, importing nothing from `scripts/` in this module.
- `packages/mcp-server/src/phase-entry.ts`: `PHASE_ENTRY_WINDOW_MS`, `PHASE_ENTRY_SCAN`, `PHASE_ENTRY_LIMIT_DEFAULT`, `PHASE_ENTRY_LIMIT_MAX`, `phaseEntryFromEnv`, `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, and `summarizeSimilar`, with types `PhaseEntryParse`, `SimilarPhase`, and `CostSummary`.
- `packages/mcp-server/src/phase-retrieval.ts`: `SNIPPET_MAX`, `FIND_LIMIT_DEFAULT`, `FIND_LIMIT_MAX`, `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, and `rankAndCap`, with types `PhaseFindInput`, `ProgrammeFrom`, `Labels`, `Card`, and `CardSource`.
- `packages/mcp-server/src/plan-hint.ts`: `PLAN_HINT_DEADLINE_MS`, `PLAN_HINT_MAX_HITS`, `PLAN_HINT_MAX_TEXT`, `hintQuery`, `shapeHint`, and `planHintFor`, with type `PlanHint`; callers inject a `Pick<​NexusPort, "recall">` port.
- `packages/mcp-server/src/planning-backlog.ts`: `PlanningBacklog` with `select`, `stored`, and `failed`, plus types `PlanningSelectionRules` and `PlanningSelection`.
- `packages/mcp-server/src/planning-coedit.ts`: `PLANNING_DOC_PREFIX`, `PLANNING_SECTION_MAX_CHARS`, `PLANNING_LIST_MAX_PAGES`, `sectionSubject`, `parseSectionRef`, `parseSectionText`, and `sectionOfSubject`, with type `SectionRef`.
- `packages/mcp-server/src/planning-hash-store.ts`: `PLANNING_HASH_MAX_ROWS`, `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, and `bunPlanningHashStore`, with types `PlanningHashStore` and `PlanningHashQuery`.
- `packages/mcp-server/src/preload.ts`: `PRELOAD_WINDOW_MS`, `PRELOAD_REPO_CAP`, `PRELOAD_FIELD_CAP`, `PRELOAD_EVENTS_PER_REPO`, `RepoAccess`, `requireComplete`, and `startPreloader`, with types `BriefShape`, `PreloadTimer`, `PreloadTimers`, `PreloaderDeps`, and `Preloader`.
- `packages/mcp-server/src/presence.ts`: presence bounds and TTL constants, `presenceFromEnv`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, and `PresenceBoard`, with types `PresenceSettings`, `PresenceEntry`, `PresenceInput`, `PublishOutcome`, `PresenceQuery`, and `PresenceHolder`.
- `packages/mcp-server/src/programme-graph.ts`: `PROGRAMME_ACTION`, `PROGRAMME_SESSION`, `PROGRAMME_WINDOW`, `PROGRAMME_MEMBERS_MAX`, `programmeFromEnv`, `memberKey`, `parseMember`, `foldMembers`, and `estateFrontier`, with types `Member`, `MemberParse`, `MemberRow`, `MemberFrontier`, and `EstateFrontier`.
- `packages/mcp-server/src/r2.ts`: `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, and `r2RetentionProbe`, with types including `R2Keys`, `R2Plane`, `R2Settings`, and `R2Usage`, plus free-tier constants.
- `packages/mcp-server/src/rag-retry.ts`: `ragRetryDelay`.
- `packages/mcp-server/src/railway.ts`: re-exports and constants for LightRAG hosting, `planningNodeCount`, `resolveLightragHostingState`, `RailwayResourceOrchestrator`, Railway config parsing and pure decision helpers (`railwayFromEnv`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`), `RailwayRequestError`, and `RailwayClient`.
- `packages/mcp-server/src/reanchor-plan-run.ts`: `REANCHOR_USAGE`, `DEFAULT_MAX_HOURS`, `MAX_HOURS_CEILING`, `MAX_CONSECUTIVE_UNREACHABLE`, `ReanchorUsageError`, `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, and `openRealContext`, with related argument, window, context, result, and report types; as a main module it prints `runReanchorPlan` output and exits with its code.
- `packages/mcp-server/src/reanchor-plan.ts`: `ANCHOR_REANCHOR_ACTION`, `planReanchor`, `planAnchorGap`, `ReanchorEventError`, `parseReanchorPayload`, and `buildReanchorEvent`, with plan, skip, evidence, payload, and draft types.

## Contracts

- `packages/mcp-server/src/parity-run.ts`: `parsePartArgs` accepts only exactly `--part A` or `--part B`; `runParity` returns exit code `2` with a refusal report for bad arguments, missing `LIGHTRAG_URL`, missing `SUBSTRATE_DOCS_STATE_FILE`, unreadable or non-JSON state, or a missing records table, exit code `1` for a failed listing or failed check/sample, and `0` when the selected part passes; Part B maps plane failure reasons through `reasonCategory`, which keeps only heads matching its `lightrag` category pattern and otherwise yields `plane-unavailable`.
- Input parsers in `packages/mcp-server/src/phase-entry.ts`, `packages/mcp-server/src/phase-retrieval.ts`, `packages/mcp-server/src/planning-coedit.ts`, and `packages/mcp-server/src/programme-graph.ts` validate shapes with regular expressions and numeric bounds, returning `{ ok: false, problem }` rather than throwing for bad caller input; `parsePhaseEntryInput` clamps nothing but rejects a non-integer or out-of-range `limit`, defaulting to `PHASE_ENTRY_LIMIT_DEFAULT`.
- `packages/mcp-server/src/phase-retrieval.ts`: `labelsOf` marks an item as an artefact only for a `bb:` subject, a blackboard footer match, or a planning-doc subject; `cardFrom` returns `null` for non-artefacts; `snippetOf` applies `redact` before truncating to `SNIPPET_MAX`; `rankAndCap` orders entry cards before recall cards, filters by programme when non-null, skips repeated keys, and stops at `limit`.
- `packages/mcp-server/src/plan-hint.ts`: `shapeHint` keeps only finite-score, non-blank hits at or above `minScore` (default `0.2`), sorts by descending score then concept, caps at `PLAN_HINT_MAX_HITS`, normalizes whitespace, and clips text; `planHintFor` races recall against a deadline and returns `null` on null, non-ok, thrown, or timed-out outcomes, clearing its timer in `finally`.
- `packages/mcp-server/src/planning-backlog.ts`: `select` forgets state for pages no longer pending, orders by stored failure count for current content then urgent rank, remembers gate refusals by content hash until content changes, yields every `64` gated pages, and caps both selected and gated counts from the supplied rules; `stored` clears failure history and `failed` increments it for the current content hash.
- `packages/mcp-server/src/planning-hash-store.ts`: `load` returns at most `PLANNING_HASH_MAX_ROWS` rows ordered by path in the Bun adapter and skips rows whose `path` or `sha256` is not a string; `save` upserts only the entries given; the in-memory adapter copies on `load`.
- `packages/mcp-server/src/preload.ts`: `RepoAccess.record` ignores shapes with an over-cap field, evicts the least recently recorded repo at `PRELOAD_REPO_CAP`, expires times outside `PRELOAD_WINDOW_MS`, and caps stored times per repo; `topRepos` drops repos with no live time and ranks by count, then last time, then name; `requireComplete` throws unless `state` is `"complete"`; `startPreloader` returns an inert handle when disabled, otherwise owns one unref'd timer, skips overlapping ticks, counts compose failures without rethrowing, and `stop` clears the timer once.
- `packages/mcp-server/src/presence.ts`: `PresenceBoard` keys entries by surface and session id, prunes expired entries on publish, clear, and query, refuses new entries at total or per-surface caps with typed reasons, and `who` filters by repository, allowed repositories, and file overlap, newest first.
- `packages/mcp-server/src/programme-graph.ts`: `foldMembers` keeps only rows for `PROGRAMME_ACTION` and the requested programme whose payload parses, lets the latest row per member key win, and deletes on `removed: true`; `estateFrontier` aggregates ready, blocked, landed, and waiting members with counts from the rows supplied.
- `packages/mcp-server/src/r2.ts`: `loadR2Settings` returns `null` when `SUBSTRATE_R2_ENDPOINT` is unset or blank and throws `PlaneConfigError` for missing required keys or a half-configured per-plane pair; `countedR2Client` counts calls by class before work and rethrows failures as an error carrying only a validated code or `unknown`; `R2Counters` resets counts at a UTC month boundary; `lockHolds` returns `false` for disabled rules, non-matching prefixes, and unknown condition types; `r2RetentionProbe` throws when the endpoint host or API token cannot support the lock read, on a non-ok response, or on an unparsable answer.
- `packages/mcp-server/src/rag-retry.ts`: `ragRetryDelay` returns without waiting when `baseMs <​= 0` or `attempt <​= 0`, otherwise waits `baseMs * 2 ** (attempt - 1)`.
- `packages/mcp-server/src/railway.ts`: `resolveLightragHostingState` gives provisioning precedence, then unconfigured, then healthy, otherwise degraded; `RailwayClient` throws `RailwayRequestError` with kinds for configuration, transport, GraphQL, shape, and not-configured failures, validates response shapes field by field, caches successful cost reports for `RAILWAY_COST_CACHE_MS` while sharing one in-flight read, applies bounds and write gates before any write request, and maps transport or 5xx write failures after sending to an `unknown` outcome; several `RailwayResourceOrchestrator` methods return success-shaped plans without making a Railway API call in the code shown.
- `packages/mcp-server/src/reanchor-plan-run.ts`: argument parsing rejects duplicate, unknown, positional, `=`-joined, and value-less flags; window resolution rejects an end after the current hour, a start not before the end, and a window wider than the cap; `runReanchorPlan` returns code `2` for usage or refused configuration, code `3` with empty stdout when the ledger or chain cannot support a plan, code `1` when planned hours exist, and `0` otherwise, stopping signature lookups after `MAX_CONSECUTIVE_UNREACHABLE` consecutive unreachable results and treating any unreachable lookup as no-plan.
- `packages/mcp-server/src/reanchor-plan.ts`: `planReanchor` throws `TypeError` for a non-finite `nowMs`, emits `dry_run: true`, skips invalid, duplicate, evidence-less, present, unreachable, and missing-without-reset hours with typed codes, and plans only reset-suspected hours whose signature is `not-found` with an observed genesis; `planAnchorGap` throws `TypeError` for non-whole-hour inputs; `parseReanchorPayload` throws `ReanchorEventError` with a rule and path for malformed payloads and requires the new signature to differ from the previous one.

## Connections

- `packages/mcp-server/src/parity-run.ts` depends on `./config.ts`, `./parity-gate.ts`, `./planes/lightrag-bulk.ts`, `./planes/lightrag.ts`, and `node:fs/promises`.
- `packages/mcp-server/src/phase-entry.ts` and `packages/mcp-server/src/programme-graph.ts` depend on `./env-flag.ts`; `packages/mcp-server/src/presence.ts` also depends on `./env-flag.ts` and `./types.ts`.
- `packages/mcp-server/src/phase-retrieval.ts` depends on `./redact.ts` and `./repo-scope.ts`; `packages/mcp-server/src/planning-coedit.ts` depends on `./repo-scope.ts`.
- `packages/mcp-server/src/plan-hint.ts` depends on `./anda/port.ts`.
- `packages/mcp-server/src/planning-backlog.ts` depends on `node:crypto`, `./docs-ingest.ts`, and `./planning-hash-store.ts`; `packages/mcp-server/src/planning-hash-store.ts` depends on `node:crypto` and a caller-supplied SQL-like query function.
- `packages/mcp-server/src/preload.ts` depends on `./brief.ts`, `./config.ts`, and `./redact.ts`.
- `packages/mcp-server/src/r2.ts` depends on `zod`, `./blob-store-s3.ts`, `./ledger-period-archive.ts`, and `./planes/plane-kit.ts`, and constructs `Bun.S3Client` in `createR2Client`.
- `packages/mcp-server/src/railway.ts` depends on `./config.ts` and `./types.ts`, and otherwise works through injected fetch functions and its own GraphQL query strings.
- `packages/mcp-server/src/reanchor-plan-run.ts` depends on `@​substrate/ledger`, `./anchor.ts` for `DEVNET_GENESIS_HASH`, `./config.ts`, `./greptime.ts`, `./reanchor-plan.ts`, and `./redact.ts`; `packages/mcp-server/src/reanchor-plan.ts` depends on `@​substrate/ledger` and `./greptime.ts` for the `AnchorRow` type.

## Review notes

- Check exit-code and report-shape changes in `packages/mcp-server/src/parity-run.ts` and `packages/mcp-server/src/reanchor-plan-run.ts` against every early return, especially refusals that must produce no stdout plan in the re-anchor runner.
- Check any change to regular expressions, caps, or defaults in the parsers, since they decide acceptance directly; include boundary values at each minimum and maximum.
- Check redaction and truncation order in `packages/mcp-server/src/phase-retrieval.ts`, `packages/mcp-server/src/preload.ts`, `packages/mcp-server/src/r2.ts`, `packages/mcp-server/src/railway.ts`, and `packages/mcp-server/src/reanchor-plan-run.ts`, where error text, snippets, reasons, and log lines are built from external or caller-supplied strings.
- Check state-key and content-hash changes in `packages/mcp-server/src/planning-backlog.ts`, `packages/mcp-server/src/planning-hash-store.ts`, `packages/mcp-server/src/presence.ts`, and `packages/mcp-server/src/programme-graph.ts`, since they control forgetting, deduplication, ordering, and which stored row wins.
- Check timer, deadline, and retry changes in `packages/mcp-server/src/plan-hint.ts`, `packages/mcp-server/src/preload.ts`, `packages/mcp-server/src/rag-retry.ts`, and `packages/mcp-server/src/railway.ts` for skipped overlapping work, cleared timers, and failures that return a value instead of throwing.
- Check write paths in `packages/mcp-server/src/railway.ts` for gate order and for any request made before a refusal returns; check `packages/mcp-server/src/reanchor-plan.ts` and `packages/mcp-server/src/reanchor-plan-run.ts` together so planned hours still require reset-suspected evidence with a `not-found` signature.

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
