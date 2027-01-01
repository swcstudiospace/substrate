# Runbook: cross-resource consistency checks

`bun run check:resources` compares what the stores hold (v1.19 phase 132). It is run by hand, from the release the services run, with the service's environment file loaded. It repairs nothing. Its one write is `backfill --apply`.

It is a different tool from `substrate consistency verify` ([consistency-verify.md](consistency-verify.md)), which compares memory entries with Hindsight and the ledger's write notes.

| Command | Question | Exit 3 means |
| --- | --- | --- |
| `verify [--period DAY]` | Do the ledger, its Timescale mirror, Databend and Iceberg hold the same event hashes for one UTC day? Also reads each plane's clock. | A store is missing rows, or holds extra, differing, damaged or conflicting ones. |
| `triple [--period DAY]` | Do the ledger, Databend and Iceberg agree on the day's chain head and event count? | The diverging leg is named, with what it differs on: `count`, `head`, `chain` or `damaged`. |
| `parity [--sample N] [--seed TEXT]` | Do Qdrant, LightRAG and Anda hold a sample of what is in force? One seed always names the same ids. | A plane lacks sampled ids. They are listed. |
| `forget --id fg_...` | Did every derived plane drop the entries this forget tombstoned? | An entry survives. It is listed by id. |
| `backfill --plane databend\|iceberg --from DAY --to DAY`, `backfill --plane qdrant` | Which rows does the plane lack? | Not used. |

Every command takes `--json`. The default period is yesterday, and a day that is not over is refused. `--to` is exclusive.

The other exit codes: 0 clean, or a backfill that ran to its bound; 1 incomplete, because a store failed, is absent or cannot answer; 2 usage. An incomplete check is never reported as clean.

## What limits a verdict today

- **Iceberg.** Its leg is `off` while `SUBSTRATE_ICEBERG` is off, and `triple` then answers `partial` (exit 1) at best. With `shadow` or `enforce` it reads `ledger_events` ([iceberg-lakehouse.md](iceberg-lakehouse.md)). The table holds archived days only: a day `ledger_periods` does not name is `failed`, so pick an archived `--period`.
- **Anda.** The pinned Nexus has no read by entry id (the MF16 exact read takes a Nexus element id, which an entry does not carry), so a configured Anda answers `unsupported`. It keeps a `forget` verdict at `incomplete`.
- **Databend.** The scheduled sync mirrors a bounded number of the newest events per run and prunes old ones, so an older day can be short for that reason alone. `backfill` closes the gap.
- **Forgets.** `memory.forget` deletes the Hindsight document. Nothing deletes the entry's Qdrant point or its `wh_memory` row, so `forget` lists them as survivors until something does.

## Backfill

A dry run is the default: it lists the source ranges, how many rows each has and how many the plane lacks, and writes nothing.

```sh
bun run check:resources backfill --plane databend --from 2026-12-19 --to 2026-12-21
bun run check:resources backfill --plane databend --from 2026-12-19 --to 2026-12-21 --cursor /var/lib/substrate/backfill-databend.json --apply
```

- `--apply` needs `--cursor FILE`. The cursor is saved after each batch is written. Run the same command again to resume a stopped run, or one that ended at `row-cap` (`--max-rows`, default 10000).
- Each batch is checked by content hash before it is written, so a resumed run writes no hash twice. A cursor file belongs to one plane and range, and is refused for another.
- Run one backfill per plane at a time, and stop `substrate-databend-sync.timer` while `--plane databend --apply` runs. Databend has no unique key, so two writers that check at the same moment can both insert a row.
- `--plane qdrant` embeds through `TEI_URL`. It refuses while `SUBSTRATE_TEI_REMOTE` is on, because vectors of two models must not share a collection.
- `--plane iceberg` adds archived days to the lakehouse, so its rows are days. Each is re-verified from the bucket first. A day with no archive is counted `fresh` but not `written`; delete the cursor file to revisit it after archiving it. `--apply` needs `SUBSTRATE_ICEBERG=enforce`.
- ClickHouse has no backfill: its only source is the Redpanda topic, which the telemetry sink resumes itself.

## Events

Each finding is a `warning` with `payload.action` `consistency.finding`: the check, the plane, a code (`mismatch`, `diverged`, `failed`, `drift`, `survivor`, `skew`), a count, and at most 20 ids or hashes. It never holds document text, a URL or an error message. Findings are printed. With `SUBSTRATE_CONSISTENCY_EVENTS=on` they are appended to the ledger too, and one that is not stored makes the run fail.

The daily cross-layer reconcile emits the same event for a plane it could not read ([greptime-ledger.md](../greptime-ledger.md)).

## Related surfaces

- `fabric_status` carries `lag`: one row per configured derived plane, judged against its freshness budget.
- `GET /slo` carries `consistency`: the error budget of each data class ([observability.md](../observability.md)).
- `bun run check:dedupe-keys` names any publish call site without a dedupe key. `bun test` runs it.
