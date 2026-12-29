<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/51)","sourcesHash":"5144ec36100bba17be6c77f0112b8b52156c81761debc87d12b8b913c5fd21d6","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts","packages/mcp-server/src/memory-forget-plane.ts","packages/mcp-server/src/memory-forget.ts","packages/mcp-server/src/memory-graph.ts","packages/mcp-server/src/memory-health-port.ts","packages/mcp-server/src/memory-health.ts","packages/mcp-server/src/memory-lineage.ts","packages/mcp-server/src/memory-linkage-audit.ts","packages/mcp-server/src/memory-policy.ts","packages/mcp-server/src/memory-provenance.ts","packages/mcp-server/src/memory-push.ts"]} -->
# packages/mcp-server/src (36/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements deterministic memory governance, classification, contradiction and lineage checks, forgetting, digests, health scoring, and push selection over injected stores and readers.

## Interface

- Bank topology in `packages/mcp-server/src/memory-banks.ts`: `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, and `listTopology`, plus the `MemoryBankStore`, `BankPolicy`, `BankCaller`, and reply types consumed through injected store calls.
- Entry classification in `packages/mcp-server/src/memory-class.ts` and `packages/mcp-server/src/memory-classify.ts`: `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, `ClassTally`, `passesLuhn`, and quarantine `classify`.
- Contradiction, provenance, and lineage in `packages/mcp-server/src/memory-contradiction.ts`, `packages/mcp-server/src/memory-provenance.ts`, and `packages/mcp-server/src/memory-lineage.ts`: `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, `runContradictionPass`, `memoryProvenance`, and `buildLineage`.
- Forgetting in `packages/mcp-server/src/memory-forget.ts` and `packages/mcp-server/src/memory-forget-plane.ts`: `parseForgetRequest`, `parseForgetPayload`, `buildForgetEvent`, `forgetIdFor`, marker helpers, `forgetEntries`, `selectForRollback`, `forgetDocumentId`, and `planeDeleteFor`.
- Digest, graph, health, linkage, policy, and push helpers in `packages/mcp-server/src/memory-digest.ts`, `packages/mcp-server/src/memory-graph.ts`, `packages/mcp-server/src/memory-health.ts`, `packages/mcp-server/src/memory-health-port.ts`, `packages/mcp-server/src/memory-linkage-audit.ts`, `packages/mcp-server/src/memory-policy.ts`, and `packages/mcp-server/src/memory-push.ts`. `packages/mcp-server/src/memory-digest.test-support.ts` exports only the `DEFAULT_ROW` fixture and `entry` factory.

## Contracts

- `memory-banks.ts` caps bank names at 63 characters, readers at 64 per end, neighbours at four, and topology listings at 500 banks and 2,000 edges. `linkBanks` refuses topology-off, guest or ungranted writers, malformed banks, self-links, non-finite or out-of-range weights, unknown readers, ungranted repo banks, a null store, non-owner writes, non-owner reader or mission changes, and a store-reported edge limit. `selectNeighbours` returns one hop only, excludes guests and unknown surfaces, base banks, operator-only fan-out edges not written by an operator, unreadable targets, and ungranted repo targets, ordered by descending weight then bank names.
- `memory-classify.ts` checks secret first by comparing `redact(text)` with the input, then personal email, phone, SSN, Luhn-checked card candidates, IBAN, and speculation only for `decision` and `fact`. Secret results carry `reviewable: false`; the other classifications carry `reviewable: true`.
- `memory-contradiction.ts` keys rows by scope, kind, and normalised subject, ignores keyless and duplicate-id rows, chooses the newest row by `created` then id, and emits one pair per older row whose normalised text differs. Off mode reads no rows; shadow only logs a count; enforce revises older rows in the older writer’s space and counts invalid spaces or non-revised results as pending.
- `memory-forget.ts` accepts at most 1,000 raw and 200 distinct entry ids, derives deterministic `fg_` ids, marks before plane deletion, bounds concurrent work at four, reports plane or ledger failures in the result, and rethrows read or mark failures. `planeDeleteFor` maps absent documents to success, timeout, network, server, and rate-limit failures to retryable pending, and other plane failures to non-retryable pending.
- `memory-policy.ts` returns null for unclassifiable scopes, denies unknown wildcard writers, applies `self` grants only to the writer’s agent scope, requires review for global scope, versions decisions with subjects, uses last-write-wins for todos with subjects, downgrades unreviewed trust claims, and derives expiry and caller visibility from scope, repository, TTL, and graph state.
- `memory-digest.ts` requires canonical scopes, caps subscriptions at 20 per surface, limits digests to eight entries inside a 24-hour window, and deduplicates by id. `memory-health.ts` returns null rates for zero denominators, marks empty banks `no-data`, validates count ordering and timestamp consistency, and converts timeout, reader errors, and invalid readings to `unavailable`. `memory-push.ts` drops stale, foreign-repo, hazard-matching, blank, and duplicate hits, caps pushes at three items and 200 characters, and evicts cached sessions beyond 500.

## Connections

These files depend on `redact`, surface and memory types, default grant checks, plane mode parsing, Hindsight document deletion, Anda space and revise ports, canonical JSON and hashing helpers, deadline and environment-flag helpers, steering hazard patterns, memory scope canonicalisation, nexus record and verification helpers, and caller-provided stores, readers, clocks, fetches, and ledger emitters.

## Review notes

Check boundary values around every cap, weight, timestamp, and hop limit; guest, operator, fan-out, reader, and repository-grant combinations in `memory-banks.ts`; regex ordering and false positives in classification; cycle, dangling-link, and duplicate-id handling in contradiction, provenance, and lineage walks; race handling between forget reads, marks, re-reads, and plane deletes; post-filter pagination in topology and digest reads; and any change that lets text, subjects, hashes, or identifiers cross a function boundary without the existing redaction, length, or shape checks.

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
