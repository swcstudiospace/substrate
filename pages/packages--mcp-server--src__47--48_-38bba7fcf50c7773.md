<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/48)","sourcesHash":"3a93e9f95b2a82f2c7fd856da9398e23d6f5edaab9cd080e8e456061e3b76024","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts","packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts"]} -->
# packages/mcp-server/src (47/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` contains shared types, pure validation, ranking, formatting and configuration helpers, test fixtures, a Timescale-backed ledger, and an operator-run release-train CLI.

## Interface

- `packages/mcp-server/src/t0-provenance.ts`: `T0_KINDS`, `T0Kind`, `T0Provenance`, `T0Outcome`, `T0WriteRequest`, `isT0Kind`, `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, `authorizeT0Supersede`.
- `packages/mcp-server/src/tailnet-tei-config.ts`: `TailnetTeiConfig`, `TailnetTeiRefusal`, `TailnetTeiResult`, `TAILNET_EMBED_MODEL`, `TAILNET_EMBED_DIM`, `isTailnetIpv4`, `parseTailnetTeiConfig`, `tailnetToTeiConfig`.
- `packages/mcp-server/src/tandem-recall.ts`: `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, tandem input/item/count/merge types, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, `mergeTandem`.
- `packages/mcp-server/src/teachable.ts`: `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, `teachableEvent`. `packages/mcp-server/src/teachable.fixtures.ts`: `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/test-support.ts`: `defined`, `withoutHindsightEnv`.
- `packages/mcp-server/src/timescale-ledger.ts`: re-exports Greptime anchor/cursor/query types, `TRACE_ID_MIGRATION`, `TimescaleLedgerOptions`, `TimescaleLedger` with `migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `queryEvents`, cursor, event, hour-leaf, anchor and capacity methods.
- `packages/mcp-server/src/token-inventory.ts`: `TOKEN_CLASSES`, `TokenClass`, `TokenInventoryEntry`, `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `isAdmittedSurface`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `ROTATION_STEPS`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and `UnregisteredTokensError`, `UnadmittedSurfaceError`, `UnknownTokenClassError`.
- `packages/mcp-server/src/trust-weight.ts`: `trustWeightFromEnv`, `TRUST_FACTOR_MIN`, `TRUST_FACTOR_MAX`, `TRUST_RECORD_TTL_MS`, `SurfaceRecord`, `TrustBlock`, `recordsBySurface`, `trustFactor`, `applyTrust`.
- `packages/mcp-server/src/types.ts`: surface, event, memory, governance, graph, retrieval and RAG-state constants, types and guards, plus `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, `ragStateHash`.
- `packages/mcp-server/src/ui-cards.ts`: `uiCardsFromEnv`, `loopHealthCard`, `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts`: `DEFAULT_MAX_CHARS`, `WrapUntrustedOptions`, `wrapUntrusted`.
- `packages/mcp-server/src/vector-collections.ts`: `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, `ensureBankCollections` and result types.
- `packages/mcp-server/src/verdict-graph.ts`: severity/outcome/node/status types, `verdictsFromEnv`, `repoOfPr`, `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, `refsFor`.
- `packages/mcp-server/src/train-run.ts`: no exports; executable commands `intake`, `build`, `cite`, `dry-run`.

## Contracts

- `packages/mcp-server/src/t0-provenance.ts` returns `T0Outcome` instead of throwing in its shown paths. Writes require a listed kind, non-blank `worktree`, `project`, `event`, at least one of `agent`/`session`, and a 64-character lowercase hex `content_hash`. Reads require non-blank scopes, exact scope equality unless `sharedScope === true`; supersede requires valid provenance and `supersedes === currentHash`. Failures use `t0.unknown-kind`, `t0.provenance-missing`, `t0.scope-denied`, or `t0.supersede-mismatch`.
- `packages/mcp-server/src/tailnet-tei-config.ts` returns `disabled` only when URL and key are both absent or blank, `refused` when exactly one is present, the URL is unparsable, the scheme is neither `http` nor `https`, or `http` does not name an IPv4 literal in `100.64.0.0/10`. A loopback host on port `8080` returns `refused-overlap`. Dimension pins outside `1..8192` or non-numeric are omitted rather than causing refusal.
- `packages/mcp-server/src/tandem-recall.ts` clamps options and caps, deduplicates by normalized-content digest and by cross-origin named source URL, fuses ranks with `k = 60`, orders by fused score then origin then `id`, applies the two-per-origin floor when both origins exist, redacts values, and caps content at 1,200 characters.
- `packages/mcp-server/src/teachable.ts` treats only kind `fact` with normalized subject prefix `teachable:` and non-empty remainder as a teachable; `teachableEvent` emits kind `note` with `memory_id`, `subject`, and `content_sha256`.
- `packages/mcp-server/src/token-inventory.ts` throws its typed errors for unregistered tokens, unadmitted surfaces, and unknown token classes; other helpers return values. `acceptedRefs` uses window start inclusive and end exclusive.
- `packages/mcp-server/src/trust-weight.ts` returns factor `1` for zero verdicts, otherwise clamps the smoothed factor to `[0.75, 1]`; `applyTrust` does not drop hits and only reorders scored positions when some factor differs from `1`.
- `packages/mcp-server/src/vector-collections.ts` deduplicates by collection name, reports `present`, `mismatch`, or `unavailable`, and creates only when no collection exists.
- `packages/mcp-server/src/verdict-graph.ts` rejects malformed records via `RecordParse`, requires fix/rereview targets to be recorded findings, and skips unparsable, duplicate-ref, or integrity-breaking rows during folding.

## Connections

- Imports shown include `node:crypto` in `packages/mcp-server/src/tandem-recall.ts`, `bun` `SQL` in `packages/mcp-server/src/timescale-ledger.ts`, and `node:fs` in `packages/mcp-server/src/train-run.ts`.
- Internal dependencies shown include `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/loop-train.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/loop-health.ts`, `packages/mcp-server/src/steering-messaging.ts`, `packages/mcp-server/src/planes/qdrant.ts`, and `packages/mcp-server/src/anda/write-admission.ts`.
- `packages/mcp-server/src/token-inventory.ts` imports `AuditRecordInput` from `@​substrate/audit` and `SURFACES` from `packages/mcp-server/src/types.ts`.

## Review notes

- Check exact outcome codes, missing-field arrays, clamp bounds, caps, sort tie-breakers, and inclusive/exclusive boundaries when changing validators or ranking.
- Check that redaction, truncation, escaping, and attribute handling remain applied to every externally supplied string path shown.
- For `packages/mcp-server/src/timescale-ledger.ts`, check column-list construction, the cached `trace_id` probe, single-retry paths, payload-filter validation, and hour-leaf hash checks.
- For `packages/mcp-server/src/train-run.ts`, check argument parsing exits with code `2`, `dry-run` uses only the in-memory driver, and non-dry-run paths require Postgres and Greptime configuration before use.
- For inventory and provenance changes, check that exports contain names, scopes, holders, locations, hashes, or opaque references only, as represented in the shown code.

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
