<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/52)","sourcesHash":"a550fbbd1a3d89b426b64e102c58c761c2bdb775299ed1cfc5e1ba9520714bf7","sourceSha":"2583958c0de05bea6be45b6ec75cc3aa4be868cc","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts"]} -->
# packages/mcp-server/src (36/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` registers MCP tools that delegate to a substrate service and provides pure memory-bank, classification, contradiction, and digest logic used by memory handling.

## Interface

In the seen fragment of `packages/mcp-server/src/mcp.ts`, `server.registerTool` registers court (`court_rule`, `court_cases`), blackboard, Delta room, huddle, planning-section, artefact, skill-lending, corpus/docs, handoff, graph-resume/continuum, FSM-contract, crew, lease-fence, governed-forget, drift, migration-health, skills, worktree, session-registry, Railway, fabric, warehouse, planning, steering, desktop, insight, context, `next_action`, mesh, client-registry, and memory-space tools. Handlers mostly forward `callerSurface`, `isOperator`, and parsed arguments to `substrate.*` methods; steering tools are registered only when `substrate.steering.enabled`, insight tools only when `substrate.config.insights`, and dataplane tools only when `substrate.dataplane !== null`. At the end, tools are confined for `ANONYMOUS_SURFACE` and guest surfaces.

`packages/mcp-server/src/memory-banks.ts` exports `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, bank/edge/store types, and limits such as `MAX_NEIGHBOUR_BANKS` and `MAX_EDGES_PER_BANK`. `packages/mcp-server/src/memory-class.ts` exports `MEMORY_CLASSES`, `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, and `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `Classification`, `passesLuhn`, and `classify`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, and `runContradictionPass`. `packages/mcp-server/src/memory-digest.ts` exports `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard`, `matchesSubscription`, `digestSince`, and `selectDigest`. `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry`.

## Contracts

In `packages/mcp-server/src/mcp.ts`, most handlers return `json(reply.body)` on success and spread the same JSON with `isError: true` otherwise; success is `status === 200` for many tools, `status <​ 300` for `room_post`, and `reply.ok` for `corpus_status`, `corpus_ingest`, `docs_feedback`, and `context_peek`. Some tools pre-gate before delegating, including `docs_feedback`, `docs_lightrag_query`, `coord_handoff`, `coord_handoff_list`, `planning_status`, `skills_propose`, and `worktree_list`.

`packages/mcp-server/src/memory-banks.ts` refuses when topology mode is `off`, the writer is a guest, or the writer has no write grant; `linkBanks` also refuses invalid bank names, self-links, weights outside `0..1` including `NaN`, unknown or guest readers, more than 64 readers, ungranted repo banks, missing store, non-owner linkage, and the per-bank edge limit reported by `writeMemoryBankLink`. `selectNeighbours` returns none for guests, unknown surfaces, or unauthenticated callers, filters by base bank, operator-only fan-out status, readers, and repo grant, then sorts by weight and bank names and caps distinct targets at `MAX_NEIGHBOUR_BANKS`.

`packages/mcp-server/src/memory-classify.ts` checks in order: redactor change, personal email, phone, SSN shape, Luhn-valid card candidates, IBAN shape, then speculative language only for `decision` and `fact`. `packages/mcp-server/src/memory-contradiction.ts` keys rows by scope, kind, and normalized subject, ignores missing/empty subjects and duplicate ids, picks the newest row per key by `created` then id, and emits one pair per older row whose normalized text differs. `runContradictionPass` reads and writes nothing in `off` mode, only logs counts in `shadow`, and counts failed or spaceless revises as pending in `enforce`.

`packages/mcp-server/src/memory-digest.ts` requires an already-canonical scope, validates kinds against `MEMORY_KINDS`, trims and lowercases subject prefixes up to 120 chars, caps each surface at 20 subscriptions, limits digest matches to the later of subscription `since` and 24 hours before now, excludes superseded/expired entries, deduplicates by id, and returns at most 8 entries.

## Connections

`packages/mcp-server/src/mcp.ts` depends on `substrate` methods, `z` schemas, helpers such as `json`, `text`, `refusal`, `bridgeBlock`, and feature modules for fabric, planning steering, insights, context windows, clients, memory spaces, Railway errors, and dataplane tools. `packages/mcp-server/src/memory-banks.ts` imports from `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-class.ts` imports `parsePlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`. `packages/mcp-server/src/memory-classify.ts` imports `redact` and types. `packages/mcp-server/src/memory-contradiction.ts` imports `spaceForSurface` and nexus types from `packages/mcp-server/src/anda/port.ts`. `packages/mcp-server/src/memory-digest.ts` imports `canonicalMemoryScope`, `ParseOutcome`, and core types.

## Review notes

Check that new tools in `packages/mcp-server/src/mcp.ts` are registered before the final anonymous/guest confinement calls and use the intended success predicate and `isError` mapping. Check conditional tools for both enabled and disabled registration paths. In bank, contradiction, and digest changes, verify caps, refusal reasons, ordering, deduplication, and time-window boundaries. In classifier changes, verify check order, impersonal-email exclusions, phone/card guards, and that speculative matching remains limited to `decision` and `fact`.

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
