<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/50)","sourcesHash":"f22a518c12a22cbc289b5333deda602bd79f22a506e11575ae77bb39cbabd1d9","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts","packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts","packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-flow.ts","packages/mcp-server/src/rag-machine.ts","packages/mcp-server/src/rag-retry.ts"]} -->
# packages/mcp-server/src (39/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides durable outbox persistence, parity checks, phase and planning helpers, presence and programme aggregation, R2 access, cache preload, and shared RAG state and flow logic.

## Interface

- `packages/mcp-server/src/outbox-file.ts` exports `OutboxFile`, `outboxBackoffMs`, `OutboxFileOptions`, and `OutboxFileRead`; owners call `read`, `append(entry, snapshot)`, `rewrite(snapshot)`, and read `durable`.
- `packages/mcp-server/src/parity-gate.ts` exports `checkRecordMapping`, `manifestRecords`, `flattenedNameMatches`, `citationMatches`, `runSample`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, and `SAMPLE_TOP_K`; `packages/mcp-server/src/parity-run.ts` calls them from `runPartA`, `runPartB`, and `runParity`, alongside `parsePartArgs` and `reasonCategory`.
- `packages/mcp-server/src/phase-entry.ts` exports `parsePhaseEntryInput`, `matchSimilarNode`, `nodeSuffix`, `summarizeSimilar`, and limit/window constants; `packages/mcp-server/src/phase-retrieval.ts` exports `parsePhaseFindInput`, `labelsOf`, `cardFrom`, `rankAndCap`, and `snippetOf`.
- `packages/mcp-server/src/plan-hint.ts` exports `hintQuery`, `shapeHint`, and `planHintFor`; `packages/mcp-server/src/planning-coedit.ts` exports `sectionSubject`, `parseSectionRef`, `parseSectionText`, and `sectionOfSubject`.
- `packages/mcp-server/src/planning-backlog.ts` exports `PlanningBacklog` with `select`, `stored`, and `failed`; `packages/mcp-server/src/planning-hash-store.ts` exports `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, and `bunPlanningHashStore`.
- `packages/mcp-server/src/preload.ts` exports `RepoAccess`, `requireComplete`, and `startPreloader`; `packages/mcp-server/src/presence.ts` exports `PresenceBoard`, `presenceFromEnv`, `normalizePresencePath`, `pathsOverlap`, and `overlappingFiles`; `packages/mcp-server/src/programme-graph.ts` exports `parseMember`, `foldMembers`, `memberKey`, and `estateFrontier`.
- `packages/mcp-server/src/r2.ts` exports `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, and `r2RetentionProbe`.
- `packages/mcp-server/src/rag-flow.ts` exports `searchThroughRag`, `ingestThroughRag`, and `queryLightragThroughRag`; `packages/mcp-server/src/rag-machine.ts` exports `RagStateMachine`, `ragMachine`, `resetRagMachine`, replay-cache functions, `lightragReplayKey`, `augmentRagQuery`, `ragGraphCounts`, `hindsightRagFallback`, `withLightragNotice`, and `ingestRefusalIsGate`; `packages/mcp-server/src/rag-retry.ts` exports `ragRetryDelay`.

## Contracts

- `OutboxFile.read` returns `null` for a missing or unreadable file, skips blank and malformed lines, and keeps the last entry per `keyOf`. A failed save sets `durable` false until a later save succeeds; `append` after failure calls `rewrite`. `report` deduplicates by action and errno code and writes only label, action, code, and path.
- `checkRecordMapping` returns `ok: false` for a truncated listing or zero records. Every unmatched record, unmatched document, unparseable `corpus:` name, flattened-name source mismatch, and dataset/source/version difference becomes a mismatch. `runSample` requires at least one query and `rate >= threshold`; unanswered queries are misses.
- Input parsers enforce explicit shapes: `parsePhaseEntryInput` and `parseMember` use anchored ID regexes and integer limits; `parsePhaseFindInput` requires a 3–500 character query; `parseSectionText` rejects empty text and text over `PLANNING_SECTION_MAX_CHARS`; IDs in `planning-coedit.ts` must match the lowercase pattern.
- `PlanningBacklog.select` remembers refused content by SHA-256, orders by failure count then urgency, stops at `limit` or `maxGated`, and yields every 64 gated pages. `failed` increments only for unchanged content; `stored` clears failure state.
- `PresenceBoard` keys entries by surface and session, prunes expired entries on reads and writes, enforces total and per-surface caps only for new keys, and filters `who` by repo, granted repos, and file overlap.
- `RepoAccess.record` drops shapes with fields over `PRELOAD_FIELD_CAP`, expires times outside `PRELOAD_WINDOW_MS`, evicts the least recently seen repo at `PRELOAD_REPO_CAP`, and caps retained times per repo. `startPreloader` returns an inert handle when disabled, skips overlapping ticks, counts compose failures, and clears/unrefs its timer through `stop`.
- `loadR2Settings` returns `null` without an endpoint and throws `PlaneConfigError` for missing primary keys or half of a per-plane pair. `countedR2Client` counts calls before execution and rethrows failures as an error containing only a validated code or `unknown`. `R2Counters` resets counts at UTC month rollover.
- `RagStateMachine.transition` ignores transitions rejected by `canTransitionRagState`, `admitQuery` admits one probe after cooldown, `reportable` suppresses non-probe reports while probing, and `settleProbe` clears probe ownership. The replay cache expires entries, caps size, clones on store and return, and refuses degraded or fallback results in `setCachedRagResult`.

## Connections

- `outbox-file.ts`, `planning-hash-store.ts`, and `planning-backlog.ts` use `node:fs`, `node:path`, or `node:crypto`; `parity-run.ts` reads files with `node:fs/promises` and builds config via `lightragFromEnv` in `config.ts`.
- `parity-gate.ts` depends on `@​substrate/corpus` and `documentName` from `planes/lightrag.ts`; `parity-run.ts` also uses `createLightragBulkPlane` and `retrieveChunks`.
- `phase-entry.ts` and `programme-graph.ts` use `envFlag`; `phase-retrieval.ts` uses `redact` and `ParseOutcome` from `repo-scope.ts`; `plan-hint.ts` depends on `NexusPort` and `RecallHit` from `anda/port.ts`.
- `planning-backlog.ts` depends on `PlanningPage` from `docs-ingest.ts` and `planningPageKey`; `r2.ts` depends on `zod`, `S3Like`, `manifestKey`, `parsePlaneUrl`, and `Bun.S3Client`.
- `rag-flow.ts` and `rag-machine.ts` depend on `rag-machine.ts` helpers, `docs-search.ts`, `planes/lightrag.ts`, `rag-retry.ts`, `config.ts`, `service.ts`, and shared types in `types.ts`.

## Review notes

- Check changes to outbox keying, malformed-line counting, temp-file rename, directory/file modes, and the first-failure `onUnsaved` path; a change that treats `read() === null` as empty can overwrite existing data.
- Check parity changes against truncated listings, empty inputs, flattened names, `file:​//` boundary matching, and the top-`SAMPLE_TOP_K` slice; loosening any one can turn an unproven comparison into `ok: true`.
- Check RAG changes for probe ownership: every probe path must reach `settleProbe`, refusals must not report success or failure, and replay keys must stay scoped by caller surface.
- Check cache and preload changes for clone boundaries, TTL/cap eviction, tie-breaking in `topRepos`, and timer cleanup; shared nested objects or a missed `clear` change observable behaviour.
- Check `r2.ts` error paths and `reasonCategory` in `parity-run.ts` for leaked URLs, bucket names, keys, or transport text; both modules deliberately narrow what errors and reports contain.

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

- `packages/mcp-server/src/outbox-file.ts`
- `packages/mcp-server/src/parity-gate.ts`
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
- `packages/mcp-server/src/rag-flow.ts`
- `packages/mcp-server/src/rag-machine.ts`
- `packages/mcp-server/src/rag-retry.ts`
