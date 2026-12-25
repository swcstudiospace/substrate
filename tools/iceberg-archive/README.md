# tools/iceberg-archive — receipts archive through the Iceberg REST catalog

Resource Uplift programme (goal_83403328b137), Wave 5 (goal_bbb7c8cec18d).
Design record: `.planning/phases/w5-iceberg/W5-RECORD.md` in
`~/workspace/programmes/resource-uplift-openwiki-chain-spacetime-iceberg/`.

## Role

Iceberg's live data role in the estate: the tabular archive of the
continuum's ledger receipts. On an hourly timer, `iceberg_archive.py run`

1. reads the set of `receipt_id`s already in `archive.ledger_receipts`
   through the spike REST catalog (127.0.0.1:18184),
2. extracts Databend `kanbanos_bridge.continuum_receipts` (the source of
   truth),
3. appends exactly the new receipts as one snapshot, **through the REST
   catalog** (never around it), with snapshot properties naming the
   pipeline and source,
4. verifies parity (catalog total = archived-before + appended = source
   count at extract time), and
5. emits `continuum.iceberg.commit` onto CONTINUUM_MACHINES (JetStream,
   HPUB + `Nats-Msg-Id` dedupe, PUBACK required). A no-delta run emits
   `continuum.iceberg.health` instead — no empty snapshots.

The delta is computed from the catalog itself (receipt_id set difference),
so there is no watermark file to diverge: any failed run changes nothing
and the next run re-derives the same delta.

## Named callers

- **Writer:** `substrate-iceberg-archive.timer` (hourly, `Persistent=true`)
  → `substrate-iceberg-archive.service` → `iceberg_archive.py run`.
- **Readers:** Databend analytical queries through the pre-registered
  `spike_cat` REST attach (the publisher's freshness check, any seat);
  `iceberg_archive.py verify` reports source / spike_cat / PyIceberg
  counts side by side; `health` probes the catalog and emits the health
  event.

## Boundaries

- Writes go only to `archive.ledger_receipts`, appends only, through the
  REST catalog. `archive.trading_events` and `rust_probe.writer_probe`
  are read-only here (they belong to the Iceberg archive-tier programme,
  goal_889faea5d4be — see the coordination note in the W5 record).
- The catalog is the spike fixture image by design decision (W5 record
  D1): the fixture→production-catalog question stays with the
  archive-tier programme's Phase 3 gate. The archive is a copy; Databend
  remains the source of truth, so a catalog failure loses freshness,
  never data.
- The job is a leaf: failures exit non-zero with a structured JSON
  result and stall nothing upstream.

## Configuration

Environment only (the unit's `EnvironmentFile=/etc/substrate/substrate-iceberg.env`,
root 0600, assembled server-side at install; values never logged):

| Var | Default |
|---|---|
| `ICEBERG_REST_URI` | `http://127.0.0.1:18184` |
| `ICEBERG_WAREHOUSE` | `s3://warehouse/` |
| `ICEBERG_TABLE` | `archive.ledger_receipts` |
| `S3_ENDPOINT` | `http://127.0.0.1:19000` |
| `S3_REGION` | `us-east-1` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | — (required) |
| `DATABEND_URL` | `http://127.0.0.1:18000` |
| `DATABEND_USER` / `DATABEND_PASSWORD` | — (required) |
| `DATABEND_SOURCE` | `kanbanos_bridge.continuum_receipts` |
| `DATABEND_CATALOG_TABLE` | `spike_cat.archive.ledger_receipts` |
| `NATS_URL` | — (required) |

## Install (estate release pattern)

`git archive` of the merge sha →
`/data/opt/substrate-iceberg-archive/releases/<sha>/`, `current` symlink,
dedicated venv at `/data/opt/substrate-iceberg-archive/venv`
(pyiceberg 0.11.1, pyarrow 27.0.0 — the versions proven on this host),
units from `systemd/` installed to `/etc/systemd/system/`.

## Tests

`python3 -m pytest tools/iceberg-archive/` — stdlib-only unit tests for
the delta computation, event payloads, HPUB framing, endpoint parsing
and settings validation. Live behaviour is proven by live runs (see the
W5 record), not by mocks.
