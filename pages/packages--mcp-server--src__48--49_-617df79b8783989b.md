<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/49)","sourcesHash":"5943f0d37da4ff41ba0eaf72ee06309116ce957c57884d1d7f8eeec2a7fd9f70","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts","packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts"]} -->
# packages/mcp-server/src (48/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides shared types, provenance and scope guards, recall merging, ledger storage, token inventory, and formatting helpers for the MCP server.

### Interface

- `packages/mcp-server/src/types.ts` exports the closed vocabularies `SURFACES` (including `SWARM_SURFACES` and `GUEST_SURFACES`), `EVENT_KINDS`, `MEMORY_KINDS`, `MEMORY_SCOPE_CLASSES`, `CONFLICT_STRATEGIES`, and core shapes `EventInput`, `SubstrateEvent`, `MemoryEntry`, `MemoryWriteRequest`, `MemoryWriteResult`, `GraphNode`, plus RAG helpers `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`.
- `packages/mcp-server/src/t0-provenance.ts` exports `T0_KINDS`, `T0Provenance`, `T0Outcome`, `isT0Kind`, `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede`.
- `packages/mcp-server/src/tailnet-tei-config.ts` exports `TAILNET_EMBED_MODEL`, `TAILNET_EMBED_DIM`, `isTailnetIpv4`, `parseTailnetTeiConfig`, and `tailnetToTeiConfig`. `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `recordsBySurface`, `trustFactor`, and `applyTrust`. `packages/mcp-server/src/verdict-graph.ts` exports `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, `refsFor`, and `repoOfPr`.
- `packages/mcp-server/src/tandem-recall.ts` exports `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, and `mergeTandem`. `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports the pinned fixture corpus. `packages/mcp-server/src/test-support.ts` exports `defined` and `withoutHindsightEnv`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TRACE_ID_MIGRATION` and `TimescaleLedger` with `migrate`, `insertEvent`, `queryEvents`, `eventIdsAfter`, `eventsByIds`, `hourLeaves`, and anchor methods. `packages/mcp-server/src/vector-collections.ts` exports `sanitizeBank`, `collectionNameForBank`, and `ensureBankCollections`.
- `packages/mcp-server/src/token-inventory.ts` exports `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `planRotation`, `acceptedRefs`, `isTokenAccepted`, and `hasAuthGap`. `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `wrapUntrusted`. `packages/mcp-server/src/train-run.ts` is an executable with `intake`, `build`, `cite`, and `dry-run` commands.

### Contracts

- `validateT0Provenance` returns structured `T0Outcome` values rather than throwing, rejecting unknown kinds, non-object provenance, blank `worktree`/`project`/`event`, missing both `agent` and `session`, and non-lowercase-hex 64-character `content_hash`. `authorizeT0Read` denies differing scopes unless `sharedScope === true`; `authorizeT0Supersede` requires `supersedes === currentHash`.
- `parseTailnetTeiConfig` returns `disabled` only when both URL and key are unset, `refused` for half-configuration or invalid scheme/host, and `refused-overlap` for loopback on port `8080`; `http` requires an IPv4 host in `100.64.0.0/10`.
- `mergeTandem` deduplicates by normalized-content digest and cross-origin source URL, fuses ranks with `k=60`, caps content at 1200 characters and output at 50, and preserves an origin floor when both origins exist. `applyTrust` multiplies scores by a factor clamped to `[0.75, 1]`, never drops hits, and leaves unscored or unknown-author hits in place.
- `parseRecord` enforces bounded refs, GitHub PR URLs, per-kind required fields, and 1–20 targets; `foldVerdicts` skips unparsable or integrity-breaking rows. `ensureBankCollections` reports mismatches without modifying existing collections. `wrapUntrusted` strips control characters, truncates, and neutralizes embedded closing tags.

### Connections

- `packages/mcp-server/src/timescale-ledger.ts` depends on `bun:SQL` and shared query helpers from `packages/mcp-server/src/greptime.ts`. `packages/mcp-server/src/tandem-recall.ts` and `packages/mcp-server/src/verdict-graph.ts` depend on `packages/mcp-server/src/redact.ts`; `packages/mcp-server/src/teachable.ts` depends on `normalizeSubject` from `packages/mcp-server/src/memory-policy.ts`.
- `packages/mcp-server/src/token-inventory.ts` derives surface entries from `SURFACES` in `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/train-run.ts` wires `loadConfig`, `GreptimeClient`, `LoopTrain`, and `Substrate` together. `packages/mcp-server/src/tailnet-tei-config.ts` converts parsed config into `TeiConfig` from `packages/mcp-server/src/config.ts`.

### Review notes

- Check that any new `Surface`, token class, T0 kind, or memory kind is added consistently across `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/token-inventory.ts`, and callers.
- Verify scope, provenance, and supersede changes preserve exact string comparison where the code requires it and still return every missing field.
- For ranking changes, test duplicate handling, origin floors, unscored hits, and caps at boundaries. For ledger changes, test the `trace_id` present/absent paths and retry-once behaviour in `insertEvent` and `queryEvents`.
- Confirm formatting changes in `packages/mcp-server/src/ui-cards.ts` and `packages/mcp-server/src/untrusted-content.ts` cannot introduce newlines, unescaped markup, or a premature closing tag.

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

- `packages/mcp-server/src/t0-provenance.ts`
- `packages/mcp-server/src/tailnet-tei-config.ts`
- `packages/mcp-server/src/tandem-recall.ts`
- `packages/mcp-server/src/teachable.fixtures.ts`
- `packages/mcp-server/src/teachable.ts`
- `packages/mcp-server/src/test-support.ts`
- `packages/mcp-server/src/timescale-ledger.ts`
- `packages/mcp-server/src/token-inventory.ts`
- `packages/mcp-server/src/train-run.ts`
- `packages/mcp-server/src/trust-weight.ts`
- `packages/mcp-server/src/types.ts`
- `packages/mcp-server/src/ui-cards.ts`
- `packages/mcp-server/src/untrusted-content.ts`
- `packages/mcp-server/src/vector-collections.ts`
- `packages/mcp-server/src/verdict-graph.ts`
