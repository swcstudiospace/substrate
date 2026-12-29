<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/51)","sourcesHash":"c0af723eb7807bbe20ef7004dd93211952b6ac58b14cdb3351e9484cd8d73a2d","sourceSha":"77ac700cc25186770bbe1d7586f8cb7980f867e9","sources":["packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts","packages/mcp-server/src/memory-forget-plane.ts","packages/mcp-server/src/memory-forget.ts","packages/mcp-server/src/memory-graph.ts","packages/mcp-server/src/memory-health-port.ts","packages/mcp-server/src/memory-health.ts","packages/mcp-server/src/memory-lineage.ts","packages/mcp-server/src/memory-linkage-audit.ts","packages/mcp-server/src/memory-policy.ts","packages/mcp-server/src/memory-provenance.ts","packages/mcp-server/src/memory-push.ts"]} -->
# packages/mcp-server/src (36/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides memory-bank topology, write governance and classification, contradiction and forgetting logic, and read-side digest, push, health, lineage, provenance, and linkage reporting for memory entries.

## Interface (exported names and what calls them)

`packages/mcp-server/src/memory-banks.ts` exports `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, `listTopology`, limits including `MAX_BANK_NAME`, `MAX_NEIGHBOUR_BANKS`, and `MAX_EDGES_PER_BANK`, and the `MemoryBankStore` interface injected into `linkBanks`/`listTopology`. `packages/mcp-server/src/memory-class.ts` exports `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, and `ClassTally`. `packages/mcp-server/src/memory-classify.ts` exports `classify` and `passesLuhn`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, and `runContradictionPass`, which calls the injected `rows` and `revise` dependencies. `packages/mcp-server/src/memory-digest.ts` exports `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard`, `matchesSubscription`, `digestSince`, and `selectDigest`; `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry` fixtures.

`packages/mcp-server/src/memory-forget.ts` exports `parseForgetRequest`, `forgetIdFor`, `forgetMarker`, `isForgetMarker`, `forgetIdOfMarker`, `parseForgetPayload`, `buildForgetEvent`, `assertForgetPayloadWithinCap`, `forgetEntries`, and `selectForRollback`; `packages/mcp-server/src/memory-forget-plane.ts` exports `forgetDocumentId`, `planeDeleteFor`, and `ForgetUnavailableError`. `packages/mcp-server/src/memory-graph.ts` exports `reduceEvent`, `graphLinks`, and `causalChain`. `packages/mcp-server/src/memory-health.ts` exports `claudeMemPlaneStatus`, `parseMemoryHealthFlag`, `scoreBank`, `validateHealthInputs`, `readHealthInputs`, and `memoryHealthScorecard`; `packages/mcp-server/src/memory-health-port.ts` exports `writerOfBank` and `indexHealthPort`. `packages/mcp-server/src/memory-lineage.ts` exports `buildLineage`; `packages/mcp-server/src/memory-linkage-audit.ts` exports `summarizeLinkage`, `scopeLinkageRows`, and `LINKAGE_AUDIT_SQL`. `packages/mcp-server/src/memory-policy.ts` exports scope, grant, conflict, trust, expiry, and visibility functions including `parseScope`, `grantFor`, `conflictPlan`, `resolveTrust`, `memoryExpiry`, and `visibleToCaller`. `packages/mcp-server/src/memory-provenance.ts` exports `memoryProvenance`; `packages/mcp-server/src/memory-push.ts` exports `memoryPushFromEnv`, `pushQuery`, `focusHash`, `selectPush`, and `MemoryPushCache`.

## Contracts (invariants and failure behaviour the code enforces)

`parseBankName` rejects names over 63 characters, names without the configured prefix, malformed repo owner/name parts, and `.`/`..` repo names. `selectNeighbours` returns no neighbours for null, guest-prefixed, or unknown surfaces, considers only one outgoing hop, excludes banks already in `base`, requires the surface or `*` in `readers`, applies the optional repository predicate to repo banks, requires `by_operator` for edges from `operatorOnly` banks, sorts by descending weight then bank names, and returns at most four distinct targets. `linkBanks` returns `BankRefusal` values for topology off, guest or grant-less writers, invalid bank names, self-links, weights outside `[0, 1]` including `NaN`, invalid or excessive readers, ungranted repo banks, null store, non-owner `from_bank`, non-owner attempts to set `to_bank` readers or mission, and `writeMemoryBankLink` returning false. Ownership in code is: operator always; surface bank when the parsed surface equals `writer`; otherwise only when the bank is outside `policy.fanout` and the existing row's `created_by` equals `writer`. `listTopology` filters listed banks by the caller's repository predicate when not operator, limits banks to 500 and edges to 2000, and sets `truncated` when either source exceeded its limit.

`classifyMemory` lets kinds `decision` and `warning` determine the class; otherwise text classification in decision, preference, gotcha order overrides the kind-derived class, and `disagrees` records a differing text class. `classify` in `packages/mcp-server/src/memory-classify.ts` checks secret first by comparing `redact(text)` with `text`, then email, phone, SSN, Luhn-checked card candidates, and IBAN as `pii`, then speculative wording only for kinds `decision` and `fact`; secret results have `reviewable: false`, the others shown have `reviewable: true`. `detectContradictions` ignores rows with duplicate ids or null keys, groups by scope, kind, and normalised subject, picks the newest row by parsed `created` then id as winner, and emits one pair per older row whose normalised text differs. `withContradictionMarks` returns the input array unchanged for modes other than `enforce` and returns copies for marked entries under `enforce`. `runContradictionPass` reads nothing in `off` mode, only logs a count in `shadow`, and in `enforce` counts a pair pending when `spaceForSurface` returns null or the revise result is not `ok` with `revised: true`.

`parseForgetRequest` throws internally and returns `{ ok: false, error }` for non-objects, unknown keys, malformed ids, control characters, empty lists, more than 1000 raw ids or 200 distinct ids, and rollback requests without rollback or checkpoint id. `forgetEntries` re-parses its request and throws `ForgetError` on failure; read and mark failures propagate, plane-delete failures become per-entry `pending` outcomes, entries already superseded or forgotten by another call skip plane deletion, and a ledger emit failure is reported in `ledger` rather than thrown. `parseForgetPayload` rejects payloads over 16000 JSON bytes, unknown keys, duplicate or incorrectly counted entry ids, and counts or plane totals not summing to `entry_count`. `planeDeleteFor` returns skipped results for null config, VM guests, and missing document ids, treats plane `false` and `not-found` as absent success, and marks timeout, network, server, and rate-limit errors retryable.

`DigestBoard.subscribe` returns false when a surface already has 20 distinct subscriptions; re-subscribing the same key replaces it. `matchesSubscription` requires equal scope, matching kind and lowercased subject prefix when set, finite entry time, and entry time after both the subscription `since` and the 24-hour window floor. `selectDigest` excludes entries with `superseded_by` set or `expired: true`, deduplicates by id, sorts newest first, and caps at eight. In `packages/mcp-server/src/memory-policy.ts`, `grantFor` returns null when no grant matches scope, kind, surface, and any `self` constraint; `*` matches only known surfaces. `resolveTrust` returns the requested trust only when reviewed, or `verified-by-test` when not reviewed only if `sourceEventVerified` is true; other unreviewed requests downgrade to `agent-claimed`. `memoryExpiry` expires `30d` entries at creation plus 30 days when the date parses, expires `graph` entries when the supplied graph is null or has a terminal status, and otherwise returns not expired. Health ratios return null for zero denominators, empty banks score `no-data` with all fields null, `validateHealthInputs` rejects numerators above denominators and mismatched empty/newest state, and `readHealthInputs` converts timeout, error, and invalid readings to `unavailable`. `buildLineage` bounds each supersession direction by `maxHops` defaulting to 10, reports cycles as `failed`, and always appends `outbox` as `not-applicable` and `cdc` as `not-recorded`. `memoryProvenance` throws `MemoryVerifyError` for malformed or unknown starting ids; later missing rows go to `dangling`, and governance lookups run only when `entry_hash` is non-empty. `selectPush` filters stale and foreign-repo hits, deduplicates, applies the supplied redactor then the steering hazard test, caps at three items and 200 characters per body; `MemoryPushCache` holds at most 500 sessions.

## Connections (what it depends on)

`packages/mcp-server/src/memory-banks.ts` imports grant helpers from `packages/mcp-server/src/memory-policy.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-class.ts` imports plane-mode parsing from `packages/mcp-server/src/planes/plane-kit.ts`. `packages/mcp-server/src/memory-contradiction.ts` imports from `packages/mcp-server/src/anda/port.ts` and types from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-digest.ts` imports `canonicalMemoryScope`, repository-scope outcome types, and shared types. `packages/mcp-server/src/memory-forget-plane.ts` imports `retainDocumentId`, Hindsight plane helpers, and forget result types; `packages/mcp-server/src/memory-forget.ts` imports canonical JSON and hashing from `packages/mcp-server/src/event.ts`. `packages/mcp-server/src/memory-health.ts` imports deadline, env-flag, and claude-mem lifecycle helpers; `packages/mcp-server/src/memory-health-port.ts` depends only on the health types and an injected `BankHealthSource`. `packages/mcp-server/src/memory-policy.ts` imports identifier normalisation, redaction, terminal graph statuses, and shared types. `packages/mcp-server/src/memory-provenance.ts` imports record and verification helpers. `packages/mcp-server/src/memory-push.ts` imports hashing, env flags, recall hit types, and the steering hazard pattern.

## Review notes (what to check when it changes)

Check any change to bank-name parsing, `owns` in `linkBanks`, reader validation, fan-out handling, or `selectNeighbours` ordering against ownership, guest exclusion, repository predicates, and the four-neighbour and 32-edge limits. Check classifier regex or ordering changes for movement between secret, PII, and speculative outcomes and for the text-class priority in `packages/mcp-server/src/memory-class.ts`. Check contradiction changes for duplicate-id handling, winner selection, normalisation, and the pending versus superseded count in enforce mode. Check forget changes for strict key rejection, marker handling, mark-before-plane ordering, bounded concurrency, retry eligibility, and payload count consistency. Check digest, push, health, lineage, provenance, linkage, and policy changes for their explicit caps, null-versus-zero distinctions, cycle and hop bounds, and the agent-scope visibility rules.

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

- `packages/mcp-server/src/memory-banks.ts`
- `packages/mcp-server/src/memory-class.ts`
- `packages/mcp-server/src/memory-classify.ts`
- `packages/mcp-server/src/memory-contradiction.ts`
- `packages/mcp-server/src/memory-digest.test-support.ts`
- `packages/mcp-server/src/memory-digest.ts`
- `packages/mcp-server/src/memory-forget-plane.ts`
- `packages/mcp-server/src/memory-forget.ts`
- `packages/mcp-server/src/memory-graph.ts`
- `packages/mcp-server/src/memory-health-port.ts`
- `packages/mcp-server/src/memory-health.ts`
- `packages/mcp-server/src/memory-lineage.ts`
- `packages/mcp-server/src/memory-linkage-audit.ts`
- `packages/mcp-server/src/memory-policy.ts`
- `packages/mcp-server/src/memory-provenance.ts`
- `packages/mcp-server/src/memory-push.ts`
