# ADR 0026: Iceberg lakehouse — R2 Data Catalog as the catalog, a small writer of our own, and the ledger archive as the source

- **Status:** Accepted (decision recorded; every flag off, nothing provisioned or deployed)
- **Date:** 2026-12-22
- **Tickets:** SWC-672 (phase 130), SWC-691 to SWC-700 (XFD-11 to XFD-20)
- **Builds on:** ADR 0024 (Iceberg on Cloudflare R2 is the archive role)
- **Affects:** `planes/iceberg*.ts`, `iceberg-lakehouse.ts`, `r2.ts`, `ledger-period-archive*.ts`, `scripts/iceberg-lakehouse.ts`, `infra/iceberg-twin`
- **Runbook:** [iceberg-lakehouse](../runbooks/iceberg-lakehouse.md)

The owner's answer of 2026-12-22 bounds this phase: build it switched off, with no cloud account or bucket; live hookup waits for the accounts.

## Decision

1. **Catalog: Cloudflare R2 Data Catalog**, reached only through the open Iceberg REST protocol. It is part of the bucket, so there is no catalog
   service or database to run, back up or patch. The client uses four calls (configuration, load, create, commit) and nothing specific to
   Cloudflare, so another REST catalog is a change of URL.
2. **Twin: the Apache Iceberg project's REST fixture over a local S3 server** (`infra/iceberg-twin`), images pinned by digest, loopback ports only.
3. **Writer: our own**, in `planes/iceberg-format.ts` and `planes/iceberg.ts`. The repo has no Iceberg, Avro or Parquet dependency, and three flat,
   unpartitioned, append-only tables need little of either format. The twin tests prove the output with three independent readers: the
   catalog itself, ClickHouse and Databend.
4. **Iceberg is derived.** The period archive (manifest and events blob) stays the record and the only input of the TTL gate. Rows are built only from a
   period that has just re-verified.

## Tables

| Table | Rows | Source |
| --- | --- | --- |
| `ledger_periods` | `day`: one archive manifest (chain head, count, blob SHA-256). `hour`: one anchored hour with its devnet verdict (XFD-68) | the period archive; the ledger's anchors |
| `ledger_events` | session, time, id, hash, `prev`. No summary, payload or actor | the period archive's events blob |
| `recall_events` | the columns of `substrate_recall_events`: a query hash and counts, never text | ClickHouse, one closed day at a time |

`ledger_events` is not in the catalogue's text. `wh_v_ledger_chain` checks events, so it cannot run over period rows alone (XFD-16).

## Rules

- One batch is one snapshot. Its key and SHA-256 are committed with it as a table property. A repeat is a no-op, and other content under a used
  key is refused. The property survives snapshot expiry and compaction, which a snapshot summary would not.
- Every commit asserts the current snapshot. A concurrent writer fails and runs again.
- Schemas only grow, by nullable columns with new ids (`fixtures/iceberg-schemas.json`, XFD-14). The writer refuses a live table that differs. It does not
  alter one: the first added column needs an operator step or that code.
- Nothing deletes an object. Expiry removes snapshots from the table and prints the objects nobody names any more.
- **R2 Data Catalog's managed compaction and snapshot expiry stay off for these tables.** The substrate's reader reads only files the substrate wrote, and
  a file rewritten by another engine would stop the restore drill. Our own job does both, dry-run first.

## Retention lock

R2 has no per-object lock in its S3 API; it has bucket lock rules by key prefix. With `SUBSTRATE_R2_ENDPOINT` set, the archive gate reads the rules through
the Cloudflare API and refuses the TTL unless an active rule holds both the manifest and the events blob. An unreadable answer refuses. A bucket that
is not on R2 keeps the gate it had, because no lock was ever checked there and adding one would change a shipped behaviour.

## Rejected

| Option | Why not |
| --- | --- |
| A self-hosted catalog (Lakekeeper, Polaris, a JDBC catalog) | One more stateful service on hosts that ADR 0024 is thinning out |
| Writing through ClickHouse or Databend | ClickHouse is on ADR 0024's retirement list, and Databend's Iceberg writes were unverified there; either would make a reader the writer of the archive |
| A library (PyIceberg, a Parquet package) | A new dependency for one writer; to reconsider when a table needs partitions, nested types or files written by others |

## Costs and limits

- The writer holds one batch in memory. A day is far below the limit; a much larger batch would need several files per snapshot.
- Unverified until the accounts exist: anything R2 Data Catalog does differently from the reference catalog, and its token scopes. The lock
  rule shape is from Cloudflare's API documentation, read on 2026-12-22, and was not called.
- ADR 0024 retires the ClickHouse plane. XFD-17 was asked for and works on it; it adds one table definition and no new dependency on that plane.
