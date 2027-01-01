# Runbook: Iceberg lakehouse over Cloudflare R2 (v1.19 phase 130)

Archived ledger periods and recall telemetry as Iceberg tables. Decision and limits: [ADR 0026](../adr/0026-iceberg-catalog-and-writer.md).
Everything is off by default. The server never opens the catalog; one operator command does.

## Commands

`bun scripts/iceberg-lakehouse.ts <command>`

| Command | Does |
| --- | --- |
| `health` | asks the catalog and the bucket whether they answer |
| `write-period DAY` | re-verifies one archived UTC day, then adds it to `ledger_events` and `ledger_periods` |
| `write-hours START END` | adds the anchored hours that start in `[START, END)` to `ledger_periods` as `hour` rows; whole UTC hours, for example `2026-01-31T05:00Z` |
| `export-recall DAY` | copies one closed UTC day of recall telemetry from ClickHouse to `recall_events` |
| `attribution DAY` | the recall attribution report, read by ClickHouse from the Iceberg copy |
| `chain-parity DAY` | `wh_v_ledger_chain` over `wh_events` and over `ledger_events`, both in Databend, with row counts and hashes |
| `maintain --dry-run` | lists snapshots to expire, files to compact and objects left unreferenced; changes nothing |
| `maintain --apply` | does the first two; never deletes an object |
| `drill [--record FILE]` | rebuilds the manifest index from the catalog and verifies every period from the bucket, timed |

`SUBSTRATE_ICEBERG=off` (the default): each command says so and exits 0. `shadow`: reads and checks, and a write reports what it would commit. `enforce`:
writes commit. Exit codes: 0 done, 1 refused or mismatched, 2 configuration, 3 a service did not answer.

A write is safe to repeat: a day already there is `already there`. If a day is refused with `batch`, the table holds other content for it (for
instance the period was exported again, with a new `created_at`). Compare the two before doing anything; the archive is the record.

`write-hours` needs `GREPTIME_URL`, and refuses a non-devnet `SOLANA_RPC_URL` before it reads. It copies what the ledger's `anchors` rows say;
it does not read the chain again. A repeat is recognised by the first and last hour it wrote, so do not overlap windows: an hour in two different
windows gets two rows.

## Turn it on (OPERATOR ONLY; needs the Cloudflare account)

1. Create the bucket and enable R2 Data Catalog on it. The catalog page shows the catalog URL and the warehouse name. **Leave managed compaction and
   snapshot expiry off.**
2. Add a bucket lock rule on the archive prefix (`ledger-archive/`, which covers the manifests and the blobs), indefinite or longer than any TTL.
   Do not lock the catalog's own prefix.
3. Make an S3 key for the bucket, and an API token that can read bucket locks and use the data catalog.
4. In the shared environment file set `SUBSTRATE_R2_ENDPOINT`, `SUBSTRATE_R2_ACCESS_KEY_ID`, `SUBSTRATE_R2_SECRET_ACCESS_KEY`, `SUBSTRATE_R2_API_TOKEN`,
   `SUBSTRATE_LEDGER_ARCHIVE_BUCKET`, `SUBSTRATE_ICEBERG_CATALOG_URL` and `SUBSTRATE_ICEBERG_WAREHOUSE`. Never print the file.
5. `SUBSTRATE_ICEBERG=shadow`: run `health`, then `write-period` for one archived day. It must say `would commit`.
6. `SUBSTRATE_ICEBERG=enforce`: run the same day, then `drill`.
7. `SUBSTRATE_R2_BUDGET_ALERT=on` adds the `r2` row to `fabric_status`: this process's calls against the free allowance, `degraded` from 80 percent.

With the endpoint set, `SUBSTRATE_LEDGER_ARCHIVE_GATE=on` also needs the lock: `retention_unlocked` means no active rule holds the day's manifest and
blob, `retention_unreadable` that the rules could not be read. Both refuse the TTL.

Rollback: `SUBSTRATE_ICEBERG=off`. To leave R2 as the archive bucket, unset `SUBSTRATE_R2_ENDPOINT`; Bun's S3 environment applies again.

## Turn it on against Polaris (the estate plane, D6)

The estate's own catalog plane replaces the R2 wiring without touching it: while `SUBSTRATE_ICEBERG_CLIENT_ID` is set, the opener
mints the catalog bearer from that credential and reads the bucket from the warehouse's own S3 endpoint; unset it and the R2 wiring
above applies again, unchanged.

1. In Polaris, mint a dedicated principal for the lakehouse (never the archive writer's, never root), a principal role for it, and a
   catalog role on the warehouse catalog holding only what the lakehouse needs on its own namespace: read properties, create, list,
   read and write its tables. The runs ask for that role by scope (`SUBSTRATE_ICEBERG_OAUTH_SCOPE=PRINCIPAL_ROLE:<role>`).
2. Make an S3 user for the warehouse bucket with read/write on the lakehouse's table prefix and the archive prefix
   (`ledger-archive/`), nothing else.
3. In the shared environment file set `SUBSTRATE_ICEBERG_CLIENT_ID`, `SUBSTRATE_ICEBERG_CLIENT_SECRET`,
   `SUBSTRATE_ICEBERG_OAUTH_SCOPE`, `SUBSTRATE_ICEBERG_S3_ENDPOINT`, `SUBSTRATE_ICEBERG_S3_ACCESS_KEY_ID`,
   `SUBSTRATE_ICEBERG_S3_SECRET_ACCESS_KEY` and `SUBSTRATE_ICEBERG_S3_REGION`, plus `SUBSTRATE_LEDGER_ARCHIVE_BUCKET` naming the
   warehouse bucket, `SUBSTRATE_ICEBERG_CATALOG_URL` (the catalog's base URL; the token endpoint hangs below it) and
   `SUBSTRATE_ICEBERG_WAREHOUSE`. No bearer token is ever set: the opener mints one per run and refreshes it as it ages. Never
   print the file.
4. `SUBSTRATE_ICEBERG=shadow`: run `health`, then `write-period` for one archived day. It must say `would commit`.
5. `SUBSTRATE_ICEBERG=enforce`: run the same day, then `drill`, then `chain-parity <day>`.

The runs stay manual: no unit schedules them. Rollback: `SUBSTRATE_ICEBERG=off`, or unset `SUBSTRATE_ICEBERG_CLIENT_ID` to fall
back to the R2 wiring.

## Reading it from the engines (OPERATOR ONLY, once each)

Databend, for `chain-parity`. The names are the ones the command uses:

```sql
CREATE CATALOG substrate_iceberg TYPE = ICEBERG CONNECTION = (
  TYPE = 'rest' ADDRESS = '<catalog url>' WAREHOUSE = '<warehouse>' "token" = '<token>'
  "s3.endpoint" = '<R2 endpoint>' "s3.access-key-id" = '<key id>' "s3.secret-access-key" = '<secret>' "s3.region" = 'auto'
)
```

ClickHouse, for `attribution`. The path is the table's location, which the catalog page shows:

```sql
CREATE TABLE substrate_iceberg_recall_events ENGINE = IcebergS3('<R2 endpoint>/<bucket>/<table path>/', '<key id>', '<secret>')
```

Both engines keep these keys, so give them a read-only key. The twin tests run both statements except the `token` option: the twin's catalog takes none, so
check that option's name against the Databend version in use. The substrate itself sends only `SELECT`: the plane guard refuses anything else, and the server refuses it under `readonly=1`.

## Maintenance unit

`infra/vps/substrate-iceberg-maintain.service` and `.timer` run `maintain --dry-run` weekly into the journal. They are staged: nothing installs them.
Expired are snapshots older than 7 days, always keeping the newest 5, the current one and any tagged one. Compaction rewrites files into one of up to 64 MB
once 8 or more fit. Read a dry run before the first `--apply`, which is a command run by hand.

## Twin

A catalog, an S3 bucket, ClickHouse and Databend on loopback, with throwaway keys:

```sh
docker compose -p xfd130 -f infra/iceberg-twin/compose.yml --profile engines up -d --wait
SUBSTRATE_TEST_ICEBERG_CATALOG_URL=http://127.0.0.1:18181 SUBSTRATE_TEST_ICEBERG_S3_URL=http://127.0.0.1:18333 \
SUBSTRATE_TEST_CLICKHOUSE_URL=http://127.0.0.1:18123 SUBSTRATE_TEST_DATABEND_URL=http://127.0.0.1:18000 \
  bun test packages/mcp-server/src/iceberg-lakehouse.twin.test.ts
docker compose -p xfd130 -f infra/iceberg-twin/compose.yml --profile engines down -v
```

The last recorded drill is in [iceberg-restore-drill-timings](../iceberg-restore-drill-timings.md).
