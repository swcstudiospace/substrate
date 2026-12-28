<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/48)","sourcesHash":"5943f0d37da4ff41ba0eaf72ee06309116ce957c57884d1d7f8eeec2a7fd9f70","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts","packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts"]} -->
# packages/mcp-server/src (47/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This collection provides shared contracts, pure merge and ranking helpers, configuration parsers, storage mirrors, and operator entry points for the MCP server in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/t0-provenance.ts` exports `T0_KINDS`, `T0Kind`, `T0Provenance`, `T0Outcome`, `T0WriteRequest`, `isT0Kind`, `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede`; no call sites are shown in the given source.
- `packages/mcp-server/src/tailnet-tei-config.ts` exports `TailnetTeiConfig`, `TailnetTeiRefusal`, `TailnetTeiResult`, `TAILNET_EMBED_MODEL`, `TAILNET_EMBED_DIM`, `isTailnetIpv4`, `parseTailnetTeiConfig`, and `tailnetToTeiConfig`.
- `packages/mcp-server/src/tandem-recall.ts` exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, `mergeTandem`, and the tandem input, item, provenance, and result types.
- `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, and `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/test-support.ts` exports `defined` and `withoutHindsightEnv`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TRACE_ID_MIGRATION`, `TimescaleLedgerOptions`, `TimescaleLedger`, and re-exports Greptime ledger types.
- `packages/mcp-server/src/token-inventory.ts` exports the token inventory, completeness checks, surface-token lookup, age and rotation helpers, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and the `UnregisteredTokensError`, `UnadmittedSurfaceError`, and `UnknownTokenClassError` classes; some literal values are redacted in the given source.
- `packages/mcp-server/src/train-run.ts` exports nothing; it parses `intake`, `build`, `cite`, and `dry-run` commands and their `--file`, `--project`, and `--milestone` arguments.
- `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `TRUST_FACTOR_MIN`, `TRUST_FACTOR_MAX`, `TRUST_RECORD_TTL_MS`, `recordsBySurface`, `trustFactor`, and `applyTrust`.
- `packages/mcp-server/src/types.ts` exports shared surface, event, memory, graph, retrieval, and RAG-state constants and types, plus `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`.
- `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `DEFAULT_MAX_CHARS`, `WrapUntrustedOptions`, and `wrapUntrusted`.
- `packages/mcp-server/src/vector-collections.ts` exports `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, and `ensureBankCollections`; `packages/mcp-server/src/verdict-graph.ts` exports record parsing, `integrityProblem`, `foldVerdicts`, `traceFrom`, `refsFor`, `repoOfPr`, and `verdictsFromEnv`.

## Contracts

- `validateT0Provenance` returns structured failures instead of throwing: unknown kinds return `t0.unknown-kind`; non-object or incomplete provenance returns `t0.provenance-missing` with missing fields; `content_hash` must match lowercase 64-hex. `authorizeT0Read` requires non-blank scopes, compares them exactly, and denies differing scopes unless `sharedScope === true`. `authorizeT0Supersede` first validates provenance, then requires `supersedes` to equal `currentHash` exactly.
- `parseTailnetTeiConfig` returns `disabled` only when URL and key are both blank, `refused` for half-configuration, unparsable or non-http(s) URLs, and http hosts outside IPv4 `100.64.0.0/10`, and `refused-overlap` for a loopback host on port `8080`. Invalid dimension pins are omitted rather than refusing; `tailnetToTeiConfig` falls back through tailnet pins, supplied pins, then `TAILNET_EMBED_MODEL` and `TAILNET_EMBED_DIM`.
- `mergeTandem` deduplicates by normalized-content digest and, for Hindsight only, by a LightRAG source URL; ranks with reciprocal rank fusion at `k = 60`; caps content at 1,200 characters and results at 50; preserves up to two items per origin when both exist; marks Hindsight items `derived: true`; and redacts content and provenance fields.
- `isTeachable` requires kind `fact` and a normalized subject beginning `teachable:` with a non-empty slug. `teachableEvent` emits kind `note` with only action, memory id, subject, and `content_sha256` in its payload.
- `TimescaleLedger.insertEvent` and `queryEvents` reprobe for `trace_id` and retry once without it after a failure when the cached state had included it. `queryEvents` throws for a payload-pair key or value outside its accepted pattern. `hourLeaves` throws on non-numeric ingest times, duplicate differing hashes, missing event rows, or hashes that are not 64 lowercase hex.
- `tokenForSurface` throws `UnadmittedSurfaceError` for surfaces outside `SURFACES`; `assertInventoryComplete` throws `UnregisteredTokensError`. `planRotation` throws `UnknownTokenClassError` for unknown classes and otherwise returns `issue-new`, `dual-accept`, `revoke-old` steps sharing one window. `acceptedRefs` returns old before the window, both inside it, and new at or after its exclusive end.
- `applyTrust` multiplies scored hits by a factor clamped to `[0.75, 1]`, returns factor `1` for zero verdicts, never drops hits, and leaves hits with unknown authors unchanged. `wrapUntrusted` removes control characters except tab, newline, and carriage return, truncates at `maxChars` without leaving a lone high surrogate, neutralizes embedded `<​/untrusted-data`, and attribute-escapes `source`.
- `ensureBankCollections` deduplicates banks by sanitized collection name, reports `present`, `created`, `mismatch`, or `unavailable`, and continues after per-bank plane failures. `foldVerdicts` skips rows that do not parse, duplicate an existing ref, or fail `integrityProblem` at their position in the fold; `traceFrom` caps traversal at 200 nodes and sets `truncated`.

## Connections

- `packages/mcp-server/src/tailnet-tei-config.ts` depends on `packages/mcp-server/src/config.ts`; `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `packages/mcp-server/src/redact.ts`; `packages/mcp-server/src/teachable.ts` depends on `packages/mcp-server/src/memory-policy.ts` and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/timescale-ledger.ts` depends on Bun `SQL`, `packages/mcp-server/src/greptime.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/token-inventory.ts` depends on `@​substrate/audit` types and `SURFACES` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/train-run.ts` depends on `node:fs`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/loop-train.ts`, and `packages/mcp-server/src/service.ts`. `packages/mcp-server/src/ui-cards.ts` depends on `packages/mcp-server/src/loop-health.ts` and `packages/mcp-server/src/steering-messaging.ts`; `packages/mcp-server/src/vector-collections.ts` depends on `packages/mcp-server/src/planes/qdrant.ts` types; `packages/mcp-server/src/verdict-graph.ts` depends on `packages/mcp-server/src/redact.ts`.

## Review notes

- Check changes to `T0_KINDS`, outcome codes, scope comparison, and supersede equality against every caller-visible rejection shape.
- Check tailnet URL parsing for scheme, loopback, port, trailing-slash, and IPv4-range boundaries, and confirm reason strings and results do not expose configured values.
- Check tandem digest normalization, cross-origin URL deduplication, fused-score tie-breaking, cap and floor interaction, and redaction of every copied field.
- Check `SURFACES` ordering and additions because surface token entries are derived from it; also check token inventory names, locations, rotation windows, and completeness matching against both entry names and locations.
- Check `TimescaleLedger` SQL column lists against `EVENT_COLUMNS`, cached `trace_id` reprobing, ingest cursor deduplication, and anchor time conversion.
- Check teachable slug normalization, trust-factor clamping, UI-card escaping, untrusted-content truncation, Qdrant mismatch reporting, and verdict fold ordering when any constant, regex, or status transition changes.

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
