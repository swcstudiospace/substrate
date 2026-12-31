<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/52)","sourcesHash":"6beb280a4d1dc0fd3a7687c0598dcdc1a646b341c7dca2ff79455e630aa878d2","sourceSha":"e08d23b963498fbd672d976f2fc377982b5c45b5","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts"]} -->
# packages/mcp-server/src (36/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice registers the later MCP tools in `packages/mcp-server/src/mcp.ts` and implements supporting memory-bank topology, classification, quarantine, contradiction, and digest logic for retained memory.

## Interface

In `packages/mcp-server/src/mcp.ts` part 3 only, `server.registerTool` registers court (`court_rule`, `court_cases`, plus the preceding partial handler), blackboard, Delta room, huddle, planning-section, artefact, skill-lending, corpus, docs, handoff, graph-resume/continuum, FSM-contract, crew, fence, forget, drift, skills, worktree, session-registry, Railway, fabric, warehouse, planning, steering, desktop, insight, context-peek, `next_action`, mesh, and registry-description tools. Handlers delegate mainly to `substrate.*` methods with `callerSurface` and, for some tools, `isOperator`; a few call helpers such as `queryLightragThroughRag`, `ragMachine.snapshot`, `gatherFabricFacts`, `clientRegistry`, or `spaceRegistry`. Conditional blocks register steering, dataplane, and insight tools; no caller outside this fragment is shown.

`packages/mcp-server/src/memory-banks.ts` exports `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, bank/edge types, `MemoryBankStore`, and limits including `MAX_BANK_NAME`, `MAX_NEIGHBOUR_BANKS`, and `MAX_EDGES_PER_BANK`. `packages/mcp-server/src/memory-class.ts` exports `MEMORY_CLASSES`, `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, and `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `Classification`, `passesLuhn`, and `classify`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, and `runContradictionPass`. `packages/mcp-server/src/memory-digest.ts` exports subscription parsing, `DigestBoard`, `matchesSubscription`, `digestSince`, and `selectDigest`. `packages/mcp-server/src/memory-digest.test-support.ts` exports the `DEFAULT_ROW` fixture and `entry` builder.

## Contracts

Most `mcp.ts` handlers return `json(reply.body)` on status 200, otherwise the same body with `isError: true`; `room_post` accepts any status below 300, corpus-style handlers check `reply.ok`, and `desktop_run` returns text plus PNG image blocks. Some handlers add local gates before delegation, including repo/docs scope refusals in `docs_feedback`, `docs_lightrag_query`, `planning_status`, and `coord_handoff_list`, and `bridgeBlock`, scoped-write, and handoff-v2 checks in `coord_handoff`. `skills_propose` checks `proposalBodySizeProblem` before calling the substrate and converts only recognised failures via `proposalFailure`; unrecognised causes are rethrown.

`linkBanks` in `packages/mcp-server/src/memory-banks.ts` refuses when topology is off, the writer is a guest or lacks a write grant, either bank name is invalid, the banks are identical, weight is outside 0–1 including NaN, readers are unknown surfaces, reader lists exceed 64, a repo is not granted, the store is null, ownership checks fail, or the store reports the 32-edge limit. `listTopology` applies the same gate and store check, filters repo banks by grant for non-operators, and slices banks and edges at 500 and 2000 with `truncated` when exceeded. `selectNeighbours` returns none for guests, unknown surfaces, or null callers; otherwise it keeps one-hop, reader-allowed, non-base targets, ordered by descending weight then names, capped at four.

In `packages/mcp-server/src/memory-class.ts`, kinds `decision` and `warning` force their kind class; otherwise text classification in decision, preference, gotcha order wins over the kind default. In `packages/mcp-server/src/memory-classify.ts`, a redaction change classifies as non-reviewable `secret` before PII checks for personal email, phone, SSN, Luhn-valid card, and IBAN patterns; speculation is checked only for `decision` and `fact`. `detectContradictions` in `packages/mcp-server/src/memory-contradiction.ts` ignores duplicate ids and subjectless rows, groups by scope, kind, and normalised subject, lets the newest row by creation time then id win, and emits one pair per older row with differing normalised text. `runContradictionPass` reads nothing when off, only detects and logs counts in shadow, and in enforce counts an unmappable writer space or unsuccessful revise as pending.

`parseSubscription` in `packages/mcp-server/src/memory-digest.ts` requires an already-canonical scope, validates and deduplicates kinds, and trims and lowercases a 1–120 character subject prefix. `DigestBoard` caps each surface at 20 distinct subscriptions; replacing one resets its `since`. `matchesSubscription` enforces scope, kind, subject prefix, and a window bounded by both `since` and the last 24 hours; `selectDigest` excludes superseded and expired entries, deduplicates by id, sorts newest first, and caps output at eight.

## Connections

`packages/mcp-server/src/memory-banks.ts` depends on `allowedForWriter`, `DEFAULT_GRANTS`, and `MemoryGrant` from `packages/mcp-server/src/memory-policy.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`, plus the injected `MemoryBankStore`. `packages/mcp-server/src/memory-class.ts` uses `parsePlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`. `packages/mcp-server/src/memory-classify.ts` uses `redact` and memory types. `packages/mcp-server/src/memory-contradiction.ts` uses `spaceForSurface`, `NexusResult`, and `ReviseInput` from `packages/mcp-server/src/anda/port.ts`. `packages/mcp-server/src/memory-digest.ts` uses `canonicalMemoryScope`, `ParseOutcome`, and core memory types. The `mcp.ts` fragment depends on the surrounding `substrate`, `server`, `callerSurface`, `isOperator`, Zod schemas, and numerous helper identifiers whose definitions are outside the given part.

## Review notes

Check any change to status handling, especially the divergence between status-200, status-below-300, and `reply.ok` tools, and confirm operator-only tools still pass `isOperator` where the substrate call expects it. Verify conditional registration and the final anonymous/guest confinement calls remain after all registrations. In the memory modules, recheck guest and operator fan-out handling in bank selection, ownership before any readers or mission update, normalisation changes affecting both contradiction keys and text comparison, redaction-first ordering in quarantine classification, and digest behaviour when grants, timestamps, or subscription caps change.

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
