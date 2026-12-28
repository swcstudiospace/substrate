<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/50)","sourcesHash":"dbf4f96e3cdcde8025417f62d6c5f0a58b0c665fdc7481898dfdb1694db1355e","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts"]} -->
# packages/mcp-server/src (35/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` registers the later MCP tools in `packages/mcp-server/src/mcp.ts` and provides standalone memory-bank, classification, contradiction, and digest logic used by memory features.

## Interface

- `packages/mcp-server/src/mcp.ts` (part 3 only): `server.registerTool` calls for `session_shadow_read`; `presence_publish`, `presence_who`; `phase_find`; `court_file`, `court_rule`, `court_cases`; `blackboard_post`, `blackboard_read`, `blackboard_close`; `room_open`, `room_post`, `room_read`; `huddle_open`, `huddle_say`, `huddle_close`, `huddle_status`; `planning_section_write`, `planning_section_read`; `artefact_put`, `artefact_get`, `artefact_list`; `skill_lend_grant`, `skill_lend_status`, `skill_borrow`; `corpus_status`, `corpus_ingest`, `docs_feedback`, `docs_lightrag_query`, `docs_rag_state`; `coord_handoff`, `coord_handoff_verify`, `coord_handoff_ack`, `coord_handoff_list`, `coord_drift_scan`; `graph_resume`, `graph_continuum`, `graph_fence`; `fsm_contract_publish`, `fsm_contract_status`; `crew_status`, `crew_declare`; `memory_forget_plan`, `memory_forget_commit`; `migration_health`; `skills_propose`, `skills_approve`, `skills_list`; `worktree_list`; `session_registry`; `railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`, `railway_scale`, `railway_deploy`; `fabric_status`, `fabric_optimize`, `fabric_compliance`; `warehouse_status`, `warehouse_search`, `warehouse_coverage`; `planning_status`, `planning_sessions`; `coord_reap_leases`; `desktop_run`. Steering tools are registered only inside conditionals. The fragment opens mid-registration before `session_shadow_read`.
- `packages/mcp-server/src/memory-banks.ts`: `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, plus bank/edge/store/policy types and limits.
- `packages/mcp-server/src/memory-class.ts`: `MEMORY_CLASSES`, `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, `ClassTally`.
- `packages/mcp-server/src/memory-classify.ts`: `passesLuhn`, `classify`.
- `packages/mcp-server/src/memory-contradiction.ts`: `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, `runContradictionPass`.
- `packages/mcp-server/src/memory-digest.ts`: `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard`, `matchesSubscription`, `digestSince`, `selectDigest`. `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry()`.

## Contracts

- Most `mcp.ts` handlers delegate to `substrate.*` with `callerSurface` and sometimes `isOperator`; they return `json(reply.body)` when `reply.status === 200` (or `reply.ok` for corpus/docs tools) and otherwise spread that body with `isError: true`. Any enforcement inside `substrate.*` is not shown here.
- `docs_lightrag_query` is implemented inline: it checks `substrate.scopedDocsRefusal`, checks an idempotency cache, calls `ragMachine.admitQuery`, handles probe settlement in `finally`, retries `substrate.lightragQuery`, caches non-partial successes differently from degraded/fallback results, and falls back via `hindsightRagFallback`.
- `coord_handoff` applies `bridgeBlock` and `substrate.scopedWriteRefusal` before calling `substrate.handoff`, sets `from` from `callerSurface ?? "claude-code"`, and rejects v2 fields when `substrate.config.handoffV2` is false. `skills_propose` checks `proposalBodySizeProblem` before delegating and maps caught causes through `proposalFailure`; `skills_approve`/`skills_list` use `approvalFailure`.
- Registration is conditional: insight tools only when `substrate.config.insights` is truthy; steering tools only when `substrate.steering.enabled`, with nested checks for messaging and phase config. At the end, `isGuestSurface(callerSurface)` triggers `confineGuestTools(server, substrate, substrate.config.guests, callerSurface)` before `return server`.
- `memory-banks.ts`: names must parse under the configured prefix; self-links, out-of-range weights (including `NaN` via negated check), unknown/guest readers, excessive readers, and ungranted repo banks are refused. `linkBanks` requires the topology gate, ownership of `from_bank`, and ownership of `to_bank` before setting its readers/mission; `store === null` and edge-limit `false` return typed refusals. `selectNeighbours` returns none for guests/unknown surfaces, filters by base bank, readers, repo grant, and operator-only fan-out status, sorts by weight then names, dedupes targets, and caps at `MAX_NEIGHBOUR_BANKS`.
- `memory-class.ts`: `decision`/`warning` kinds force their class; otherwise text precedence is decision, then preference, then gotcha, else the kind class stands.
- `memory-classify.ts`: `classify` checks secret first by comparing `redact(text)` to the input, then email/phone/SSN/payment-card/IBAN PII, then speculative wording only for `decision` and `fact`. Card candidates require `passesLuhn` and 13–19 digits. Secret results have `reviewable: false`; PII and speculative results have `reviewable: true`.
- `memory-contradiction.ts`: entries without a normalised subject have no key; duplicate ids are ignored; within each scope/kind/subject key the newest by `created` then id wins, and each older entry with different normalised text yields one pair. `runContradictionPass` reads nothing when off, only logs counts when shadow, and in enforce mode counts invalid writer spaces or failed revises as pending.
- `memory-digest.ts`: subscriptions require an already-canonical scope, valid kinds, and a 1–120 character prefix; `DigestBoard` caps each surface at 20 subscriptions; digest selection excludes superseded/expired entries, dedupes by id, sorts newest first, and caps at 8 within a 24-hour window.

## Connections

- `mcp.ts` depends on the injected/constructed `server`, `substrate` methods and config, `callerSurface`, `isOperator`, `z`, `surfaceSchema`, `json`/`text`/`refusal` helpers, and helpers including `isGuestSurface`, `confineGuestTools`, `ragMachine`, `getCachedRagResult`, `setCachedRagResult`, `hindsightRagFallback`, `lightragReply`, `gatherFabricFacts`, `buildFabricStatus`, `buildFabricSuggestions`, `buildFabricCompliance`, steering queue/list/acknowledge functions, and Railway types/errors.
- `memory-banks.ts` imports from `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`. `memory-contradiction.ts` imports from `packages/mcp-server/src/anda/port.ts` and `packages/mcp-server/src/types.ts`. `memory-digest.ts` imports from `packages/mcp-server/src/memory-scope.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts`.

## Review notes

- Check any new `mcp.ts` tool uses the correct reply convention (`status === 200` versus `ok`), forwards the intended identity arguments, and is registered before the final guest-confinement call.
- Check conditional registrations and dynamic descriptions/annotations derived from `callerSurface`, operator lists, and config, since they change the exposed tool surface per caller.
- For the pure modules, test boundary values directly: bank caps and ownership branches, classifier pattern order and Luhn limits, contradiction ordering/tie-breaks and duplicate ids, digest caps/windows, and class precedence when kind and text disagree.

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

- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/memory-banks.ts`
- `packages/mcp-server/src/memory-class.ts`
- `packages/mcp-server/src/memory-classify.ts`
- `packages/mcp-server/src/memory-contradiction.ts`
- `packages/mcp-server/src/memory-digest.test-support.ts`
- `packages/mcp-server/src/memory-digest.ts`
