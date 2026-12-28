<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/49)","sourcesHash":"1bf85d3058af5a65565145cb8108c89ddc6e6fdd774c934af654915d267401d5","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts"]} -->
# packages/mcp-server/src (34/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` registers the later MCP tools on a server and provides standalone memory-bank, classification, quarantine, and contradiction logic.

## Interface

In `packages/mcp-server/src/mcp.ts` (part 3 of 3 only), `server.registerTool` registers tools forwarding to `substrate`: memory subscription (partially shown), `session_shadow_grant`/`session_shadow_read`, `presence_publish`/`presence_who`, `phase_find`, `court_file`/`court_rule`/`court_cases`, `blackboard_post`/`blackboard_read`/`blackboard_close`, `room_open`/`room_post`/`room_read`, `huddle_open`/`huddle_say`/`huddle_close`/`huddle_status`, `planning_section_write`/`planning_section_read`, `artefact_put`/`artefact_get`/`artefact_list`, `skill_lend_grant`/`skill_lend_status`/`skill_borrow`, `corpus_status`/`corpus_ingest`/`docs_feedback`/`docs_lightrag_query`/`docs_rag_state`, `coord_handoff`/`coord_handoff_verify`/`coord_handoff_ack`/`coord_handoff_list`/`coord_drift_scan`, `graph_resume`/`graph_continuum`/`graph_fence`, `fsm_contract_publish`/`fsm_contract_status`, `crew_status`/`crew_declare`, `memory_forget_plan`/`memory_forget_commit`, `migration_health`, `skills_propose`/`skills_approve`/`skills_list`, `worktree_list`, `session_registry`, `railway_list`/`railway_monitor`/`railway_scale_suggest`/`railway_cost`/`railway_scale`/`railway_deploy`, `fabric_status`/`fabric_optimize`/`fabric_compliance`, `warehouse_status`/`warehouse_search`/`warehouse_coverage`, `planning_status`/`planning_sessions`, `coord_reap_leases`, and `desktop_run`. Steering tools are registered only inside `if (substrate.steering.enabled)`, with nested `steering_message`/`steering_receipts`/`steering_mark_read` and `steering_phase_*` blocks; `insight_list`/`insight_run` only inside `if (substrate.config.insights)`. MCP clients invoke these; handlers are the callers of the `substrate.*` methods.

`packages/mcp-server/src/memory-banks.ts` exports `BANK_EDGE_KINDS`, `MAX_BANK_NAME`, `MAX_NEIGHBOUR_BANKS`, `MAX_EDGES_PER_BANK`, types `BankEdgeKind`/`BankKind`/`BankTopologyMode`/`MemoryBank`/`MemoryBankEdge`/`BankNeighbourRow`/`Neighbour`/`MemoryBankLinkWrite`/`MemoryBankStore`/`ParsedBank`/`BankRefusal`/`BankPolicy`/`BankCaller`/`BankLinkInput`/`BankLinkReply`/`BankListReply`, and functions `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`.

`packages/mcp-server/src/memory-class.ts` exports `MEMORY_CLASSES`, `MemoryClass`, `classByKind`, `classByText`, `ClassVerdict`, `classifyMemory`, `classTag`, `parseRetainClassMode`, `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `Classification`, `passesLuhn`, `classify`. `packages/mcp-server/src/memory-contradiction.ts` exports `ContradictionMode`, `parseContradictionMode`, `AssertionRow`, `ContradictionPair`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, `ContradictionPass`, `ContradictionPassDeps`, `runContradictionPass`. `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry`.

## Contracts

Most `mcp.ts` handlers map `reply.status === 200` to `json(reply.body)`, otherwise spread `json(reply.body)` with `isError: true`; `corpus_status`, `corpus_ingest`, and `docs_feedback` instead test `reply.ok`. `skill_lend_status` calls `substrate.skillLendStatus(isOperator)` synchronously. `docs_lightrag_query` checks `scopedDocsRefusal`, replays `getCachedRagResult`, uses `ragMachine.admitQuery`/`transition`/`recordSuccess`/`recordFailure`/`settleProbe`, retries `substrate.lightragQuery`, and falls back via `hindsightRagFallback`. `coord_handoff` returns `refusal(blocked)` when `bridgeBlock("handoff", null)` is non-null, returns `handoff-v2-disabled` when v2 fields are present and `substrate.config.handoffV2` is falsy, and sets `from` from `callerSurface ?? "claude-code"`. `skills_propose` checks `proposalBodySizeProblem` before `substrate.proposeSkill` and converts caught causes via `proposalFailure`, rethrowing when it returns null; `skills_approve`/`skills_list` similarly use `approvalFailure`. At the end, `if (isGuestSurface(callerSurface)) confineGuestTools(server, substrate, substrate.config.guests, callerSurface);` runs after all registrations in this part, then `return server`.

In `memory-banks.ts`, `linkBanks` returns `bank-topology-disabled` when `policy.mode === "off"`, `not-granted` for guest writers or writers with no allowed grant, `invalid` for unparsable names, self-links, weights outside `0..1` (NaN fails the negated check), unknown readers, or more than `MAX_READERS` readers, `repo-not-granted` when `caller.granted` rejects a repo bank, and `store-unavailable` when `store === null`. Ownership uses `caller.isOperator`, surface-name equality, or an existing row's `created_by` outside `policy.fanout`; only the `to_bank` owner may set its readers or mission. `writeMemoryBankLink` returning false yields `edge-limit`. `selectNeighbours` returns `[]` when `mayFollowEdges(surface)` is false, filters by base membership, operator-only fan-out, readers, and optional repo grant, sorts by descending weight then bank names, dedupes by target, and caps at `MAX_NEIGHBOUR_BANKS`. `listTopology` pages `listMemoryBanks` until `MAX_LISTED_BANKS` banks pass the repo filter, caps edges at `MAX_LISTED_EDGES`, and sets `truncated` when either source exceeded its cap.

In `memory-class.ts`, `classByKind` maps `decision` to `decision`, `warning` to `gotcha`, otherwise `fact`; `classifyMemory` lets kinds `decision`/`warning` win over text, otherwise uses `classByText` (decision, then preference, then gotcha) or the kind class. In `memory-classify.ts`, `classify` checks `redact(text) !== text` first (`secret`, `reviewable: false`), then email, phone, SSN, Luhn-confirmed card, and IBAN as `pii`, then speculative hedging only for kinds in `SPECULATION_APPLIES` (`decision`, `fact`); otherwise null. In `memory-contradiction.ts`, `detectContradictions` ignores duplicate ids and subjectless rows, groups by `assertionKey` (scope, kind, normalised subject), picks the newest by `created` then id as winner, and emits one pair per older row whose normalised text differs. `runContradictionPass` does no reads in `off` mode, only logs counts in `shadow`, and in `enforce` calls `revise` per pair, counting missing spaces or non-revised results as `pending`.

## Connections

`mcp.ts` depends on `substrate` methods and config, `z` schemas, `surfaceSchema`, `isGuestSurface`, `confineGuestTools`, `json`/`text`/`refusal` helpers, `ragMachine`, `getCachedRagResult`/`setCachedRagResult`, `hindsightRagFallback`, `augmentRagQuery`, `ragGraphCounts`, `ragRetryDelay`, fabric builders, steering helpers and inputs, and Railway types/helpers. `memory-banks.ts` imports `allowedForWriter`, `DEFAULT_GRANTS`, `MemoryGrant` from `memory-policy.ts`, `redact` from `redact.ts`, and `SURFACES` from `types.ts`. `memory-class.ts` imports `parsePlaneMode` from `planes/plane-kit.ts`. `memory-classify.ts` imports `redact` and types from `types.ts`. `memory-contradiction.ts` imports `spaceForSurface`, `NexusResult`, `ReviseInput` from `anda/port.ts` and `MemoryEntry` from `types.ts`. `memory-digest.test-support.ts` imports only `MemoryEntry`.

## Review notes

Check that new tools are registered before the final `confineGuestTools` call, that conditional blocks (`steering.enabled`, nested messaging/phase flags, `insights`) still gate registration, and that handlers use the correct success test (`status === 200` versus `reply.ok`) for their substrate method. Check `docs_lightrag_query` cache, probe settlement in `finally`, and non-retry on circuit-open/timeout, and that `railwayWrite` still records via `substrate.emit(...).catch(() => undefined)`. For `memory-banks.ts`, check reader, fan-out, repo-grant, and edge-limit paths together, since `selectNeighbours` and `linkBanks` enforce different subsets. For `memory-classify.ts`, check pattern additions against false positives in email/phone/card detection and the `decision`/`fact`-only speculation gate. For `memory-contradiction.ts`, check normalisation parity with any external implementation and winner selection when `created` is unparsable.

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
