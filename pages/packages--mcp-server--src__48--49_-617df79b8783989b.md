<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/49)","sourcesHash":"c49c2a80a8e234eb5a90069e803d83f6b42a3828713b333e128fee610fd68a6b","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts","packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts"]} -->
# packages/mcp-server/src (48/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared type vocabularies, pure validation and ranking helpers, storage and vector adapters, and operator executables for the MCP server.

## Interface

- `packages/mcp-server/src/types.ts` exports `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `MEMORY_SCOPE_CLASSES`, `CONFLICT_STRATEGIES`, event/memory/graph/RAG interfaces, `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`. Within the given source, `packages/mcp-server/src/teachable.ts`, `packages/mcp-server/src/timescale-ledger.ts`, and `packages/mcp-server/src/token-inventory.ts` import types or `SURFACES` from it.
- `packages/mcp-server/src/t0-provenance.ts` exports `T0_KINDS`, `T0Provenance`, `T0Outcome`, `T0WriteRequest`, `isT0Kind`, `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede`. No caller is shown in the given source.
- `packages/mcp-server/src/tailnet-tei-config.ts` exports `TailnetTeiConfig`, `TailnetTeiRefusal`, `TailnetTeiResult`, `TAILNET_EMBED_MODEL`, `TAILNET_EMBED_DIM`, `isTailnetIpv4`, `parseTailnetTeiConfig`, and `tailnetToTeiConfig`.
- `packages/mcp-server/src/tandem-recall.ts` exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, and `mergeTandem`, plus their input/output interfaces.
- `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`. `packages/mcp-server/src/teachable.fixtures.ts` exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, and `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TRACE_ID_MIGRATION`, re-exported Greptime types, `TimescaleLedgerOptions`, and `TimescaleLedger` with `migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `queryEvents`, cursor/position reads, `eventsByIds`, `readEvents`, `readRecentEvents`, `hourLeaves`, anchor methods, `capacity`, and `databaseBytes`.
- `packages/mcp-server/src/token-inventory.ts` exports the inventory arrays/JSON, lookup, completeness, age, rotation-planning, and dual-accept helpers, including `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `planRotation`, `acceptedRefs`, `isTokenAccepted`, and `hasAuthGap`, plus typed errors.
- `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `TRUST_FACTOR_MIN`, `TRUST_FACTOR_MAX`, `TRUST_RECORD_TTL_MS`, `recordsBySurface`, `trustFactor`, and `applyTrust`.
- `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `DEFAULT_MAX_CHARS`, `WrapUntrustedOptions`, and `wrapUntrusted`; `packages/mcp-server/src/vector-collections.ts` exports `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, and `ensureBankCollections`; `packages/mcp-server/src/verdict-graph.ts` exports verdict constants, `verdictsFromEnv`, `repoOfPr`, `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, and `refsFor`; `packages/mcp-server/src/test-support.ts` exports `defined` and `withoutHindsightEnv`.
- `packages/mcp-server/src/train-run.ts` exports nothing; it parses `process.argv` for `intake`, `build`, `cite`, and `dry-run`.

## Contracts

- `validateT0Provenance` in `packages/mcp-server/src/t0-provenance.ts` returns `{ok:false}` with `t0.unknown-kind` or `t0.provenance-missing`, requiring non-blank `worktree`, `project`, `event`, at least one of `agent`/`session`, and a 64-character lowercase hex `content_hash`. `authorizeT0Read` compares scope strings exactly and denies differing scopes unless `sharedScope === true`. `authorizeT0Supersede` first validates provenance, then requires `supersedes === currentHash`. These three entry points catch exceptions and return failure objects.
- `parseTailnetTeiConfig` in `packages/mcp-server/src/tailnet-tei-config.ts` returns `disabled` when URL and key are both absent/blank, `refused` for half-configuration, unparsable URLs, non-http/https schemes, or http hosts failing `isTailnetIpv4` (100.64.0.0/10), and `refused-overlap` for loopback hosts on port `8080`. It discards `parseDimPin`'s rejection field; an invalid dimension becomes absent, and `tailnetToTeiConfig` then falls back to supplied pins or `TAILNET_EMBED_MODEL`/`TAILNET_EMBED_DIM`.
- `mergeTandem` in `packages/mcp-server/src/tandem-recall.ts` clamps cap to 0..50, treats non-finite cap as 0, ranks each input by finite score (non-finite becomes 0), deduplicates via the digest map and then via `lightragUrls` keyed by LightRAG `source_url` but looked up with the constructed `hindsight:<​bank>/<​documentId>` URL, adds duplicate RRF credit to the survivor, sorts by fused score then origin then id, truncates content to 1200 characters after `redactValue`, and applies the two-per-origin floor in `chooseWithinCap` when both origins remain.
- `parseRecord` in `packages/mcp-server/src/verdict-graph.ts` returns `{ok:false, problem}` for invalid kind, ref, graph/PR format, severity, summary, target list, change, or outcome. `foldVerdicts` skips rows with wrong action, unparsable payloads, duplicate refs, or `integrityProblem` failures. `traceFrom` caps traversal at `TRACE_NODE_CAP`.
- `TimescaleLedger.queryEvents` in `packages/mcp-server/src/timescale-ledger.ts` throws on a `payloadPair` failing `PAYLOAD_KEY_PATTERN`/`isPayloadValue`; `hourLeaves` throws on non-numeric times, duplicate hashes, missing rows, or non-hex hashes. `insertEvent` and `queryEvents` reprobe `ensureMode(true)` and retry once without `trace_id` only when the cached mode had included it.
- `packages/mcp-server/src/token-inventory.ts` throws `UnregisteredTokensError`, `UnadmittedSurfaceError`, or `UnknownTokenClassError` from `assertInventoryComplete`, `tokenForSurface`, and `planRotation`. `acceptedRefs` returns old-only before the window, both inside it, and new-only at/after `windowEndMs`.
- `wrapUntrusted` in `packages/mcp-server/src/untrusted-content.ts` strips Cc control characters except tab/newline/CR, truncates to `maxChars` avoiding a trailing high surrogate, replaces `<​` in `<​/untrusted-data`, and attribute-escapes the source. `defined` in `packages/mcp-server/src/test-support.ts` throws on null/undefined.

## Connections

`packages/mcp-server/src/tailnet-tei-config.ts` imports defaults and `TeiConfig` from `packages/mcp-server/src/config.ts`. `packages/mcp-server/src/tandem-recall.ts` uses `node:crypto` and `redact`/`redactValue` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/teachable.ts` uses `normalizeSubject` from `packages/mcp-server/src/memory-policy.ts`. `packages/mcp-server/src/timescale-ledger.ts` uses `SQL` from `bun` and constants/types from `packages/mcp-server/src/greptime.ts`. `packages/mcp-server/src/token-inventory.ts` imports `AuditRecordInput` from `@​substrate/audit`. `packages/mcp-server/src/train-run.ts` wires `loadConfig`, `GreptimeClient`, `LoopTrain`/`InMemoryTrainDriver`, and `Substrate`. `packages/mcp-server/src/trust-weight.ts`, `packages/mcp-server/src/ui-cards.ts`, and `packages/mcp-server/src/verdict-graph.ts` use `envFlag`; the latter two also import domain types, and `verdict-graph.ts` imports `redact`. `packages/mcp-server/src/vector-collections.ts` depends only on `CollectionSpec`/`QdrantPlane` types from `packages/mcp-server/src/planes/qdrant.ts`.

## Review notes

- Check any change to scope, hash, or ref regexes against every early-return branch, not only the success path.
- In `packages/mcp-server/src/tandem-recall.ts`, verify the Hindsight duplicate lookup: the constructed source URL differs in form from LightRAG `source_url` keys.
- In `packages/mcp-server/src/tailnet-tei-config.ts`, confirm discarded dimension rejections and loopback checking (checked before scheme validation) are intended.
- In `packages/mcp-server/src/timescale-ledger.ts`, exercise both `trace_id` retry paths and the one-hour lookback in `eventIdsAfter`.
- In `packages/mcp-server/src/train-run.ts`, check argument parsing increments `i` for every flag, dry-run performs no service construction, and emit failures still set exit code 1 after the `finally` close.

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
