<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/52)","sourcesHash":"ae40a459b4b77a6201fa1eea4305150b222a0e6a3996ba30285fa753eb9d18ba","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts","packages/mcp-server/src/memory-forget-plane.ts"]} -->
# packages/mcp-server/src (36/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` registers the later MCP tools on a server and provides pure or store-backed helpers for memory banks, classification, quarantine, contradiction detection, digests and forget-plane deletion.

## Interface

In `packages/mcp-server/src/mcp.ts` (part 3 of 3 only), `server.registerTool` registers court (`court_rule`, `court_cases`), blackboard, Delta room, huddle, planning-section, artefact, skill-lending, corpus, docs, handoff, graph, FSM-contract, crew, lease-fence, memory-forget, skills-registry, worktree, session-registry, Railway, fabric, warehouse, planning, steering, desktop, insight, context, mesh and client/memory-space tools; definitions before and after this slice were not seen. Most handlers call a `substrate.*` method with `callerSurface` and sometimes `isOperator`, then return `json(reply.body)` or the same body with `isError: true`. `packages/mcp-server/src/memory-banks.ts` exports `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, the `MemoryBankStore` interface and bank/edge types. `packages/mcp-server/src/memory-class.ts` exports `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode` and `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `classify` and `passesLuhn`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks` and `runContradictionPass`. `packages/mcp-server/src/memory-digest.ts` exports `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard`, `matchesSubscription`, `digestSince` and `selectDigest`. `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry`. `packages/mcp-server/src/memory-forget-plane.ts` exports `ForgetUnavailableError`, `forgetDocumentId` and `planeDeleteFor`.

## Contracts

In `packages/mcp-server/src/mcp.ts`, most handlers treat only status `200` as success, `room_post` treats status `<​300` as success, and corpus/docs handlers branch on `reply.ok`; `coord_handoff` returns early on `bridgeBlock` and `scopedWriteRefusal`, and returns an error body without calling `substrate.handoff` when v2 fields are present while `substrate.config.handoffV2` is false. `skills_propose` checks `proposalBodySizeProblem(request)` before calling `substrate.proposeSkill`, and maps caught causes through `proposalFailure` or `approvalFailure` where used. Steering tools are registered only when `substrate.steering.enabled`, with nested registration for messaging and phase variants; insight tools only when `substrate.config.insights` is truthy; dataplane tools only when `substrate.dataplane !== null`; anonymous and guest confinement calls appear after all registrations in this slice.

In `packages/mcp-server/src/memory-banks.ts`, `linkBanks` and `listTopology` refuse when mode is `off`, the writer is a guest or lacks a write grant, names or weights or readers are invalid, a bank links to itself, a repo grant fails, the store is null, ownership fails, or the store reports the per-bank edge limit reached. `selectNeighbours` returns none for null, guest or unknown surfaces, filters by base bank, operator-only fan-out status, readers and optional repo grant, sorts by weight then names, deduplicates targets and caps at `MAX_NEIGHBOUR_BANKS`. In `packages/mcp-server/src/memory-class.ts`, kind `decision` or `warning` overrides text classification; otherwise text rules apply in decision, preference, gotcha order. In `packages/mcp-server/src/memory-classify.ts`, `classify` checks redactor change first, then email, phone, SSN, Luhn-checked card and IBAN patterns, then speculative wording only for `decision` and `fact`; the secret result has `reviewable: false`, the others shown have `reviewable: true`. In `packages/mcp-server/src/memory-contradiction.ts`, rows without a normalised subject are ignored, duplicate ids are ignored, the newest row per scope/kind/subject key wins, and `runContradictionPass` returns zeroed counts in `off` mode without calling `rows`. In `packages/mcp-server/src/memory-digest.ts`, non-canonical scopes, invalid kinds and empty or over-long subject prefixes are refused; `DigestBoard.subscribe` returns `false` at 20 subscriptions per surface; `selectDigest` excludes superseded and expired entries, deduplicates by id and caps at 8. In `packages/mcp-server/src/memory-forget-plane.ts`, missing config, VM-guest status or missing document id returns a skipped success, `not-found` returns absent success, and timeout, network, server and rate-limit kinds are the retryable failures.

## Connections

`packages/mcp-server/src/memory-banks.ts` imports from `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/redact.ts` and `packages/mcp-server/src/types.ts`, and depends on an injected `MemoryBankStore`. `packages/mcp-server/src/memory-class.ts` imports `packages/mcp-server/src/planes/plane-kit.ts`. `packages/mcp-server/src/memory-classify.ts` imports `packages/mcp-server/src/redact.ts` and types from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-contradiction.ts` imports `packages/mcp-server/src/anda/port.ts` and `packages/mcp-server/src/types.ts`, and calls injected `rows` and `revise` functions. `packages/mcp-server/src/memory-digest.ts` imports `packages/mcp-server/src/memory-scope.ts`, `packages/mcp-server/src/repo-scope.ts` and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-forget-plane.ts` imports `packages/mcp-server/src/memory-retain.ts`, `packages/mcp-server/src/memory-forget.ts` and `packages/mcp-server/src/planes/hindsight.ts`. The `packages/mcp-server/src/mcp.ts` slice references `substrate`, `server`, `json`, `text`, `z`, helper functions and constants whose definitions are outside the part shown.

## Review notes

Check any change to status handling in `packages/mcp-server/src/mcp.ts`, because success predicates differ by tool (`200`, `<​300`, `reply.ok`). Check conditional registration and the final confinement calls together, since later registrations would escape the ordering visible here. Check whether handlers pass `callerSurface` and `isOperator` unchanged to `substrate`. In `packages/mcp-server/src/memory-banks.ts`, check ownership with missing rows, fan-out banks and operator callers without a surface. In `packages/mcp-server/src/memory-classify.ts` and `packages/mcp-server/src/memory-class.ts`, check regex changes against version-like strings, dates, quoted text and the `decision`/`warning` override. In `packages/mcp-server/src/memory-contradiction.ts`, check date parsing, id tie-breaks and normalisation parity with any other implementation. In `packages/mcp-server/src/memory-digest.ts`, check the strict `>` window boundary and newest-first ordering for equal `created` values.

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
- `packages/mcp-server/src/memory-forget-plane.ts`
