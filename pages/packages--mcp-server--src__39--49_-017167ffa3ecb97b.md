<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/49)","sourcesHash":"1774050f232ed01cf05e05ca4ca5afc0d2de269e7db7ee6cab275e37a8109d84","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts","packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts"]} -->
# packages/mcp-server/src (39/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides parity checks, phase/memory helpers, planning-document state, cache and presence coordination, and adapters for LightRAG, R2, Railway, and Solana re-anchoring.

## Interface

- `packages/mcp-server/src/parity-run.ts`: `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, `runParity`; types `Part`, `ParityOutcome`, `ParityDeps`. `runParity` dispatches to `runPartA`/`runPartB`.
- `packages/mcp-server/src/phase-entry.ts`: `phaseEntryFromEnv`, `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, `summarizeSimilar`; constants `PHASE_ENTRY_WINDOW_MS`, `PHASE_ENTRY_SCAN`, `PHASE_ENTRY_LIMIT_DEFAULT`, `PHASE_ENTRY_LIMIT_MAX`; types `PhaseEntryParse`, `SimilarPhase`, `CostSummary`.
- `packages/mcp-server/src/phase-retrieval.ts`: `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, `rankAndCap`; constants `SNIPPET_MAX`, `FIND_LIMIT_DEFAULT`, `FIND_LIMIT_MAX`; types `PhaseFindInput`, `Labels`, `Card`, `CardSource`.
- `packages/mcp-server/src/plan-hint.ts`: `hintQuery`, `shapeHint`, `planHintFor`; constants `PLAN_HINT_DEADLINE_MS`, `PLAN_HINT_MAX_HITS`, `PLAN_HINT_MAX_TEXT`; type `PlanHint`.
- `packages/mcp-server/src/planning-backlog.ts`: `PlanningBacklog` with `select`, `stored`, `failed`; types `PlanningSelectionRules`, `PlanningSelection`.
- `packages/mcp-server/src/planning-coedit.ts`: `sectionSubject`, `parseSectionRef`, `parseSectionText`, `sectionOfSubject`; constants `PLANNING_DOC_PREFIX`, `PLANNING_SECTION_MAX_CHARS`, `PLANNING_LIST_MAX_PAGES`; type `SectionRef`.
- `packages/mcp-server/src/planning-hash-store.ts`: `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, `bunPlanningHashStore`; constant `PLANNING_HASH_MAX_ROWS`; types `PlanningHashStore`, `PlanningHashQuery`.
- `packages/mcp-server/src/preload.ts`: `RepoAccess`, `requireComplete`, `startPreloader`; constants `PRELOAD_WINDOW_MS`, `PRELOAD_REPO_CAP`, `PRELOAD_FIELD_CAP`, `PRELOAD_EVENTS_PER_REPO`; types `BriefShape`, `PreloadTimer`, `PreloadTimers`, `PreloaderDeps`, `Preloader`.
- `packages/mcp-server/src/presence.ts`: `presenceFromEnv`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, `PresenceBoard`; TTL and capacity constants; types `PresenceSettings`, `PresenceEntry`, `PresenceInput`, `PublishOutcome`, `PresenceQuery`, `PresenceHolder`.
- `packages/mcp-server/src/programme-graph.ts`: `programmeFromEnv`, `memberKey`, `parseMember`, `foldMembers`, `estateFrontier`; constants `PROGRAMME_ACTION`, `PROGRAMME_SESSION`, `PROGRAMME_WINDOW`, `PROGRAMME_MEMBERS_MAX`; types `Member`, `MemberParse`, `MemberRow`, `MemberFrontier`, `EstateFrontier`.
- `packages/mcp-server/src/r2.ts`: `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, `r2RetentionProbe`; constants `R2_FREE_CLASS_A`, `R2_FREE_CLASS_B`, `R2_BUDGET_WARN`; types `R2Keys`, `R2Plane`, `R2Settings`, `R2Usage`.
- `packages/mcp-server/src/rag-retry.ts`: `ragRetryDelay`.
- `packages/mcp-server/src/railway.ts`: `planningNodeCount`, `resolveLightragHostingState`, `RailwayResourceOrchestrator`, `railwayFromEnv`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`, `RailwayRequestError`, `RailwayClient`, plus LightRAG/Railway constants and re-exported types.
- `packages/mcp-server/src/reanchor-plan-run.ts`: `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, `openRealContext`, `ReanchorUsageError`; usage/window constants; its `import.meta.main` block calls `runReanchorPlan` and sets `process.exit`.
- `packages/mcp-server/src/reanchor-plan.ts`: `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, `ReanchorEventError`; constant `ANCHOR_REANCHOR_ACTION`; plan/event types.

## Contracts

- `packages/mcp-server/src/parity-run.ts`: exit `2` for bad `--part`, missing `SUBSTRATE_DOCS_STATE_FILE`, unreadable/non-JSON state, missing records table, or missing `LIGHTRAG_URL`; exit `1` for plane failure or failed check/sample; `reasonCategory` reduces plane reasons to a matched category or `plane-unavailable`.
- Validation modules return `{ok:false, problem}` rather than throwing for malformed ids, limits, or text: `packages/mcp-server/src/phase-entry.ts`, `packages/mcp-server/src/phase-retrieval.ts`, `packages/mcp-server/src/planning-coedit.ts`, `packages/mcp-server/src/programme-graph.ts`. `packages/mcp-server/src/planning-coedit.ts` rejects empty or over-4000-character section text without truncating it.
- `packages/mcp-server/src/plan-hint.ts`: `planHintFor` resolves `null` on refusal, non-ok, exception, or deadline; `shapeHint` drops non-finite, below-floor, or empty hits and caps output at 3 hits/240 characters.
- `packages/mcp-server/src/planning-backlog.ts`: refused content is remembered by SHA-256 of `page.body`; changed content is re-gated. Failure counts apply only while content hash matches; `select` yields every 64 gated pages.
- `packages/mcp-server/src/preload.ts`: `RepoAccess.record` ignores shapes with repo/branch/graph over 256 chars, expires times outside one hour, caps 256 repos and 4096 events per repo. `startPreloader` returns an inert handle when disabled, skips overlapping ticks, counts compose failures, and clears its timer once on `stop`.
- `packages/mcp-server/src/presence.ts`: entries are keyed by surface plus session, pruned when `expires_at <​= now`, capped at 500 total and 20 per surface; `who` filters by repo allowlist and path overlap.
- `packages/mcp-server/src/r2.ts`: `loadR2Settings` returns `null` without endpoint and throws `PlaneConfigError` for missing single or half plane key pairs. `countedR2Client` counts before work and rethrows failures with only a validated error code or `unknown`. `R2Counters` resets at UTC month rollover. `r2RetentionProbe` throws when host/token is unavailable, HTTP fails, or the lock answer fails schema parsing.
- `packages/mcp-server/src/railway.ts`: `writeRefusal` order is unconfigured, writes-disabled, operator-required, approval-ref-missing; `boundsRefusal` runs before `writeRefusal` in `setServiceLimits`. Write transport failure or HTTP ≥500 returns `unknown` outcome; GraphQL/shape failures throw `RailwayRequestError`. `costReport` never rejects, caches non-`unavailable` reports for `RAILWAY_COST_CACHE_MS`, and shares one in-flight read.
- `packages/mcp-server/src/reanchor-plan.ts`: `planReanchor` only plans hours with `reset-suspected` verdict, `not-found` signature, and observed genesis present; memo must parse as its own period/root/count. `parseReanchorPayload` throws `ReanchorEventError` for non-object, unknown/missing keys, bad formats, or identical previous/new signatures. Both plans carry `dry_run:true`.
- `packages/mcp-server/src/reanchor-plan-run.ts`: strict flags, whole-UTC-hour window, `--max-hours` 1..744; exit `2` usage/config, `3` when ledger/chain cannot support a plan, `1` when hours are planned, else `0`. After 3 consecutive unreachable signature lookups it stops asking, and any unreachable lookup makes the run return no plan.

## Connections

Imports use `node:fs/promises`, `node:crypto`, `zod`, `@​substrate/ledger`, and sibling modules including `config.ts`, `parity-gate.ts`, `planes/lightrag.ts`, `planes/lightrag-bulk.ts`, `env-flag.ts`, `redact.ts`, `repo-scope.ts`, `anda/port.ts`, `docs-ingest.ts`, `planning-hash-store.ts`, `brief.ts`, `types.ts`, `blob-store-s3.ts`, `ledger-period-archive.ts`, `planes/plane-kit.ts`, `anchor.ts`, `greptime.ts`, and `reanchor-plan.ts` in the files named above.

## Review notes

Check exit-code and refusal ordering in `packages/mcp-server/src/parity-run.ts`, `packages/mcp-server/src/railway.ts`, and `packages/mcp-server/src/reanchor-plan-run.ts`; regex/limit changes against every parser; redaction-before-truncation in `packages/mcp-server/src/phase-retrieval.ts`; content-hash invalidation in `packages/mcp-server/src/planning-backlog.ts`; deterministic ordering in `summarizeSimilar`, `rankAndCap`, `estateFrontier`, `planReanchor`, and `RailwayClient`; and that `packages/mcp-server/src/r2.ts` and `packages/mcp-server/src/railway.ts` error paths still strip bucket names, URLs, and tokens.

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
