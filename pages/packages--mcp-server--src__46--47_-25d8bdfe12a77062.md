<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/47)","sourcesHash":"0a85dc1916a26c243b265ef811b0398a8a90aa267110f639032483bdfaa61fc8","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts","packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts","packages/mcp-server/src/worktree-registry.testkit.ts"]} -->
# packages/mcp-server/src (46/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared substrate types and ledger, token, trust, verdict, watchdog, worktree, and operator tooling for the MCP server.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/types.ts` exports vocabularies and types including `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `Surface`, `EventInput`, `SubstrateEvent`, `MemoryEntry`, `MemoryWriteResult`, `GraphNode`, `RagState`, plus `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`; it is imported by `timescale-ledger.ts` and `token-inventory.ts`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TimescaleLedger`, `TimescaleLedgerOptions`, `TRACE_ID_MIGRATION`, and re-exports `AnchorRow`, `CursorPosition`, `EventQuery`, `HourLeaf`, `NewAnchor` from `greptime.ts`. Its methods cover `migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `queryEvents`, cursor reads, `eventsByIds`, `hourLeaves`, anchors, `capacity`, and `databaseBytes`.
- `packages/mcp-server/src/token-inventory.ts` exports `TOKEN_CLASSES`, `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `TOKEN_INVENTORY_VERSION`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `isAdmittedSurface`, `tokenAgeDays`, `staleTokens`, `ROTATION_STEPS`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and the error classes `UnregisteredTokensError`, `UnadmittedSurfaceError`, `UnknownTokenClassError`.
- `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `TRUST_FACTOR_MIN`, `TRUST_FACTOR_MAX`, `TRUST_RECORD_TTL_MS`, `recordsBySurface`, `trustFactor`, and `applyTrust`.
- `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `DEFAULT_MAX_CHARS` and `wrapUntrusted`.
- `packages/mcp-server/src/vector-collections.ts` exports `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, and `ensureBankCollections`.
- `packages/mcp-server/src/verdict-graph.ts` exports `VERDICT_RECORD_ACTION`, `VERDICT_SESSION`, `SEVERITIES`, `OUTCOMES`, `verdictsFromEnv`, `repoOfPr`, `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, and `refsFor`.
- `packages/mcp-server/src/watchdog.ts` exports `LoopLagMonitor`, `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog`, `createWatchdog`, `livezUrlFor`, and related constants and types.
- `packages/mcp-server/src/worktree-claims.ts` exports `parseClaimsQuery` and `liveClaims`; `packages/mcp-server/src/worktree-registry-fake.ts` exports `MemoryWorktreeRegistry`; `packages/mcp-server/src/worktree-registry.testkit.ts` exports `worktreeStoreContract`.
- `packages/mcp-server/src/train-run.ts` exports nothing; it parses `process.argv` and runs `intake`, `build`, `cite`, or `dry-run`.

## Contracts (invariants and failure behaviour the code enforces)

- `TimescaleLedger.queryEvents` throws on a `payloadPair` failing `PAYLOAD_KEY_PATTERN` or `isPayloadValue`; `hourLeaves` throws on non-finite ingest times, a missing event row, conflicting hashes, or a hash not matching 64 lowercase hex. `insertEvent` and `queryEvents` reprobe `trace_id` presence and retry once without that column when the cached state was present and the reprobe finds it absent.
- `tokenForSurface` throws `UnadmittedSurfaceError` for a surface outside `SURFACES`; `assertInventoryComplete` throws `UnregisteredTokensError`; `planRotation` throws `UnknownTokenClassError` for a class outside `TOKEN_CLASSES`. `tokenAgeDays` returns `null` for `issuedAtMs === null` and never returns a negative age.
- `trustFactor` returns `1` for `n === 0` and clamps the computed factor to `[TRUST_FACTOR_MIN, TRUST_FACTOR_MAX]`. `applyTrust` keeps every hit, only reorders scored hits, and only when some factor differs from `1`.
- `parseRecord` in `verdict-graph.ts` returns `{ ok: false, problem }` for invalid kind, ref, severity, summary, targets, change, or outcome; `foldVerdicts` skips rows with the wrong action, unparsable payloads, duplicate refs, or an `integrityProblem`.
- `wrapUntrusted` strips control characters except tab, newline, and carriage return, truncates to `maxChars` without leaving a lone high surrogate, and replaces the `<​` in closing-tag leads. `ensureBankCollections` records `unavailable` or `mismatch` entries instead of creating over an existing mismatched collection.
- `Watchdog.start` returns `false` when disabled, already started, or stopped; `tick` returns `busy` while another tick is in flight and `stopped` after `stop`. `createSystemdNotifier` and `createLoopbackProbe` resolve to failure values rather than throwing on spawn, timeout, abort, or bad-body paths shown.
- `parseClaimsQuery` returns `{ ok: false, problem }` for a missing or malformed `graph_id`; `liveClaims` includes only nodes whose lease state is `held`.
- `train-run.ts` exits `2` via `exitUsage` for bad commands, missing flag values, unreadable or non-object JSON, missing config, and invalid closeout fields; a `TrainError` prints its rule and exits `1`, and emit failures make `main` return `1`.

## Connections (what it depends on)

- `timescale-ledger.ts` depends on `bun` `SQL` and on `greptime.ts` for columns, limits, patterns, and types.
- `token-inventory.ts` depends on `SURFACES` from `types.ts` and the `AuditRecordInput` type from `@​substrate/audit`.
- `train-run.ts` depends on `config.ts`, `greptime.ts`, `loop-train.ts`, and `service.ts`.
- `ui-cards.ts` depends on types from `loop-health.ts` and `steering-messaging.ts`; `verdict-graph.ts` depends on `redact.ts`; `worktree-claims.ts` depends on `lease.ts`, `types.ts`, and `worktree-registry.ts`; `vector-collections.ts` depends on types from `planes/qdrant.ts`; `worktree-registry.testkit.ts` depends on `bun:test`, `test-support.ts`, and `worktree-registry.ts`.

## Review notes (what to check when it changes)

- Check column lists, ordering, limits, and retry paths in `timescale-ledger.ts` against `greptime.ts` whenever either changes, especially `trace_id` handling and `queryLimit` interpolation.
- Check any `SURFACES` change in `types.ts` against derived surface token entries in `token-inventory.ts` and its name spelling function.
- Check that inventory and rotation data still carry names, scopes, holders, and locations only, with no value-bearing field added.
- Check `applyTrust` slot handling so unscored and unknown-author hits keep their positions.
- Check card and untrusted-text escaping whenever formatting changes, including backtick, control-character, and closing-tag cases.
- Check verdict status transitions in both `integrityProblem` and `foldVerdicts` together.
- Check watchdog gating order: ready delivery, lag check, probe check, second lag check, stopped re-check, then ping.
- Run the shared cases in `worktree-registry.testkit.ts` against any `WorktreeRegistryStore` change so the in-memory adapter and SQL adapter stay aligned.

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

- `packages/mcp-server/src/timescale-ledger.ts`
- `packages/mcp-server/src/token-inventory.ts`
- `packages/mcp-server/src/train-run.ts`
- `packages/mcp-server/src/trust-weight.ts`
- `packages/mcp-server/src/types.ts`
- `packages/mcp-server/src/ui-cards.ts`
- `packages/mcp-server/src/untrusted-content.ts`
- `packages/mcp-server/src/vector-collections.ts`
- `packages/mcp-server/src/verdict-graph.ts`
- `packages/mcp-server/src/watchdog.ts`
- `packages/mcp-server/src/worktree-claims.ts`
- `packages/mcp-server/src/worktree-registry-fake.ts`
- `packages/mcp-server/src/worktree-registry.testkit.ts`
