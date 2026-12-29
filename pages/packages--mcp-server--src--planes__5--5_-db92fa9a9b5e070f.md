<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (5/5)","sourcesHash":"e0450d61c057c7fa25a19ba6ca9f93d7130e9a0071ab141e2168099a1acf434b","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/planes/tei.ts","packages/mcp-server/src/planes/timescale-cloud.ts"]} -->
# packages/mcp-server/src/planes (5/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides an HTTP client for a TEI embedding service and a guarded read-only client for a hosted TimescaleDB index copy.

## Interface

- In `packages/mcp-server/src/planes/tei.ts`, `createTeiClient(config, deps)` returns a `TeiClient` with `configured`, `embed(texts, options)`, `info(timeoutMs)`, `health(timeoutMs)`, `probe(timeoutMs)`, and `snapshot()`. It also exports the closed sets `TEI_REASONS`, `TEI_PLANES`, and `TEI_MODEL_SOURCES`, result and snapshot types, limits `MAX_TEXT_CHARS`, `MAX_TEXTS_PER_CALL`, `MAX_ATTEMPTS`, `BACKOFF_BASE_MS`, `BACKOFF_CAP_MS`, and `MODEL_RECHECK_MS`, and helpers `teiOp`, `clampText`, `parseTeiInfo`, `parseVectors`, and `backoffMs`.
- In `packages/mcp-server/src/planes/timescale-cloud.ts`, `assertIndexRead(text)` and `readOnlySql(sql)` guard SQL, `sqlReadCopyPort(url, deadlineMs)` creates a `ReadCopyPort`, `CloudWriteRefused` signals refusal, and `TimescaleCloudPlane` extends `CloudPlane` with `watermark()` and `readIndex(work)`.

## Contracts

- `createTeiClient` in `packages/mcp-server/src/planes/tei.ts` returns `{ ok: false, reason: "not-configured" }` from `embed`, `info`, `health`, and `probe` when `config` is `null`. `embed` returns an empty success for zero texts, returns `input-refused` above `MAX_TEXTS_PER_CALL`, truncates each text with `clampText`, and sends batches of at most the configured batch size or a lower learned `maxClientBatchSize`.
- `send` in `packages/mcp-server/src/planes/tei.ts` maps `BreakerOpenError` to `breaker-open`, `TimeoutError`/`AbortError` to `timeout` without retry, 413/422 to `input-refused`, exhausted 429/5xx or transport failures to `unavailable`, other 400 responses to `bad-response`, and JSON parse failures to `timeout` or `bad-response`. Retried requests stop after `MAX_ATTEMPTS`, wait by `backoffMs`, and raise the wait to a numeric `Retry-After` up to `BACKOFF_CAP_MS`.
- `parseVectors` in `packages/mcp-server/src/planes/tei.ts` requires exactly the expected count of non-empty numeric arrays, rejects values non-finite after `Math.fround` as `bad-response`, and returns `dim-mismatch` for unequal lengths. `embed` also compares width with the configured or learned dimension.
- `verifyModel` and `probe` in `packages/mcp-server/src/planes/tei.ts` compare `/info`'s `model_id` with the configured or learned model. A mismatch sets a refusal that later calls return as `model-mismatch`; it is cleared only by a check that started after the newest refusing check and names the expected model. `snapshot().modelSource` prefers `pinned`, then `learned`, then `observed`.
- `assertIndexRead` in `packages/mcp-server/src/planes/timescale-cloud.ts` strips string literals, quoted identifiers, line comments, and nested block comments, then requires one statement starting with `SELECT` or `WITH` and rejects escape strings, dollar quotes, unterminated constructs, extra semicolons, and words in `REFUSED_WORDS`.
- `readOnlySql` in `packages/mcp-server/src/planes/timescale-cloud.ts` checks tagged-template, string, and `unsafe` calls with `assertIndexRead`, passes through `values`/`array`, makes other function properties throw `CloudWriteRefused` when called, hides `SECRET_PROPS` from property access and enumeration, and throws on mutation. `readIndex` exposes only `recentGraphs` from an `IndexStore` proxy and rethrows a captured `CloudWriteRefused` after the read finishes.

## Connections

- `packages/mcp-server/src/planes/tei.ts` depends on `PlaneFetch` from `@​substrate/observability`, `TeiConfig` from `packages/mcp-server/src/config.ts`, and injectable `fetch`, `sleep`, `now`, and `random` via `TeiDeps`.
- `packages/mcp-server/src/planes/timescale-cloud.ts` depends on `SQL` from `bun`, `EndpointClass` from `packages/mcp-server/src/db-endpoints.ts`, `IndexStore` and pool helpers from `packages/mcp-server/src/index-store.ts`, `CloudPlane` from `packages/mcp-server/src/planes/cloud.ts`, and types and `PlaneArgumentError` from `packages/mcp-server/src/planes/plane-kit.ts`.

## Review notes

- Check changes to model verification in `packages/mcp-server/src/planes/tei.ts` for the `verifying` map keyed by timeout, the sequence guards around stale `/info` replies, and mid-`embed` refusal detection via `refusalCount`.
- Check `probe` in `packages/mcp-server/src/planes/tei.ts` remains sequential, computes the remaining deadline after `health`, uses one unretried `/info` read, records mismatches, and does not learn the model, batch limit, or verdict time.
- Check changes to the SQL lexer in `packages/mcp-server/src/planes/timescale-cloud.ts` against quoted identifiers containing refused words, nested comments, doubled quotes, and `e`-suffixed aliases before string literals.
- Check new Bun `SQL` methods or properties against `readOnlySql`: unknown functions must stay refused at call time, while symbol, `then`/`catch`/`finally`, and non-secret metadata access must keep passing through.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/anchor-divergence.ts`
- `packages/mcp-server/src/anchor-run.ts`
- `packages/mcp-server/src/anchor-verify-deps.ts`
- `packages/mcp-server/src/anchor.ts`
- `packages/mcp-server/src/anda-docs-producer.ts`
- `packages/mcp-server/src/anda-docs.ts`
- `packages/mcp-server/src/anda-write-journal.ts`
- `packages/mcp-server/src/canary-golden-ports.ts`
- `packages/mcp-server/src/canary-golden.ts`
- `packages/mcp-server/src/cdc-relay.ts`
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/consistency-run.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`
- `packages/mcp-server/src/corpus/reconcile.ts`

## Files

- `packages/mcp-server/src/planes/tei.ts`
- `packages/mcp-server/src/planes/timescale-cloud.ts`
