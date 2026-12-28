<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/49)","sourcesHash":"4591573ce530142dd4e0d5cd8a22f9ff303b0130c051fae0be447e16c415567c","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts","packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts"]} -->
# packages/mcp-server/src (39/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This collection in `packages/mcp-server/src` provides read-only gates, recall helpers, planning-document plumbing, presence/programme aggregation, preload caching, and infrastructure adapters for LightRAG, R2, Railway, and Solana re-anchoring.

## Interface

- `packages/mcp-server/src/parity-run.ts`: `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, `runParity`, plus `Part`, `ParityOutcome`, and `ParityDeps`; `runParity` is the CLI-shaped entry returning only an exit code and report.
- `packages/mcp-server/src/phase-entry.ts`: `phaseEntryFromEnv`, `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, `summarizeSimilar`, constants `PHASE_ENTRY_WINDOW_MS`, `PHASE_ENTRY_SCAN`, `PHASE_ENTRY_LIMIT_DEFAULT`, `PHASE_ENTRY_LIMIT_MAX`, and types `PhaseEntryParse`, `SimilarPhase`, `CostSummary`.
- `packages/mcp-server/src/phase-retrieval.ts`: `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, `rankAndCap`, constants `SNIPPET_MAX`, `FIND_LIMIT_DEFAULT`, `FIND_LIMIT_MAX`, and types `PhaseFindInput`, `Labels`, `ProgrammeFrom`, `Card`, `CardSource`.
- `packages/mcp-server/src/plan-hint.ts`: `hintQuery`, `shapeHint`, `planHintFor`, constants `PLAN_HINT_DEADLINE_MS`, `PLAN_HINT_MAX_HITS`, `PLAN_HINT_MAX_TEXT`, and `PlanHint`.
- `packages/mcp-server/src/planning-backlog.ts`: `PlanningBacklog.select/stored/failed` with `PlanningSelectionRules` and `PlanningSelection`.
- `packages/mcp-server/src/planning-coedit.ts`: `sectionSubject`, `parseSectionRef`, `parseSectionText`, `sectionOfSubject`, constants `PLANNING_DOC_PREFIX`, `PLANNING_SECTION_MAX_CHARS`, `PLANNING_LIST_MAX_PAGES`, and `SectionRef`.
- `packages/mcp-server/src/planning-hash-store.ts`: `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, `bunPlanningHashStore`, `PLANNING_HASH_MAX_ROWS`, and `PlanningHashStore`.
- `packages/mcp-server/src/preload.ts`: `RepoAccess.record/topRepos/size`, `requireComplete`, `startPreloader`, window/cap constants, and `BriefShape`, `PreloaderDeps`, `Preloader`, `PreloadTimer`, `PreloadTimers`.
- `packages/mcp-server/src/presence.ts`: `presenceFromEnv`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, `PresenceBoard.publish/clear/who`, TTL and capacity constants, and `PresenceSettings`, `PresenceEntry`, `PresenceInput`, `PublishOutcome`, `PresenceQuery`, `PresenceHolder`.
- `packages/mcp-server/src/programme-graph.ts`: `programmeFromEnv`, `parseMember`, `foldMembers`, `estateFrontier`, `memberKey`, constants `PROGRAMME_ACTION`, `PROGRAMME_SESSION`, `PROGRAMME_WINDOW`, `PROGRAMME_MEMBERS_MAX`, and `Member`, `MemberParse`, `MemberRow`, `MemberFrontier`, `EstateFrontier`.
- `packages/mcp-server/src/r2.ts`: `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, `r2RetentionProbe`, free-tier constants, and `R2Keys`, `R2Plane`, `R2Settings`, `R2Usage`.
- `packages/mcp-server/src/rag-retry.ts`: `ragRetryDelay`.
- `packages/mcp-server/src/railway.ts`: re-exports `DocsBackend`, `PlanningGraphHint`, `PlanningGraphRelation`; exports `planningNodeCount`, `resolveLightragHostingState`, `RailwayResourceOrchestrator`, `railwayFromEnv`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`, `RailwayClient`, `RailwayRequestError`, hosting/cost/scale constants, and related result types.
- `packages/mcp-server/src/reanchor-plan-run.ts`: `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, `openRealContext`, `ReanchorUsageError`, usage/window constants, and run/report/context types.
- `packages/mcp-server/src/reanchor-plan.ts`: `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, `ANCHOR_REANCHOR_ACTION`, and plan, skip-code, payload, and event-draft types.

## Contracts

- Validation returns discriminated results or throws typed errors: `parsePartArgs` accepts exactly `--part A|B`; parity uses exit `2` for refused arguments/configuration, `1` for a failing check, and `0` for pass. `runPartA` refuses missing, unreadable, non-JSON, or record-less state before reading the plane.
- Input bounds are enforced in code: phase-entry and programme ids must match their regexes and limits stay within maxima; phase-find queries are 3–500 characters; planning section text is non-empty and at most `PLANNING_SECTION_MAX_CHARS`; presence paths, files, intent, per-surface and total entries are bounded by the exported constants.
- `summarizeSimilar` classifies only `completed` as worked and `canceled`/`duplicate` as failed, and computes cost statistics only from non-null costs. `rankAndCap` puts `entry` cards before `recall`, filters by programme, deduplicates, then caps. `snippetOf` redacts before truncating.
- `planHintFor` races recall against a deadline and returns `null` on refusal, exception, timeout, or empty shaped hits; `shapeHint` drops non-finite, below-floor, and blank hits, sorts by score then concept, and clips text.
- `PlanningBacklog` remembers gate refusals by content hash until content changes, orders by consecutive plane-failure count for current content then urgency, enforces both `limit` and `maxGated`, yields every 64 gates, and forgets keys no longer pending.
- `PresenceBoard` keys entries by surface plus session, prunes expired entries on reads and writes, and enforces board/surface capacity only for new keys. `foldMembers` lets the latest matching note win and deletes retracted memberships. `estateFrontier` aggregates ready, blocked, landed, and waiting members with counts.
- R2 configuration returns `null` without an endpoint and throws `PlaneConfigError` for missing or half-configured key pairs; counted clients increment before work and rethrow failures with only a validated error code. `R2Counters` resets at UTC month boundaries. `lockHolds` returns false for disabled rules, non-matching prefixes, and unknown conditions.
- Railway pure helpers return explicit states: `suggestScale` returns `insufficient-data` below sample thresholds or without current limits; `buildCostReport` returns `unconfigured`, `unpriced`, `over-budget`, or `ok` without inventing totals. `RailwayClient` checks bounds before write refusal before sending, returns `unknown` for transport or 5xx write outcomes, caches successful cost reports, and shares one in-flight cost read.
- Re-anchor planning is dry-run in its result type. `planReanchor` plans only `reset-suspected` evidence with signature `not-found` and a non-null observed genesis; other verdicts become skips, duplicates and invalid rows are skipped, and ordering is deterministic. `runReanchorPlan` maps usage/configuration to `2`, unreadable ledger/chain or unreachable signatures to `3` with no stdout plan, plan existence to `1`, and no plan to `0`.

## Connections

- Parity depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/parity-gate.ts`, `packages/mcp-server/src/planes/lightrag-bulk.ts`, `packages/mcp-server/src/planes/lightrag.ts`, and Node file reading.
- Phase, presence, and programme helpers depend on `packages/mcp-server/src/env-flag.ts`; phase retrieval also uses `packages/mcp-server/src/redact.ts` and `packages/mcp-server/src/repo-scope.ts`; plan hint uses `packages/mcp-server/src/anda/port.ts`.
- Planning backlog, co-editing, and hash storage connect `packages/mcp-server/src/docs-ingest.ts`, `packages/mcp-server/src/planning-hash-store.ts`, Node crypto, and a Bun SQL template tag for `planning_page_hashes`. Preload uses `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/config.ts`, and `packages/mcp-server/src/redact.ts`.
- R2 uses `zod`, `packages/mcp-server/src/blob-store-s3.ts`, `packages/mcp-server/src/ledger-period-archive.ts`, `packages/mcp-server/src/planes/plane-kit.ts`, and `Bun.S3Client`. Railway uses `packages/mcp-server/src/config.ts` and `packages/mcp-server/src/types.ts`.
- Re-anchor code uses `@​substrate/ledger`, `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, and `packages/mcp-server/src/redact.ts`.

## Review notes

- Check redaction and report surfaces when changing parity, R2, Railway, or re-anchor errors: several paths deliberately reduce reasons to categories, codes, or bounded text.
- Check every new bound against its exported constant and error message, especially limits, snippet length, presence capacity, planning pages, preload caps, and R2 row limits.
- Preserve ordering and deduplication semantics in backlog selection, phase ranking, member folding, estate aggregation, and re-anchor sorting; callers receive ordered results.
- Preserve failure separation: timeouts or unreachable transports must not be converted into not-found, absent, compliant, or successful outcomes.
- For Railway and re-anchor writes or plans, verify gate order, no-request-on-refusal behaviour, unknown-outcome handling, and that planning outputs remain `dry_run: true`.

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
