# Iceberg restore drill timings

Run at 2026-12-22T12:48:00.306Z. The manifest index was rebuilt from the Iceberg catalog and the bucket only; the ledger, the bucket's manifests and the host's archive were not read.
Written by `bun scripts/iceberg-lakehouse.ts drill --record <file>`; see [the runbook](runbooks/iceberg-lakehouse.md).

Result: **every period verified** over 10 periods and 200000 events.

| step | ms |
| --- | --- |
| rebuild manifest index | 80 |
| verify each period from the bucket | 10711 |
| compare the Iceberg events | 2962 |
| total | 13753 |

This run was on `infra/iceberg-twin` on the Forge server, over 10 made-up days of 20,000 events. No R2 bucket exists yet, so it says nothing about R2's own
latency. Production's first drill replaces this page.
