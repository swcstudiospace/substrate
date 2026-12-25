<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/48)","sourcesHash":"0a85dc1916a26c243b265ef811b0398a8a90aa267110f639032483bdfaa61fc8","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts","packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts","packages/mcp-server/src/worktree-registry.testkit.ts"]} -->
# packages/mcp-server/src (47/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared substrate types, a Timescale event-ledger mirror, token and trust registries, CLI and watchdog utilities, and worktree, vector, verdict, and UI-card helpers.

## Interface

- `packages/mcp-server/src/timescale-ledger.ts` exports `TimescaleLedger`, `TimescaleLedgerOptions`, `TRACE_ID_MIGRATION`, and types re-exported from `greptime.ts`; its methods create tables, insert and query `agent_events`, track `event_ingest` cursors, compute `hourLeaves`, and read/write `anchors`.
- `packages/mcp-server/src/token-inventory.ts` exports `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `TOKEN_INVENTORY_VERSION`, `TOKEN_CLASSES`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `isAdmittedSurface`, `tokenAgeDays`, `staleTokens`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and the error classes `UnregisteredTokensError`, `UnadmittedSurfaceError`, and `UnknownTokenClassError`.
- `packages/mcp-server/src/train-run.ts` is an executable script, not a library; it dispatches `intake`, `build`, `cite`, and `dry-run` from `process.argv`.
- `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `recordsBySurface`, `trustFactor`, `applyTrust`, `TRUST_FACTOR_MIN`, `TRUST_FACTOR_MAX`, and `TRUST_RECORD_TTL_MS`.
- `packages/mcp-server/src/types.ts` exports vocabulary constants and types including `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `MEMORY_SCOPE_CLASSES`, `EventInput`, `SubstrateEvent`, `MemoryEntry`, `MemoryWriteResult`, `GraphNode`, `GraphEdge`, and RAG-state helpers `canTransitionRagState` and `ragStateHash`.
- `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `wrapUntrusted` and `DEFAULT_MAX_CHARS`; `packages/mcp-server/src/vector-collections.ts` exports `sanitizeBank`, `collectionNameForBank`, `ensureBankCollections`, `VECTOR_SCHEMA_VERSION`, and `BANK_PAYLOAD_INDEXES`.
- `packages/mcp-server/src/verdict-graph.ts` exports `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, `refsFor`, `repoOfPr`, and `verdictsFromEnv`; `packages/mcp-server/src/watchdog.ts` exports `LoopLagMonitor`, `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog`, `createWatchdog`, and `livezUrlFor`.
- `packages/mcp-server/src/worktree-claims.ts` exports `parseClaimsQuery` and `liveClaims`; `packages/mcp-server/src/worktree-registry-fake.ts` exports `MemoryWorktreeRegistry`; `packages/mcp-server/src/worktree-registry.testkit.ts` exports `worktreeStoreContract`, which registers shared store tests.

## Contracts

- `TimescaleLedger.queryEvents` throws when `payloadPair` fails `PAYLOAD_KEY_PATTERN` or `isPayloadValue`; `hourLeaves` throws on non-finite ingest times, conflicting hashes, a missing event row, or a hash not matching 64 lowercase hex characters. `insertEvent` and `queryEvents` reprobe `trace_id` presence and retry once without that column after a failure when the cached state named it present.
- `tokenForSurface` throws `UnadmittedSurfaceError` for a surface absent from `SURFACES` or without a derived row; `assertInventoryComplete` throws `UnregisteredTokensError` with sorted unregistered names; `planRotation` throws `UnknownTokenClassError` for a class absent from `TOKEN_CLASSES`.
- `trustFactor` returns `1` for zero verdicts and otherwise clamps its computed value to `[0.75, 1]`; `applyTrust` keeps every hit, adds a `trust` block only when `authorOf` returns a surface, and reorders only scored hits whose factor differs from `1`.
- `parseRecord` returns `{ok:false}` for an unknown `node_kind`, malformed `ref`/`graph_id`/`pr_url`, missing finding severity or short summary, a `fixes`/`of` list outside 1–20 valid refs, or an unknown re-review outcome; `foldVerdicts` skips rows whose payload fails parsing or `integrityProblem`.
- `wrapUntrusted` strips C0/DEL/C1 controls except tab, newline, and carriage return, truncates to `maxChars` without leaving a lone high surrogate, and neutralizes an embedded closing-tag lead-in before wrapping.
- `ensureBankCollections` de-duplicates banks by collection name and reports each bank as `created`, `present`, `mismatch`, or `unavailable` in its result rather than throwing for a plane outcome shown as not `ok`.
- `Watchdog.start` returns `false` and creates no timer when settings are disabled or it has already started or stopped; `tick` returns a `busy` outcome while another tick is in flight.
- `parseClaimsQuery` returns `{ok:false}` for a missing or malformed `graph_id`; `liveClaims` includes only nodes whose lease state at `now` is `held`.

## Connections

- `timescale-ledger.ts` depends on `bun` `SQL`, constants and types from `greptime.ts`, and `SubstrateEvent` from `types.ts`. `token-inventory.ts` depends on `SURFACES` from `types.ts` and the `AuditRecordInput` type from `@​substrate/audit`. `train-run.ts` calls `loadConfig`, `GreptimeClient`, `LoopTrain`/`InMemoryTrainDriver`, and `Substrate`. `ui-cards.ts` uses types from `loop-health.ts` and `steering-messaging.ts`; `verdict-graph.ts` calls `redact` from `redact.ts`; `vector-collections.ts` uses `QdrantPlane` types from `planes/qdrant.ts`; `watchdog.ts` uses `node:child_process`; `worktree-claims.ts` uses `lease.ts`, `types.ts`, and `worktree-registry.ts`; the testkit uses `bun:test` and `test-support.ts`.

## Review notes

- Check column lists, index definitions, and `queryLimit` bounds in `timescale-ledger.ts` together, and confirm the 30-second `ensureMode` cache and single-retry paths still match the column set selected in `insertEvent` and `queryEvents`.
- Check any change to `SURFACES` in `types.ts` against the derived surface entries and `SUBSTRATE_TOKEN_<​SURFACE>` naming in `token-inventory.ts`, and confirm inventory entries still carry only `name`, `tokenClass`, `scope`, `holder`, `location`, and `issuedAtMs`.
- Check escaping in `ui-cards.ts` and `untrusted-content.ts` whenever formatting changes, since both transform unvalidated strings before display or model input.
- Run `worktreeStoreContract` cases against both adapters when `MemoryWorktreeRegistry` or the store filter, ordering, retention, or `files` handling changes.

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
