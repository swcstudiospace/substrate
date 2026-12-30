<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/52)","sourcesHash":"34efe780e4ef205b80a89aa6169a3269db5246b22b9f64be124cb95e4d6985e2","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/mcp.ts","packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts","packages/mcp-server/src/memory-forget-plane.ts"]} -->
# packages/mcp-server/src (36/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` registers the later MCP tools in `packages/mcp-server/src/mcp.ts` and implements supporting memory-bank, classification, contradiction, digest and forget-plane logic.

Interface

- `packages/mcp-server/src/mcp.ts` (part 3 only) calls `server.registerTool` for court, blackboard, Delta room, huddle, planning-section, artefact, skill-lending, corpus/docs, handoff, graph-resume/continuum, FSM contract, crew, fence, governed-forget, drift/migration, skills, worktree/session registries, Railway, fabric, warehouse, planning, steering, desktop, insight, context, next-action, mesh and client/memory-space tools; handlers mostly delegate to `substrate.*`. It ends by conditionally calling `registerDataplaneTools`, `confineTools`, `confineGuestTools`, then `return server`.
- `packages/mcp-server/src/memory-banks.ts` exports `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, bank/edge types, `MemoryBankStore`, and limits.
- `packages/mcp-server/src/memory-class.ts` exports `MEMORY_CLASSES`, `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, `ClassTally`.
- `packages/mcp-server/src/memory-classify.ts` exports `passesLuhn` and `classify`.
- `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, `runContradictionPass`.
- `packages/mcp-server/src/memory-digest.ts` exports subscription parsing, `DigestBoard`, `matchesSubscription`, `digestSince`, `selectDigest` and caps; `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry`.
- `packages/mcp-server/src/memory-forget-plane.ts` exports `ForgetUnavailableError`, `forgetDocumentId`, `planeDeleteFor` and `ForgetPlaneOptions`.

Contracts

- Most `mcp.ts` handlers map `reply.status === 200` to `json(reply.body)`, otherwise spread `json(reply.body)` with `isError: true`; exceptions include `room_post` accepting `<​ 300`, corpus/docs tools checking `reply.ok`, `coord_drift_scan`/`worktree_list` checking `outcome.ok`, and `desktop_run` returning image content blocks.
- `linkBanks` refuses when mode is `off`, writer is guest-prefixed or ungranted, names are invalid/self-linked, weight is outside 0–1, readers are unknown/guest, repo grants fail, store is `null`, ownership fails, or `writeMemoryBankLink` returns `false`. `selectNeighbours` returns none for guests/unknown surfaces and caps picks at `MAX_NEIGHBOUR_BANKS`.
- `classifyMemory` lets kinds `decision`/`warning` override text classification. `classify` checks `redact(text) !== text` first, then email, phone, SSN, Luhn-validated card and IBAN patterns, then speculative wording only for `decision`/`fact`.
- `detectContradictions` ignores duplicate ids and subject-less rows, groups by scope/kind/normalised subject, and emits pairs only when an older normalised text differs from the newest row's. `runContradictionPass` does nothing in `off`, logs counts only in `shadow`, and counts failed or spaceless revises as `pending` in `enforce`.
- `parseSubscription` requires the scope to already be canonical; `DigestBoard.subscribe` returns `false` at 20 subscriptions per surface. `selectDigest` drops superseded/expired entries, deduplicates by id and caps at 8.
- `planeDeleteFor` returns skipped results for no config, VM guest or no document id; maps `false`/`not-found` deletes to absent success, and other errors to `ok: false` with `retryable` only for timeout, network, server or rate-limit kinds.

Connections

- `mcp.ts` depends on the injected `server`, `substrate`, `callerSurface`, `isOperator` and helpers such as `json`, `refusal`, `bridgeBlock` and config values visible in this slice.
- `memory-banks.ts` imports `memory-policy.ts`, `redact.ts`, `types.ts`. `memory-class.ts` imports `planes/plane-kit.ts`. `memory-classify.ts` imports `redact.ts` and `types.ts`. `memory-contradiction.ts` imports `anda/port.ts` and `types.ts`. `memory-digest.ts` imports `memory-scope.ts`, `repo-scope.ts`, `types.ts`. `memory-forget-plane.ts` imports `memory-retain.ts`, `memory-forget.ts`, `planes/hindsight.ts`, `types.ts`.

Review notes

- Check any change to status/`ok` mapping, conditional registration (`substrate.steering.enabled`, nested steering flags, `substrate.config.insights`, `substrate.dataplane !== null`), and that anonymous/guest confinement stays last in `mcp.ts`.
- Check registration-time derivations in `mcp.ts`: `roomGraph`, `peopleNote`, `roomReadHints` and `huddle_status` annotations depend on `callerSurface` and `substrate.config.deltaRooms.operators` when tools are registered.
- Check swallowed failures explicitly present here: `substrate.emit(...).catch(() => undefined)` in `railwayWrite`, `announceAnchorGap(...).catch(...)` in `fabric_status`, and the rethrow-when-unmapped paths in `skills_propose`, `skills_approve`, `skills_list` and `railwayRead`/`railwayWrite`.
- For the memory modules, check cap, ownership, repo-grant and mode changes together: callers in the shown code rely on refusal reasons, counts/limits and pure-function behaviour rather than store side effects in several paths.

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
