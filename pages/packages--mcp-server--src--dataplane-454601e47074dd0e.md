<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane","sourcesHash":"732205226e76f3ff0bc2af322347be02354732738a9bed5b6bf3eb92b96f0f28","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/bank-provision.ts","packages/mcp-server/src/dataplane/bank-router.ts","packages/mcp-server/src/dataplane/bank-sink.ts","packages/mcp-server/src/dataplane/bank-tree.ts","packages/mcp-server/src/dataplane/contracts.ts","packages/mcp-server/src/dataplane/fixtures.testkit.ts","packages/mcp-server/src/dataplane/live-facts-migration.ts","packages/mcp-server/src/dataplane/receipts-migration.ts","packages/mcp-server/src/dataplane/receipts-store.ts","packages/mcp-server/src/dataplane/receipts.ts","packages/mcp-server/src/dataplane/server-receipts.ts","packages/mcp-server/src/dataplane/server/corpus-host.ts","packages/mcp-server/src/dataplane/server/planes-port.ts","packages/mcp-server/src/dataplane/server/recall-ports.ts"]} -->
# packages/mcp-server/src/dataplane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines the ct2 bank hierarchy and routes, stores, provisions, and reports tool-call receipts, memory and ledger events, and corpus, planes, and recall backends.

## Interface

- `packages/mcp-server/src/dataplane/bank-tree.ts` exports `BANK_GENERATION`, `BANK_TREE`, `SURFACE_EDGE_TARGETS`, `treeBankName`, `bankLineage`, `hierarchyEdges`, `surfaceEdges`, `treeProblems`, and `AreaName`, `LeafKey`, `BankKey`, `TreeLevel`, `TreeNode`, `TreeEdge`.
- `packages/mcp-server/src/dataplane/bank-router.ts` exports `routeReceipt`, `routeMemory`, and `routeEvent`; `packages/mcp-server/src/dataplane/bank-sink.ts` calls `routeEvent` and `routeMemory`.
- `packages/mcp-server/src/dataplane/contracts.ts` exports `CONTINUUM_MEMBERS`, `TOOL_OUTCOMES`, `TOOL_RECEIPT_ACTION`, `SERVER_RECEIPT_MARK`, `REPORT_HEADER`, `CAPTURE_LIMITS`, `SPOOL_MANIFEST_ACTION`, `memberForTool`, `normalizeToolName`, `receiptId`, `argsDigest`, `spoolTip`, `mutatingTool`, `argsKeys`, `parseToolCallCapture`, and related capture and receipt types.
- `packages/mcp-server/src/dataplane/receipts.ts` exports `isReceiptEvent`, `captureOf`, `inputCapture`, `pinReceipt`, `receiptKey`, and `buildToolCallReceipt`; the router and sink call `captureOf`.
- `packages/mcp-server/src/dataplane/bank-provision.ts` exports `ProvisionDeps`, `ProvisionPlan`, `ProvisionResult`, `planBankTree`, and `applyBankTree`; `applyBankTree` calls `planBankTree`.
- `packages/mcp-server/src/dataplane/bank-sink.ts` exports `BankTreeMode`, `BankSinkOptions`, `BankSinkCounts`, `BankReplayResult`, and `BankSink` with `event`, `memory`, `replay`, `missing`, `counts`, and `idle`.
- `packages/mcp-server/src/dataplane/receipts-store.ts` exports `ToolReceiptStore`, `PostgresToolReceiptStore`, `ReceiptCounts`, `ReceiptWriteResult`, and `ReceiptWriter`.
- `packages/mcp-server/src/dataplane/server-receipts.ts` exports `ServerCall`, `restReport`, and `ServerReceipts` with `offer`, `reported`, `flush`, and `dropped`.
- `packages/mcp-server/src/dataplane/live-facts-migration.ts` exports `LIVE_FACTS_TABLE_SQL`; `packages/mcp-server/src/dataplane/receipts-migration.ts` exports `TOOL_RECEIPTS_TABLE_SQL`, `TIMESCALE_INSTALLED_SQL`, and `TOOL_RECEIPTS_HYPERTABLE_SQL`.
- `packages/mcp-server/src/dataplane/server/corpus-host.ts` exports `CorpusHostDeps` and `createCorpusHost`; `packages/mcp-server/src/dataplane/server/planes-port.ts` exports `PlanesPortDeps`, `reconcileRunOf`, `readSigners`, `createPlanesPort`, `PLANE_WRITES`, and `suspendableFetch`; `packages/mcp-server/src/dataplane/server/recall-ports.ts` exports `PROBE_BANK`, `RecallPortsDeps`, `findDecisionMemo`, and `createRecallPorts`.
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts` exports `event`, `receiptEvent`, and `memoryEntry` test constructors.

## Contracts

- `treeProblems` reports zero or multiple top banks, duplicate keys, unparsable bank names, and parents whose level does not match the node level. `planBankTree` throws on those problems or when `listBanks` fails.
- `planBankTree` plans only tree banks absent from Hindsight, adds drift strings for truncation, unreadable configuration, non-`chunks` extraction, restricted readers, differing registered missions, and differing edge weights, and returns no links or registrations when `store` is null.
- `applyBankTree` creates planned banks through `ensureBank`, sets `reflect_mission` only for banks reported newly created, links only planned `informs` edges through `linkBanks`, accumulates failures in `failed`, and does not overwrite drifted banks or edges.
- `parseToolCallCapture` rejects unbounded or empty identifiers, unknown outcomes, unparsable start times, out-of-range durations, non-64-hex digests, and over-limit argument keys or summaries; unknown payload keys are not copied.
- `BankSink.route` counts withheld items whose content or metadata would change under `redact`, counts routed copies before queueing, drops copies beyond capacity in `enforce`, and `send` counts admission refusal as `shed`, successful `retainMemories` as `retained`, and other failures as `failed`.
- `BankSink.replay` and `missing` return null unless mode is `enforce` and a configuration exists; `missing` also returns null when a document read fails.
- `PostgresToolReceiptStore.insert` runs in a read-committed transaction, takes an advisory lock on the receipt id, inserts only when no row has that receipt id, and returns whether a row was added.
- `ReceiptWriter.record` and `ServerReceipts.offer` drop and count work beyond their capacities; `ServerReceipts` also drops its held receipt when a matching harness report arrives.

## Connections

Code here imports from `../memory-banks.ts`, `../planes/hindsight.ts`, `../types.ts`, `../event.ts`, `../redact.ts`, `../memory-retain.ts`, `../tool-names.ts`, `../corpus/*`, `../planes/lightrag-bulk.ts`, `../planes/tei.ts`, `../planes/nats-stream.ts`, `../anda/*`, `../cache.ts`, `../recall-bandit.ts`, `../observe.ts`, and `../reconcile.ts`. Server factories also use Bun `SQL`, `node:crypto`, `node:path`, and `@​substrate/corpus`.

## Review notes

- When adding a leaf, area, memory kind, subject prefix, action route, or member prefix, check `BANK_TREE`, routing maps, lineage, hierarchy and surface edges, and provisioning drift together.
- When changing capture limits or fields, check `parseToolCallCapture`, `argsKeys`, `normalizeToolName`, receipt document ids, and the receipt table columns together.
- When changing queue capacities, concurrency, admission, redaction, scope restriction, or guest handling, check routed, retained, failed, dropped, refused, and shed counts on every exit path.
- When changing SQL strings, check primary keys, the outcome check, hypertable conversion, and idempotency lookups together.
- When changing plane writes or recall probes, check `PLANE_WRITES`, `suspendableFetch`, configured-backend omission, and the probe bank paths.

<!-- openwiki:generated -->

## Used by

- `packages/collectors/src/emit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/bundles.ts`
- `packages/mcp-server/src/dataplane/features/ledger/receipts.ts`
- `packages/mcp-server/src/dataplane/features/ledger/signed.ts`
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/consolidation.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/forget.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/hierarchy.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/promotion.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/shared.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/claims.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/mirror.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/rebuild.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/replay.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/warnings.ts`
- `packages/mcp-server/src/dataplane/features/observability/capture.ts`
- `packages/mcp-server/src/dataplane/features/observability/drops.ts`
- `packages/mcp-server/src/dataplane/features/observability/rollups.ts`
- `packages/mcp-server/src/dataplane/features/observability/trace.ts`

## Files

- `packages/mcp-server/src/dataplane/bank-provision.ts`
- `packages/mcp-server/src/dataplane/bank-router.ts`
- `packages/mcp-server/src/dataplane/bank-sink.ts`
- `packages/mcp-server/src/dataplane/bank-tree.ts`
- `packages/mcp-server/src/dataplane/contracts.ts`
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts`
- `packages/mcp-server/src/dataplane/live-facts-migration.ts`
- `packages/mcp-server/src/dataplane/receipts-migration.ts`
- `packages/mcp-server/src/dataplane/receipts-store.ts`
- `packages/mcp-server/src/dataplane/receipts.ts`
- `packages/mcp-server/src/dataplane/server-receipts.ts`
- `packages/mcp-server/src/dataplane/server/corpus-host.ts`
- `packages/mcp-server/src/dataplane/server/planes-port.ts`
- `packages/mcp-server/src/dataplane/server/recall-ports.ts`
