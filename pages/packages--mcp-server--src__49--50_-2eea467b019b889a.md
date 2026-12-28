<!-- openwiki:v1 {"module":"packages/mcp-server/src (49/50)","sourcesHash":"78ee3f6f562f9b621311cc4d1676e7071d4fbbdac3a1697fe1045837e5f41228","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts","packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts"]} -->
# packages/mcp-server/src (49/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides shared types, pure ranking/governance helpers, ledger and registry adapters, and one operator CLI for the MCP server.

## Interface

- `packages/mcp-server/src/tandem-recall.ts`: `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, `mergeTandem`, plus `Tandem*`/`MergeTandemInput` types. No caller is shown in this slice.
- `packages/mcp-server/src/teachable.ts`: `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, `teachableEvent`. `packages/mcp-server/src/teachable.fixtures.ts` exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/timescale-ledger.ts`: `TRACE_ID_MIGRATION`, `TimescaleLedger` (`migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `queryEvents`, `cursorPosition`, `latestPosition`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hourLeaves`, `anchorForPeriod`, `insertAnchor`, `capacity`, `databaseBytes`, `close`), and re-exported Greptime types.
- `packages/mcp-server/src/token-inventory.ts`: `TOKEN_CLASSES`, `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `TOKEN_INVENTORY_VERSION`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `UnregisteredTokensError`, `UnadmittedSurfaceError`, `isAdmittedSurface`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `ROTATION_STEPS`, `UnknownTokenClassError`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`.
- `packages/mcp-server/src/trust-weight.ts`: `trustWeightFromEnv`, `TRUST_FACTOR_MIN/MAX`, `TRUST_RECORD_TTL_MS`, `recordsBySurface`, `trustFactor`, `applyTrust`.
- `packages/mcp-server/src/types.ts`: surface/event/memory/graph/RAG constants and types, including `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, `ragStateHash`.
- `packages/mcp-server/src/ui-cards.ts`: `uiCardsFromEnv`, `loopHealthCard`, `steeringReceiptCard`. `packages/mcp-server/src/untrusted-content.ts`: `DEFAULT_MAX_CHARS`, `wrapUntrusted`. `packages/mcp-server/src/vector-collections.ts`: `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, `ensureBankCollections`. `packages/mcp-server/src/verdict-graph.ts`: `verdictsFromEnv`, `repoOfPr`, `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, `refsFor`. `packages/mcp-server/src/watchdog.ts`: `LoopLagMonitor`, `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog`, `createWatchdog`, `livezUrlFor`. `packages/mcp-server/src/worktree-claims.ts`: `parseClaimsQuery`, `liveClaims`. `packages/mcp-server/src/worktree-registry-fake.ts`: `MemoryWorktreeRegistry`. `packages/mcp-server/src/test-support.ts`: `defined`, `withoutHindsightEnv`.
- `packages/mcp-server/src/train-run.ts` is an executable entry handling `intake|build|cite|dry-run`; it calls `loadConfig`, `GreptimeClient`, `Substrate`, `LoopTrain`, and `InMemoryTrainDriver` for `dry-run`.

## Contracts

- `mergeTandem` ranks each side by finite score (non-finite becomes `0`), dedupes by SHA-256 of whitespace-collapsed lowercased redacted content, and also dedupes Hindsight against a named LightRAG `source_url`; duplicates add RRF credit to the survivor. Output is sorted by fused score, origin, then `id`; content is sliced to `1200` chars; `cap` is truncated and clamped to `0..50`, with non-finite becoming `0`. When both origins survive, `chooseWithinCap` reserves up to two per origin before filling by fused order.
- `parseTandemOptions` never throws in the shown code: `enabled` requires `true` or string `on/true/1` after trim/lowercase; numeric fields use `boundedInt` fallbacks and clamps (`hindsight_limit` 1..10, `budget_ms` 50..10000).
- `teachableSlug` returns `null` unless `normalizeSubject` yields `teachable:` plus a non-empty remainder; `isTeachable` also requires kind `fact`. `teachableEvent` emits kind `note`, payload hash/id/subject only from `result.entry` when present.
- `TimescaleLedger.insertEvent` probes `trace_id` presence, retries once without that column after a forced reprobe when the cached state said it existed, and calls `recordIngest` after a successful insert. `queryEvents` validates `payloadPair` against `PAYLOAD_KEY_PATTERN`/`isPayloadValue` and throws on mismatch; `hourLeaves` throws on non-numeric times, duplicate hashes, missing rows, or non-64-hex hashes.
- `tokenForSurface` throws `UnadmittedSurfaceError` when the surface is absent from `SURFACES` or has no derived row; `assertInventoryComplete` throws `UnregisteredTokensError` listing sorted names; `planRotation` throws `UnknownTokenClassError` for classes outside `TOKEN_CLASSES`. `acceptedRefs` is start-inclusive/end-exclusive and collapses identical old/new refs.
- `trustFactor` returns `1` for `n=0`, otherwise clamps `0.5 + (pass+1)/(n+2)` to `[0.75,1]`. `applyTrust` keeps unscored and author-unknown hits in place, never drops hits, and only permutes scored hits among their original slots when some factor differs from `1`.
- `wrapUntrusted` strips C0/DEL/C1 controls except tab/LF/CR, truncates without leaving a lone high surrogate, appends `[truncated]`, neutralises `<​/untrusted-data` leads, and attribute-escapes `source`.
- `ensureBankCollections` dedupes by collection name, reports `created|present|mismatch|unavailable`, and does not create over an existing mismatched collection. `parseRecord` enforces ref/graph/PR/severity/target/outcome shapes; `foldVerdicts` skips rows that fail parsing, repeat a `ref`, or fail `integrityProblem` at fold time. `liveClaims` omits nodes whose lease snapshot is not `held` and sorts by `node_id`.

## Connections

- `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/teachable.ts` depends on `packages/mcp-server/src/memory-policy.ts` and `packages/mcp-server/src/types.ts`; fixtures depend only on `MemoryWriteRequest` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/timescale-ledger.ts` depends on Bun `SQL`, `packages/mcp-server/src/greptime.ts`, and `SubstrateEvent` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/token-inventory.ts` depends on `SURFACES` and the `AuditRecordInput` type from `@​substrate/audit`.
- `packages/mcp-server/src/trust-weight.ts`, `packages/mcp-server/src/ui-cards.ts`, and `packages/mcp-server/src/verdict-graph.ts` use `packages/mcp-server/src/env-flag.ts`; verdict code also uses `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/vector-collections.ts` depends on `CollectionSpec`/`QdrantPlane` types from `packages/mcp-server/src/planes/qdrant.ts`. `packages/mcp-server/src/watchdog.ts` uses `node:child_process`. `packages/mcp-server/src/worktree-claims.ts` uses `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/types.ts`, and `packages/mcp-server/src/worktree-registry.ts` types; the fake implements types from `packages/mcp-server/src/worktree-registry.ts`.

## Review notes

- Check any change to dedupe keys, RRF ranking, tie-breaks, origin floor, redaction order, or caps in `packages/mcp-server/src/tandem-recall.ts` against duplicate cross-origin and single-origin cases.
- Check `packages/mcp-server/src/timescale-ledger.ts` column lists against `EVENT_COLUMNS`, the `trace_id` retry paths, and `hourLeaves` batch placeholders when Greptime shapes change.
- Check additions to `SURFACES` in `packages/mcp-server/src/types.ts` together with derived rows in `packages/mcp-server/src/token-inventory.ts`; inventory entries carry names/locations only in the shown fields.
- Check escaping changes in `packages/mcp-server/src/ui-cards.ts` and `packages/mcp-server/src/untrusted-content.ts` for newline, backtick, HTML, and closing-tag injection.
- Check `packages/mcp-server/src/watchdog.ts` timer, abort, and single-flight paths so `READY=1`/`WATCHDOG=1` are not duplicated or sent after `stop()`.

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
- `packages/mcp-server/src/watchdog.ts`
- `packages/mcp-server/src/worktree-claims.ts`
- `packages/mcp-server/src/worktree-registry-fake.ts`
