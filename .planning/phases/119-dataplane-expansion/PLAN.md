# Phase 119 plan: Qdrant, Redpanda and ClickHouse planes (NF1-NF9)

Linear: SPE-50872 (parent SPE-50867). ADR 0022. Catalog: CONTEXT.md.

| ID | Files |
|---|---|
| shared kit | `planes/plane-kit.ts`, `planes/plane-settings.ts` |
| NF1 | `planes/qdrant.ts` |
| NF2 | `vector-collections.ts` |
| NF3 | `planes/redpanda.ts` |
| NF4 | `cdc-relay.ts`, `extra-planes.ts` (composePublish) |
| NF5 | `planes/clickhouse.ts` |
| NF6 | `fabric/status.ts`, `fabric/types.ts`, `fabric/gather.ts` |
| NF7 | `dataplane-router.ts` |
| NF8 | `embedding-sync.ts`, `index-store.ts` (`memoryEntriesAfterCursor`), `extra-planes.ts` (sync loop) |
| NF9 | `planes/conformance.test.ts` |
| wiring | `config.ts`, `service.ts`, `index.ts`, `flag-registry.ts` |

Verification: `bunx tsc --noEmit`, `bunx biome check packages/mcp-server/src`, `bun run config:reference`, the new test files, then the full `bun test` on a fresh Postgres (`SUBSTRATE_TEST_PG_URL`), `bun run check:phase-close`.

Not done here (operator-gated): any live enablement, any default flip, deploy.
