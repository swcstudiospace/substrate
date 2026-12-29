<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (5/5)","sourcesHash":"93706af61c440a793637b1f19a10f91ad4faf6b39f2da3f4b560fc3fcfecefe0","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/planes/relations-graph.ts","packages/mcp-server/src/planes/relations.ts","packages/mcp-server/src/planes/spacetime-control.ts","packages/mcp-server/src/planes/spacetime-exporter-run.ts","packages/mcp-server/src/planes/spacetime-exporter.ts","packages/mcp-server/src/planes/spacetime.ts","packages/mcp-server/src/planes/superset.ts","packages/mcp-server/src/planes/tei.ts","packages/mcp-server/src/planes/timescale-cloud.ts"]} -->
# packages/mcp-server/src/planes (5/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module projects file relations into a graph, mirrors presence and steering state to SpacetimeDB, exports steering seam rows durably, and provides bounded clients for Superset, TEI embeddings, and a read-only TimescaleDB copy.

## Interface

- `packages/mcp-server/src/planes/relations.ts` exports `RelationKind`, `Relation`, `RelationEdge`, `relationBank`, `extractTsImports`, `extractMdLinks`, `extractPhaseDeps`, `extractRelations`, `relationDocumentId`, `toRetainItems`, `RelationDiff`, `diffRelations`, `edgesFromRelationHits`, and `syncRelations`.
- `packages/mcp-server/src/planes/relations-graph.ts` exports `RELATIONS_GRAPH_PRODUCER`, `RELATIONS_GRAPH_GOAL`, `RelationsGraphOptions`, and `projectRelationsToGraph`.
- `packages/mcp-server/src/planes/spacetime.ts` exports `SPACETIME_MODES`, `SpacetimeMode`, `SPACETIME_URL`, `SPACETIME_DEADLINE_MS`, `SPACETIME_TEXT_MAX`, `SPACETIME_MAX_PENDING`, `SpacetimeSettings`, `loadSpacetimeSettings`, `SpacetimeFetch`, `SpacetimeTarget`, `spacetimeRequest`, `SpacetimeWriterOptions`, `SpacetimeWriter`, and `SpacetimePlane` with presence and huddle methods.
- `packages/mcp-server/src/planes/spacetime-control.ts` exports `SPACETIME_CONTROL_MODES`, `SPACETIME_CONTROL_MAX_PENDING`, `SpacetimeControlSettings`, `loadSpacetimeControlSettings`, `SqlRow`, `parseSqlRows`, `spacetimeSql`, `ControlSteeringCommand`, `BoardSession`, `LiveDirectivePublish`, `LivenessPublish`, `TailPublish`, and `SpacetimeControlPlane`.
- `packages/mcp-server/src/planes/spacetime-exporter.ts` exports `SeamExport`, `SeamPort`, `FeatureReply`, `FeaturePort`, `ExportRound`, `exportRound`, `spacetimeSeam`, `featureReply`, and `dataplaneFeatures`; `packages/mcp-server/src/planes/spacetime-exporter-run.ts` is a top-level executable that calls `spacetimeSeam`, `dataplaneFeatures`, and `exportRound` in a 30-second loop or once with `--once`.
- `packages/mcp-server/src/planes/superset.ts` exports `SupersetSettings`, `loadSupersetSettings`, `SUPERSET_DEADLINE_MS`, `SupersetDatabase`, `SupersetChart`, `SupersetDashboard`, `GuestView`, `SupersetPort`, `createSupersetPort`, `SupersetPlaneOptions`, and `SupersetPlane.guestView`.
- `packages/mcp-server/src/planes/tei.ts` exports `TEI_REASONS`, `TeiReason`, `TEI_PLANES`, `TeiPlane`, `TeiEmbedResult`, `TeiInfo`, `TeiInfoResult`, `TeiHealthResult`, `TEI_MODEL_SOURCES`, `TeiModelSource`, `TeiSnapshot`, `TeiEmbedOptions`, `TeiClient`, `TeiDeps`, `MAX_TEXT_CHARS`, `MAX_TEXTS_PER_CALL`, `MAX_ATTEMPTS`, `BACKOFF_BASE_MS`, `BACKOFF_CAP_MS`, `MODEL_RECHECK_MS`, `teiOp`, `clampText`, `parseTeiInfo`, `parseVectors`, `backoffMs`, and `createTeiClient`.
- `packages/mcp-server/src/planes/timescale-cloud.ts` exports `CloudWriteRefused`, `assertIndexRead`, `readOnlySql`, `ReadCopyPort`, `sqlReadCopyPort`, `TimescaleCloudOptions`, and `TimescaleCloudPlane` with `watermark` and `readIndex`.

Within the shown source, `spacetimeSeam.list` calls `spacetimeSql`, exporter reducers call `spacetimeRequest`, and `SpacetimeControlPlane` extends `SpacetimeWriter`; no other callers are shown.

## Contracts

`extractRelations` deduplicates by `(kind, from, to)`; its extractors keep raw specifiers or targets, skip empty or duplicate TS targets, skip `http(s)` and `mailto:` markdown targets, and skip phase dependencies beginning with `Nothing`. `projectRelationsToGraph` sorts paths and unique pairs with `compareText`, assigns `child` edges their sorted index as `order`, deduplicates `(from, to)` pairs using a JSON key, and emits one `depends_on` edge per pair with sorted `relation_kinds` in `meta`. `syncRelations` retains only added relations when any exist, then deletes removed episodes sequentially, returning the first unsuccessful retain or delete result unchanged.

Settings loaders return `null` for unset or `off` modes and otherwise throw `PlaneConfigError` whose messages name only the variable. `SpacetimeWriter.write` drops and counts writes beyond `maxPending`, applies `redact` and a 4,000-character slice to every string argument, serializes writes through one promise tail, and records `staleSince` after a failed or dropped write until one succeeds. `SpacetimeControlPlane.steeringCommand` and `boardSession` return `undefined` when reads are disabled or unreadable, `null` when no row exists, and `undefined` for malformed rows; identifiers failing `SQL_ID` return an empty row set without querying. `parseSqlRows` throws on replies lacking array schema elements or rows and on unnamed columns.

`exportRound` processes `pending` rows and `dispatched` rows whose lease age is at least five minutes, counts claim failures as skipped, counts rows already at five attempts as failed without recording them, and calls `complete` only after `record` finishes `create`, conditional `replay` and `claim`, and `commit`. `createSupersetPort` signs in per method, bounds each method by one deadline signal, throws after 100 list pages, and treats any database capability flag other than plain `false` as writable; `SupersetPlane.guestView` throws `PlaneArgumentError` for a non-slug dashboard or empty username before delegating. `createTeiClient` returns closed `TeiReason` results rather than rejecting, returns an empty success for zero texts, refuses more than 4,096 texts, retries only selected statuses and transport errors up to four attempts, persists a model refusal until a later-started check names the expected model, and checks vector width on every batch. `assertIndexRead` accepts only one statement beginning with `SELECT` or `WITH` after stripping strings, quoted identifiers, and comments, and refuses escape strings, dollar quotes, unterminated constructs, semicolons, and listed writing or session words; `readOnlySql` refuses unknown function-valued client methods at call time, hides listed secret-bearing properties, and throws on mutation.

## Connections

`packages/mcp-server/src/planes/relations.ts` imports bank operations from `packages/mcp-server/src/planes/hindsight.ts`; `packages/mcp-server/src/planes/relations-graph.ts` imports canonical graph constructors from `packages/mcp-server/src/graph-model/canonical.ts` and types from `packages/mcp-server/src/graph-model/types.ts`. `packages/mcp-server/src/planes/spacetime.ts` imports `redact` and the plane kit; `packages/mcp-server/src/planes/spacetime-control.ts` and `packages/mcp-server/src/planes/spacetime-exporter.ts` build on it. `packages/mcp-server/src/planes/spacetime-exporter-run.ts` imports the MCP SDK client and streamable HTTP transport. `packages/mcp-server/src/planes/superset.ts` imports the environment flag helper and plane kit; `packages/mcp-server/src/planes/tei.ts` imports observability and configuration types; `packages/mcp-server/src/planes/timescale-cloud.ts` imports Bun SQL, index-store code, database endpoint types, `CloudPlane`, and the plane kit.

## Review notes

Check that changes preserve sorted, content-derived graph ordering and pair deduplication, because resync behaviour depends on stable output for unchanged inputs. Check every new `SpacetimeWriter` reducer argument against redaction, length caps, queue bounds, and close semantics. Check new SQL construction in `spacetime-control.ts` against the `SQL_ID` gate and direct string interpolation. Check exporter changes for claim-before-write, complete-after-commit, attempt counting, and error truncation. Check TEI changes for refusal sequencing across concurrent checks and probes, and check Timescale changes for fail-closed handling of new Bun SQL methods, quoted text, comments, and property access.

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
- `packages/mcp-server/src/claude-mem-governance.ts`
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/consistency-run.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`

## Files

- `packages/mcp-server/src/planes/relations-graph.ts`
- `packages/mcp-server/src/planes/relations.ts`
- `packages/mcp-server/src/planes/spacetime-control.ts`
- `packages/mcp-server/src/planes/spacetime-exporter-run.ts`
- `packages/mcp-server/src/planes/spacetime-exporter.ts`
- `packages/mcp-server/src/planes/spacetime.ts`
- `packages/mcp-server/src/planes/superset.ts`
- `packages/mcp-server/src/planes/tei.ts`
- `packages/mcp-server/src/planes/timescale-cloud.ts`
