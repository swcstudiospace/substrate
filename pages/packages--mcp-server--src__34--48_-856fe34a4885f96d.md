<!-- openwiki:v1 {"module":"packages/mcp-server/src (34/48)","sourcesHash":"1bf85d3058af5a65565145cb8108c89ddc6e6fdd774c934af654915d267401d5","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts"]} -->
# packages/mcp-server/src (34/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase exposes substrate operations as MCP tools and implements deterministic rules for memory-bank topology, memory classification and quarantine, contradiction detection, and digest test fixtures.

## Interface

- `packages/mcp-server/src/mcp.ts` (part 3 of 3 only): calls `server.registerTool` for tools including `session_shadow_*`, `presence_*`, `phase_find`, `court_*`, `blackboard_*`, `room_*`, `huddle_*`, `planning_section_*`, `artefact_*`, `skill_*`, `corpus_*`, `docs_*`, `coord_*`, `graph_*`, `fsm_*`, `crew_*`, `memory_forget_*`, `skills_*`, `worktree_list`, `session_registry`, `railway_*`, `fabric_*`, `warehouse_*`, `planning_*`, `steering_*`, `desktop_run`, and, conditionally, `insight_*`. Most handlers delegate to `substrate.<​method>(callerSurface, …)` and return `json(reply.body)`, adding `isError: true` when `reply.status !== 200`; some use `reply.ok`, a local reply helper, or direct `json(...)`. It returns `server` after conditionally calling `confineGuestTools`.
- `packages/mcp-server/src/memory-banks.ts`: exports `BANK_EDGE_KINDS`, `MAX_BANK_NAME`, `MAX_NEIGHBOUR_BANKS`, `MAX_EDGES_PER_BANK`, `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, and bank/store/policy/caller types.
- `packages/mcp-server/src/memory-class.ts`: exports `MEMORY_CLASSES`, `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, and `ClassTally`.
- `packages/mcp-server/src/memory-classify.ts`: exports `classify` and `passesLuhn`, plus the `Classification` type.
- `packages/mcp-server/src/memory-contradiction.ts`: exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, and `runContradictionPass`.
- `packages/mcp-server/src/memory-digest.test-support.ts`: exports `DEFAULT_ROW` and `entry(over)` for constructing `MemoryEntry` fixtures.

## Contracts

- In `packages/mcp-server/src/mcp.ts`, several tools are registered only under conditions in the code: insights under `substrate.config.insights`, steering under `substrate.steering.enabled`, messaging under `substrate.config.steeringMessaging.enabled`, and phase steering under `substrate.config.steeringPhases.enabled`. The guest-confinement call is placed after the other registrations shown. Operator-only handlers pass the captured `isOperator` value to `substrate`; other handlers pass only `callerSurface` and arguments.
- `linkBanks` in `packages/mcp-server/src/memory-banks.ts` refuses when the mode is `off`, the writer is a guest or lacks a write grant, either bank name fails `parseBankName`, the banks are identical, `weight` is outside 0–1, a reader is not `*` or a known non-guest surface, readers exceed 64, a repo bank's repository is not granted, or the store is `null`. Non-operators must own `from_bank`; only the owner of `to_bank` may set its readers or mission. If `writeMemoryBankLink` returns `false`, it returns an `edge-limit` refusal. `listTopology` slices banks to 500 and edges to 2000 and sets `truncated` when more were found.
- `selectNeighbours` returns no neighbours for guests, `null`, or unknown surfaces; it filters to one hop from `base`, excludes banks already in `base`, requires the surface or `*` in `readers`, applies the optional repository grant check, requires `by_operator` for banks in `operatorOnly`, sorts by descending weight then names, deduplicates targets, and caps results at `MAX_NEIGHBOUR_BANKS`.
- `classifyMemory` in `packages/mcp-server/src/memory-class.ts` lets kinds `decision` and `warning` determine the class; otherwise it uses `classByText` (checked in the order decision, preference, gotcha over subject plus text) and falls back to `classByKind`.
- `classify` in `packages/mcp-server/src/memory-classify.ts` checks, in order, redactor changes (secret, `reviewable: false`), personal email, phone, SSN, Luhn-passing card candidates, IBAN, and then speculative wording only for kinds `decision` and `fact`; it returns `null` when none match. Impersonal email patterns are skipped.
- `packages/mcp-server/src/memory-contradiction.ts` keys rows by `scope|kind|normalized subject`, returning `null` for missing or empty subjects; duplicate ids and keyless rows are ignored. Per key, the newest row by parsed `created` then `id` is the winner, and every older row whose normalized text differs becomes one pair. `runContradictionPass` does no reads in `off` mode, only logs counts in `shadow`, and in `enforce` calls `revise` with idempotency key `contradiction:<​older>:<​newer>`; a null space or a non-revised result increments `pending`. `withContradictionMarks` mutates nothing and only marks entries in `enforce` mode.

## Connections

- `packages/mcp-server/src/mcp.ts` depends on the injected `server`, `substrate`, `callerSurface`, `isOperator`, and helpers and constants referenced in this part, including `json`, `text`, `refusal`, `bridgeBlock`, `isGuestSurface`, `confineGuestTools`, `surfaceSchema`, `z`, `ragMachine`, cache helpers, fabric builders, steering helpers, and Railway error/gate types.
- `packages/mcp-server/src/memory-banks.ts` imports `allowedForWriter`, `DEFAULT_GRANTS` and `MemoryGrant` from `packages/mcp-server/src/memory-policy.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`; persistence goes through the `MemoryBankStore` interface.
- `packages/mcp-server/src/memory-class.ts` imports `parsePlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`. `packages/mcp-server/src/memory-classify.ts` imports `redact` and types from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-contradiction.ts` imports `spaceForSurface` and Anda port types from `packages/mcp-server/src/anda/port.ts` and `MemoryEntry` from `packages/mcp-server/src/types.ts`.

## Review notes

- When changing `packages/mcp-server/src/mcp.ts`, check that new tools are registered before the guest-confinement call, that conditional registration matches the intended flag, that operator tools actually forward `isOperator`, and that the reply convention (`status === 200` vs `ok` vs direct `json`) matches the shape returned by the substrate method called.
- Check input limits in the `z` schemas against what the substrate methods accept; the handler code in this part often forwards arguments without further validation.
- When changing bank rules, test guest and unknown surfaces, fan-out repo/topic banks, ownership of unregistered banks, repository grants, and the edge cap, since `linkBanks` creates only the banks the caller owns.
- When changing the regexes in `packages/mcp-server/src/memory-class.ts` or `packages/mcp-server/src/memory-classify.ts`, test ordering and false positives, since the first matching rule determines the outcome.
- When changing contradiction logic, keep `normalizeAssertion`, `assertionKey`, ordering, and the SQL-side rule the header describes in agreement, and test duplicate ids, unparseable `created` values, and repeated text under one key.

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
