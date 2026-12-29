<!-- openwiki:v1 {"module":"packages/cli/src (3/3)","sourcesHash":"3dc57b5184d1146ae45aba9401897bf856487ebcc74befd2b729ed33a381ace2","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/cli/src/warehouse.ts"]} -->
# packages/cli/src (3/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the `substrate warehouse` CLI subcommands for querying and synchronising the Databend warehouse from `packages/cli/src/warehouse.ts`.

## Interface

- `runWarehouse(argv, deps)` is the entry point in `packages/cli/src/warehouse.ts`; it dispatches `status`, `search`, `coverage`, and `sync`, writes JSON via `deps.out`, usage via `deps.err`, and returns exit codes `0`, `1`, or `2`. No external caller is shown in the given source.
- `WAREHOUSE_USAGE` is the usage string printed on dispatch or argument errors. `WAREHOUSE_TABLES` (23 names) and `WAREHOUSE_VIEWS` (32 names, the first built as `"wh_v_memory" + "_recent"`) define coverage order. `WAREHOUSE_KINDS` is `["memory", "event", "resource", "doc"]`.
- `warehouseDatabaseFromEnv(env)`, `warehouseConfigFromEnv(env)`, `escapeWarehouseString(value)`, `clampWarehouseLimit(limit)`, `buildWarehouseSearchSql(text, limit, database, opts)`, `buildWarehouseCoverageSql(database)`, `buildWarehouseViewCountSql(view, database)`, `buildWarehouseDocsStaleSql(database)`, and `parseWarehouseRows(body)` are exported helpers used internally by `runWarehouse`.
- Exported types are `WarehouseConfig`, `WarehouseCliHit`, and `WarehouseDeps`; `WarehouseDeps` allows injecting `env`, `fetch`, `now`, `out`, `err`, `spawnSyncRun`, and `syncScriptPath`. Constants `DEFAULT_WAREHOUSE_TIMEOUT_MS` (`4000`) and `DEFAULT_WAREHOUSE_DATABASE` (`"substrate_warehouse"`) are exported.

## Contracts

- Unknown subcommands, extra arguments to `status`/`coverage`, and malformed `search` arguments print `WAREHOUSE_USAGE` and return `2`. `search` requires a non-empty joined positional query; `--kind`, `--surface`, and `--limit` accept `--flag value` or `--flag=value`, unknown flags and missing or `--`-prefixed values fail, `--kind` must be in `WAREHOUSE_KINDS`, `--surface` must be non-empty, and `--limit` must match `^\d{1,9}$` and be at least `1`. `--` ends flag parsing.
- When `DATABEND_URL` is unset or blank, `warehouseConfigFromEnv` returns `null`; `status`, `search`, and `coverage` then print their `state: "unconfigured"` JSON shapes and return `0`. `sync` is handled before this check and returns the spawned runner's status, or `1` when it has none.
- A failed query for `status`, `search`, or the main `coverage` query prints `state: "unavailable"` with a `reason` and returns `1`. Failed per-view or stale-docs queries during `coverage` do not fail the command; they contribute `rows: 0` and the command still returns `0`.
- `warehouseDb` returns the default database unless the value matches `^[A-Za-z_][A-Za-z0-9_]*$`. The timeout is accepted only when finite and between `100` and `120000` inclusive, otherwise `4000`. `clampWarehouseLimit` maps undefined or non-finite input to `10` and clamps other values to `1..50`.
- `buildWarehouseSearchSql` interpolates the escaped `LIKE` pattern and optional surface filter into `UNION ALL` branches ordered `memory`, `resource`, `doc`, `event`; the surface filter appears only in the `memory` and `event` branches, and an unrecognised `kind` in `opts` selects all branches. Snippets are truncated to `240` characters in SQL.
- `parseWarehouseRows` returns `null` unless the body is an object with array `schema` and `data`, no object `error`, and `state` either absent or `"Succeeded"`; schema entries must have string `name`s, and missing cells become `null`. `queryWarehouse` maps HTTP `401`/`403` to `"auth"`, status `>=500` to `"unavailable"`, other non-OK statuses and unparsable bodies to `"bad-response"`, and `AbortError`/`TimeoutError` throws to `"timeout"` (other throws to `"unavailable"`).

## Connections

- `packages/cli/src/warehouse.ts` imports `spawnSync` from `node:child_process` and `join` from `node:path`. It reads `DATABEND_URL`, `DATABEND_USER`, `DATABEND_PASSWORD`, `SUBSTRATE_DATABEND_DB`, and `SUBSTRATE_DATABEND_TIMEOUT_MS` from `deps.env ?? process.env`.
- Queries are `POST ${url}/v1/query/` calls through `deps.fetch ?? fetch`, with Basic `authorization` built from the configured user and password, a JSON `{sql}` body, and `AbortSignal.timeout(config.timeoutMs)`. Printed JSON contains only state, database, version or hits, counts, latency, and failure `reason`; the configured URL and password are not fields in any printed object.
- Default `sync` runs `process.execPath` on `scripts/databend-sync.ts` resolved as `join(import.meta.dir, "..", "..", "..", "scripts", "databend-sync.ts")` unless `deps.syncScriptPath` overrides it, with `stdio: "inherit"` and arguments passed through unchanged.

## Review notes

- Check that changes to `WAREHOUSE_TABLES` keep `buildWarehouseCoverageSql` valid, since it emits `count(*)` and `max(ingested_at)` for every listed table, and that `totalRows` sums only table rows, not view rows.
- Check JSON field shapes for each `state` value in all three read subcommands, and that `sync` still bypasses the unconfigured branch and propagates status.
- Check escaping order in `escapeWarehouseString` and the `LIKE` variant (backslash first), limit and timeout bounds, and the database-name fallback, since SQL is built by string interpolation.
- Check that sequential per-view queries in `coverage` still tolerate individual failures as `0`, and that changes to `WAREHOUSE_KINDS` update both argument validation and the SQL branch selection.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/worktree/deps.ts`
- `packages/collectors/src/claude-mem.ts`
- `packages/collectors/src/cursor-stop.ts`
- `packages/collectors/src/emit.ts`
- `packages/collectors/src/grok.ts`
- `packages/collectors/src/herdr.ts`
- `packages/collectors/src/muse.ts`
- `packages/collectors/src/plane.ts`
- `packages/mcp-server/src/dataplane/features/operations/testkit.ts`
- `packages/mcp-server/src/delta-resident.ts`
- `packages/projector/src/cursor.ts`
- `packages/projector/src/dataplane/client.ts`
- `scripts/docs-eval.ts`
- `scripts/docs-golden.ts`
- `scripts/doctor-operations.ts`
- `scripts/doctor-runtime.ts`
- `scripts/grok-connector-smoke.ts`
- `scripts/identity-check.ts`
- `scripts/monthly-backup-drill.ts`

## Files

- `packages/cli/src/warehouse.ts`
