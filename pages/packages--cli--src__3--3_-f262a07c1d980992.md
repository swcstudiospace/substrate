<!-- openwiki:v1 {"module":"packages/cli/src (3/3)","sourcesHash":"522c6d33c9125d17425e8daab791f2982f5c211ba8e2e7be23d7e536da04b904","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/cli/src/warehouse.ts"]} -->
# packages/cli/src (3/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the `substrate warehouse` command implementation in `packages/cli/src/warehouse.ts`, giving operators direct access to status, text search, coverage counts, and synchronisation for the Databend-backed warehouse without involving a server.

## Interface

Exported constants in `packages/cli/src/warehouse.ts` are `WAREHOUSE_USAGE`, `WAREHOUSE_TABLES`, `WAREHOUSE_VIEWS`, `WAREHOUSE_KINDS`, `DEFAULT_WAREHOUSE_TIMEOUT_MS` (`4000`), and `DEFAULT_WAREHOUSE_DATABASE` (`substrate_warehouse`). `WAREHOUSE_TABLES` lists 24 `wh_*` tables and `WAREHOUSE_VIEWS` lists 33 `wh_v_*` views, both in coverage-report order; the first view name is constructed as `"wh_v_memory" + "_recent"`.

Exported types are `WarehouseConfig`, `WarehouseCliHit`, and `WarehouseDeps`. `WarehouseDeps` injects `env`, `fetch`, `now`, `out`, `err`, `spawnSyncRun`, and `syncScriptPath`; `out`, `err` are required.

Exported functions are `warehouseDatabaseFromEnv`, `warehouseConfigFromEnv`, `escapeWarehouseString`, `clampWarehouseLimit`, `buildWarehouseSearchSql`, `buildWarehouseCoverageSql`, `buildWarehouseViewCountSql`, `buildWarehouseDocsStaleSql`, `parseWarehouseRows`, and `runWarehouse`. No caller outside this file is shown in the provided source. Internally, `runWarehouse` is the entry point taking `argv` and `deps` and returning an exit code; it dispatches on `argv[0]` to `status`, `search`, `coverage`, or `sync`, and calls the SQL builders and `parseWarehouseRows` via its internal query helper.

## Contracts

`runWarehouse` returns `2` and writes `WAREHOUSE_USAGE` to `err` for an unknown subcommand, for extra arguments to `status` or `coverage`, and for any `search` usage error. It returns `0` for successful reads and for unconfigured reads, `1` for a configured read that fails, and for `sync` it returns whatever the sync runner returns.

Unconfigured behaviour is determined solely by `warehouseConfigFromEnv` returning `null` when `DATABEND_URL` is unset, empty, or whitespace-only. In that case each read prints its JSON shape with `state: "unconfigured"` and empty collections or null fields, and returns `0`; no query is attempted.

`sync` is handled before any configuration check and before subcommand validation of the other branches. Its default runner executes `spawnSync(process.execPath, [script, ...args], { stdio: "inherit", env })`, writes a message to `err` if `result.error` is set, and returns `result.status ?? 1`. The default script path is `join(import.meta.dir, "..", "..", "..", "scripts", "databend-sync.ts")`.

`warehouseConfigFromEnv` trims the URL and strips trailing slashes, defaults `user` to `"root"` when `DATABEND_USER` is blank, defaults `password` to `""`, and accepts `SUBSTRATE_DATABEND_TIMEOUT_MS` only when finite and between `100` and `120000`, otherwise using `4000`. `warehouseDatabaseFromEnv` and the internal database fallback accept only names matching `/^[A-Za-z_][A-Za-z0-9_]*$/`; anything else becomes `substrate_warehouse`.

`clampWarehouseLimit` maps undefined or non-finite input to `10` and otherwise floors and clamps into `1..50`. Search limits parsed from `--limit` must additionally match `/^\d{1,9}$/` and be at least `1`, or parsing fails.

`parseSearchArgs` joins positionals with spaces into the query, supports `--flag value` and `--flag=value`, treats `--` as positional-only, rejects unknown flags, missing or `--`-prefixed flag values, empty `--surface`, and `--kind` values outside `WAREHOUSE_KINDS`. `runWarehouse` rejects an empty or whitespace-only query as usage.

`escapeWarehouseString` escapes backslash, single quote, carriage return, and newline for a single-quoted literal. The internal LIKE escaper additionally escapes `%` and `_`. `buildWarehouseSearchSql` interpolates the escaped pattern, optional surface filter, database, and clamped limit into a `UNION ALL` over the memory, resource, doc, and event branches in that order; a recognised `kind` keeps only that branch and an unrecognised one is ignored by that builder, while the surface filter is appended only to the memory and event branches. Results are ordered by kind rank then `updated_at DESC`, with snippets truncated via `substr(body, 1, 240)` or the event equivalent.

`parseWarehouseRows` returns `null` unless the body is a non-array object whose `state` is absent or `"Succeeded"`, whose `error` is not a non-null object, and whose `schema` and `data` are arrays with every schema entry having a string `name`. Rows are built by positional mapping of `data` cells onto schema names, with missing cells becoming `null`.

The internal query helper POSTs to `${url}/v1/query/` with Basic auth and `AbortSignal.timeout(timeoutMs)`, and never propagates server text: HTTP `401`/`403` map to reason `"auth"`, status `>=500` to `"unavailable"`, other non-OK statuses and unparsable bodies to `"bad-response"`, and thrown `AbortError`/`TimeoutError` to `"timeout"` with other throws as `"unavailable"`. Printed JSON on failure contains only that closed reason string.

For `coverage`, failure of the main tables query returns `1` with `state: "unavailable"`. Each view is then queried sequentially with its own count SQL; a failing or empty view query contributes `rows: 0` and `newestIngestedAt: null` without failing the command. A failing stale-docs query likewise yields `docsStale: 0`. `totalRows` sums table rows only, not view rows.

## Connections

`packages/cli/src/warehouse.ts` depends on `spawnSync` from `node:child_process` and `join` from `node:path`. It reads environment variables `DATABEND_URL`, `DATABEND_USER`, `DATABEND_PASSWORD`, `SUBSTRATE_DATABEND_DB`, and `SUBSTRATE_DATABEND_TIMEOUT_MS` through `deps.env ?? process.env`. It calls the Databend HTTP endpoint `/v1/query/` through `deps.fetch ?? fetch`, and measures latency with `deps.now ?? Date.now`. Its SQL targets the tables and views named in `WAREHOUSE_TABLES` and `WAREHOUSE_VIEWS` within the configured database. The `sync` branch depends on the external `scripts/databend-sync.ts` script unless `syncScriptPath` or `spawnSyncRun` is injected.

## Review notes

Check that additions or removals keep `WAREHOUSE_TABLES` and `WAREHOUSE_VIEWS` aligned with the actual warehouse schema and with their coverage ordering, since coverage iterates these lists directly. Check any new SQL interpolation passes through `escapeWarehouseString`, the LIKE escaper, the database-name validation, or the numeric limit clamp as appropriate, and that no printed JSON gains fields carrying the URL, password, or server response text. Check that exit-code behaviour is preserved for each path: `2` for usage, `0` for unconfigured, `1` for configured unavailability, and passthrough for `sync`. Check changes to `parseSearchArgs` against both flag forms, `--` handling, and rejection cases, and changes to `parseWarehouseRows` against malformed schema, non-`Succeeded` state, and error bodies. Check that view and stale-docs failures remain non-fatal to `coverage` while a tables-query failure remains fatal.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/session/hook.ts`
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

## Files

- `packages/cli/src/warehouse.ts`
