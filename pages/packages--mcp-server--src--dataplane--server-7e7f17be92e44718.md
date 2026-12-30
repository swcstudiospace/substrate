<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/server","sourcesHash":"d6f912e44ad986b2205134bbed3f1b585c1e5352ff9dd069c621c2b206213c44","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/server/corpus-host.ts","packages/mcp-server/src/dataplane/server/planes-port.ts","packages/mcp-server/src/dataplane/server/recall-ports.ts"]} -->
# packages/mcp-server/src/dataplane/server

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the server-side dataplane adapters for corpus, planes, and recall features.

## Interface

- `packages/mcp-server/src/dataplane/server/corpus-host.ts` exports `CorpusHostDeps` and `createCorpusHost(deps)`, which returns a `CorpusHost` exposing `storedText`, `resend`, `removeUnheld`, `auditSlice`, `tombstone`, `versions`, `retrievals`, `reporters`, and `embeddings`.
- `packages/mcp-server/src/dataplane/server/planes-port.ts` exports `PlanesPortDeps`, `createPlanesPort(deps)`, `reconcileRunOf(report, windowHours)`, `readSigners(deps)`, `PLANE_WRITES`, and `suspendableFetch(plane, inner, suspensions)`.
- `packages/mcp-server/src/dataplane/server/recall-ports.ts` exports `RecallPortsDeps`, `createRecallPorts(deps)`, `PROBE_BANK`, and `findDecisionMemo(fetchImpl, rpcUrl, signer, memo)`.
- No callers of these factories appear in the provided source; each factory receives its dependencies through its `Deps` interface and returns the corresponding feature port type.

## Contracts

- Optional capabilities are omitted rather than stubbed: `createPlanesPort` omits Hindsight members when `hindsight()` is null, drift when either Hindsight or the index is null, outbox when `sql` is null, and read copies when none are configured. `createRecallPorts` likewise omits SQL-backed verdict methods, `ledgerDecisions`, and `nexusSpaces` when those deps are absent.
- `createCorpusHost.checkoutText` returns text only when byte length and SHA-256 match the manifest row; working files are size-checked before reading, and the git fallback checks `git cat-file -s` before reading the blob. The git spec uses `row.commit` only when it matches `COMMIT_RE`, otherwise `HEAD`. `gitCatFile` sets `GIT_NO_LAZY_FETCH=1`, a 5-second timeout, and returns null on non-zero exit or spawn failure.
- Corpus mutations run under `withCorpusLock`. `resend` returns `"no-text"` when there is no document id or text, and `"unavailable"` when lookup is `"unknown"`, deletion fails, or insertion is not `"ingested"`. `tombstone` returns `"absent"` or `"changed"` before any deletion, deletes the plane document only when `activeReferences(id) <​= 1` and `docsHolds(id)` is false, and calls `changed()` only after `markTombstoned` succeeds.
- `embeddings.save` runs in one SQL transaction: it returns `false` when the document/sha update matches no row, and throws when the vector count differs from `chunk_count`.
- `suspendableFetch` passes requests through when the plane is not suspended or the request is not a write per `PLANE_WRITES`; a skipped suspended write throws `` `${plane} is suspended` ``.
- `readSigners` omits signers whose RPC reads fail (`Promise.allSettled`). `findDecisionMemo` throws when the RPC response is not ok or `result` is not an array, and matches only entries with `err == null` whose memo ends with `] ${memo}`.

## Connections

- `packages/mcp-server/src/dataplane/server/corpus-host.ts` depends on Bun `SQL`, `node:crypto`, `node:fs/promises`, `@​substrate/corpus`, the corpus store/reflect-store/ingest lock, the LightRAG bulk plane, the TEI client, and SQL tables including `corpus_documents`, `doc_index_chunks`, `doc_index_documents`, `corpus_seen_versions`, `corpus_retrievals`, and `corpus_feedback`.
- `packages/mcp-server/src/dataplane/server/planes-port.ts` depends on the Hindsight plane client, the NATS stream template, the event-outbox lookback constant, memory-forget helpers, plane suspension state, and JSON-RPC reads for Solana and EVM signer balances.
- `packages/mcp-server/src/dataplane/server/recall-ports.ts` depends on the read-through cache (bandit state and generation keys), Bun `SQL` tables `recall_feedback`, `recall_issued`, `recall_bandit_snapshot`, `memory_entries`, and `recall_probe_sentinels`, the Hindsight plane, TEI embedders, the Anda ledger/Nexus port, and `PROBE_BANK` for Hindsight probe sentinels.

## Review notes

- Check that lock scope, delete-before-insert ordering, and reference/`docsHolds` guards in corpus mutations are preserved together; splitting them changes when plane documents disappear.
- Check that any new text source keeps the length-plus-SHA-256 equality check before returning or re-sending text.
- Check optional-member omission in the planes and recall ports: callers distinguish unconfigured backends by missing members.
- Check the keyset pagination in `recallVerdictsSince`, the transactional chunk-count check in `embeddings.save`, and the write classification in `PLANE_WRITES`/`suspendableFetch` when adding planes, methods, or path shapes.

<!-- openwiki:generated -->

## Files

- `packages/mcp-server/src/dataplane/server/corpus-host.ts`
- `packages/mcp-server/src/dataplane/server/planes-port.ts`
- `packages/mcp-server/src/dataplane/server/recall-ports.ts`
