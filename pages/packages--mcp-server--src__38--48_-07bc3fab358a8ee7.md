<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/48)","sourcesHash":"e282f2f1365c6bb040aa5db49ae4d5201e1aaf91ea38a4e88834ccaa440a7417","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts","packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts"]} -->
# packages/mcp-server/src (38/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides read models over ledger events, a guarded Notion client, observability and audit plumbing, and pure helpers for delegation, parity checks, phase recall, planning, preload, presence, and programmes.

## Interface

- `packages/mcp-server/src/node-artifact.ts` exports `ArtifactEvent`, `MirrorStatus`, `NodeArtifact`, and `nodeArtifact(events, nodeId)`, which builds one node's `claim`, `linear`, `notion`, and `dod` arrays. No caller is shown in the given sources.
- `packages/mcp-server/src/notion.ts` exports `NOTION_VERSION`, `NOTION_API_URL`, `NOTION_WRITABLE`, `NotionError`, `notionPageId`, `PropertyValue`, `buildProperty`, and `NotionClient` with `getPage`, `updatePage`, and `writeShaped`.
- `packages/mcp-server/src/observe.ts` exports `SUBSTRATE_VERSION`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `SloHistory`, `CheckpointWrite`, `Observability`, `createTraceExporter`, `createObservability`, `McpToolCall`, `toolCallsIn`, `AuditOutcome`, `toolLabel`, `auditToolCalls`, `ToolDispatchSample`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `MAX_EVIDENCE_RECORDS`, `buildGraphEvidence`, `chainState`, and re-exports `auditStats` and `renderEvidenceHtml`.
- `packages/mcp-server/src/orchestration.ts` exports `agentNamespace`, `checkDelegationPermission`, `DelegationInput`, `Delegation`, `buildDelegation`, `DelegationAuditEntry`, `DelegationAuditPort`, `recordDelegationAudit`, `FenceToken`, `FenceDenial`, `FenceAcquired`, `FenceResult`, `LeaderFence`, `QueueTask`, `QueueEntry`, `DeadLetter`, and `DelegationQueue`.
- `packages/mcp-server/src/outbox-file.ts` exports `OutboxFileOptions`, `OutboxFileRead`, `outboxBackoffMs`, and `OutboxFile` with `durable`, `read`, `append`, and `rewrite`.
- `packages/mcp-server/src/parity-gate.ts` exports `ManifestRecord`, `PlaneDocument`, `MappingMismatch`, `RecordMappingResult`, `checkRecordMapping`, `flattenedNameMatches`, `manifestRecords`, `SampleQuery`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, `SAMPLE_TOP_K`, `SampleQueryOutcome`, `citationMatches`, `SampleQueryResult`, `SampleResult`, and `runSample`. `packages/mcp-server/src/parity-run.ts` exports `Part`, `parsePartArgs`, `ParityOutcome`, `ParityDeps`, `reasonCategory`, `runPartA`, `runPartB`, and `runParity`, and calls the `parity-gate.ts` comparators.
- `packages/mcp-server/src/phase-entry.ts` exports window, scan, and limit constants, `phaseEntryFromEnv`, `PhaseEntryParse`, `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, `SimilarPhase`, `CostSummary`, and `summarizeSimilar`. `packages/mcp-server/src/phase-retrieval.ts` exports `SNIPPET_MAX`, find-limit constants, `PhaseFindInput`, `parsePhaseFindInput`, `ProgrammeFrom`, `Labels`, `labelsOf`, `Card`, `snippetOf`, `CardSource`, `cardFrom`, and `rankAndCap`.
- `packages/mcp-server/src/plan-hint.ts` exports `PLAN_HINT_DEADLINE_MS`, `PLAN_HINT_MAX_HITS`, `PLAN_HINT_MAX_TEXT`, `PlanHint`, `hintQuery`, `shapeHint`, and `planHintFor`.
- `packages/mcp-server/src/planning-backlog.ts` exports `PlanningSelectionRules`, `PlanningSelection`, and `PlanningBacklog`. `packages/mcp-server/src/planning-coedit.ts` exports `PLANNING_DOC_PREFIX`, `PLANNING_SECTION_MAX_CHARS`, `PLANNING_LIST_MAX_PAGES`, `SectionRef`, `sectionSubject`, `parseSectionRef`, `parseSectionText`, and `sectionOfSubject`. `packages/mcp-server/src/planning-hash-store.ts` exports `PLANNING_HASH_MAX_ROWS`, `planningDestinationKey`, `planningPageKey`, `PlanningHashStore`, `memoryPlanningHashStore`, `PlanningHashQuery`, and `bunPlanningHashStore`.
- `packages/mcp-server/src/preload.ts` exports preload constants, `BriefShape`, `RepoAccess`, `requireComplete`, `PreloadTimer`, `PreloadTimers`, `PreloaderDeps`, `Preloader`, and `startPreloader`. `packages/mcp-server/src/presence.ts` exports presence settings and bounds, `presenceFromEnv`, `PresenceEntry`, `PresenceInput`, `PublishOutcome`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, `PresenceQuery`, `PresenceHolder`, and `PresenceBoard`. `packages/mcp-server/src/programme-graph.ts` exports programme constants, `programmeFromEnv`, `Member`, `memberKey`, `MemberParse`, `parseMember`, `MemberRow`, `foldMembers`, `MemberFrontier`, `EstateFrontier`, and `estateFrontier`.

## Contracts

- `nodeArtifact` in `packages/mcp-server/src/node-artifact.ts` keeps only events with matching `node_id`, orders by `ts` string then by `prev`/`hash` links within equal timestamps, classifies by `payload.action`, maps non-`ok` mirror status to `failed`, and maps `dod` to `approved`, `refused`, or `warning` using status and reason sets.
- `NotionClient` in `packages/mcp-server/src/notion.ts` throws `NotionError` before any request when a write names a property outside `NOTION_WRITABLE`, normalises page ids from URLs or hex strings, GETs the page and compares its `data_source_id` parent to the configured id before `PATCH`, shapes values by the page's own property types, returns skipped properties from `writeShaped`, and truncates error bodies to 200 characters.
- `auditToolCalls` in `packages/mcp-server/src/observe.ts` orders fail-closed calls before fail-open calls, stops recording later calls as `allowed` after a denial, appends fail-open `denied` records and per-graph `batchNotDispatched` corrections, and `auditRefusal` returns one JSON-RPC error per request element. `normalizeRoute` and `toolLabel` return fixed fallback strings for unknown values. `createObservability` single-flights checkpoint and gauge reads, writes checkpoints to `<​path>.part` then renames, and returns `CheckpointWrite` instead of throwing from `writeCheckpoint`.
- `LeaderFence` in `packages/mcp-server/src/orchestration.ts` stores one lease per worktree path, denies `acquire` when `decideClaim` does not grant, checks surface, session, epoch, and lease id in `assertFresh`, and does not run the callback in `fencedWrite` when that check fails. `DelegationQueue.enqueue` throws on a duplicate pending id; `dequeue` and `fail` move entries to the dead-letter list.
- `OutboxFile` in `packages/mcp-server/src/outbox-file.ts` deduplicates by key with the last line winning on `read`, counts malformed lines, creates directories with mode `0o700` and files with `0o600`, rewrites through a pid-suffixed temp file and rename, and sets `durable` false after a failed save until a later save succeeds.
- `checkRecordMapping` in `packages/mcp-server/src/parity-gate.ts` returns `ok: false` for a truncated listing or an empty record set, and otherwise reports each unmatched record, unmatched document, unparseable name, and field mismatch. `runSample` counts a non-answering query as a miss and requires at least one query and `rate >= threshold`.
- Input parsers in `packages/mcp-server/src/phase-entry.ts`, `packages/mcp-server/src/phase-retrieval.ts`, `packages/mcp-server/src/planning-coedit.ts`, and `packages/mcp-server/src/programme-graph.ts` reject non-string, malformed, empty, or over-limit values by returning `{ ok: false, problem }` rather than throwing. `summarizeSimilar` computes cost statistics only over rows with non-null `cost_usd`. `PlanningBacklog.select` in `packages/mcp-server/src/planning-backlog.ts` remembers refused content by SHA-256 hash, orders by failure count then urgency, and caps selected and gated pages. `RepoAccess` in `packages/mcp-server/src/preload.ts` drops requests whose repo, branch, or graph id exceeds 256 characters, evicts the least recently seen repo at 256 repos, and `startPreloader` returns an inert handle when disabled. `PresenceBoard` in `packages/mcp-server/src/presence.ts` prunes expired entries on read and write and enforces total and per-surface caps only for new keys.

## Connections

- `packages/mcp-server/src/observe.ts` imports from `@​substrate/audit`, `@​substrate/observability`, and `@​substrate/evidence`, plus local `config.ts`, `metrics-history.ts`, `redact.ts`, `insights/route.ts`, `service.ts`, and `types.ts`. `packages/mcp-server/src/parity-gate.ts` imports from `@​substrate/corpus` and local `planes/lightrag.ts`; `packages/mcp-server/src/parity-run.ts` imports local `config.ts`, `parity-gate.ts`, `planes/lightrag-bulk.ts`, and `planes/lightrag.ts`.
- `packages/mcp-server/src/orchestration.ts` imports local `handoff.ts`, `lease.ts`, `repo-allowlist.ts`, and `types.ts`. `packages/mcp-server/src/planning-backlog.ts` imports `node:crypto`, local `docs-ingest.ts`, and `planning-hash-store.ts`, which also uses `node:crypto`. `packages/mcp-server/src/phase-retrieval.ts` imports local `redact.ts` and `repo-scope.ts`; `packages/mcp-server/src/plan-hint.ts` imports `anda/port.ts`; `packages/mcp-server/src/planning-coedit.ts` imports `repo-scope.ts`; `packages/mcp-server/src/preload.ts` imports local `brief.ts`, `config.ts`, and `redact.ts`; `packages/mcp-server/src/presence.ts` and `packages/mcp-server/src/programme-graph.ts` import local `types.ts`.
- `packages/mcp-server/src/notion.ts` and `packages/mcp-server/src/node-artifact.ts` have no imports in the given sources. `packages/mcp-server/src/outbox-file.ts` imports `node:fs` and `node:path`.

## Review notes

- Check changes to timestamp ordering and the `prev`/`hash` tie-break in `packages/mcp-server/src/node-artifact.ts`, since equal-timestamp groups fall back to ledger order on a cycle or broken link.
- Check any expansion of `NOTION_WRITABLE` or change to the parent comparison in `packages/mcp-server/src/notion.ts`, and that `writeShaped` still sends at most one `GET` and one `PATCH`.
- Check ordering, denial, and correction behaviour in `auditToolCalls` and the bounded label sets in `packages/mcp-server/src/observe.ts`, plus the single-flight checkpoint, flush, and plane-gauge paths in `createObservability`.
- Check epoch and lease-id handling in `LeaderFence` and duplicate, expiry, and dead-letter handling in `DelegationQueue` in `packages/mcp-server/src/orchestration.ts`.
- Check that `packages/mcp-server/src/parity-gate.ts` still fails on truncated listings and empty record sets, and that `packages/mcp-server/src/parity-run.ts` still prints only categorised plane failure reasons.
- Check caps, expiry, and key construction in `packages/mcp-server/src/preload.ts`, `packages/mcp-server/src/presence.ts`, `packages/mcp-server/src/planning-backlog.ts`, and `packages/mcp-server/src/planning-hash-store.ts`, and the snippet redaction-before-truncation order in `packages/mcp-server/src/phase-retrieval.ts`.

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

- `packages/mcp-server/src/node-artifact.ts`
- `packages/mcp-server/src/notion.ts`
- `packages/mcp-server/src/observe.ts`
- `packages/mcp-server/src/orchestration.ts`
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
