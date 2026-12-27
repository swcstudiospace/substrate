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

## Access control (FR-08, W7)

- The spike's S3 identity is the scoped MinIO user
  `substrate-iceberg-archive` (policy `substrate-iceberg-warehouse`:
  list/get/put/delete on the `warehouse` bucket only). The archive job
  and the spike REST catalog both connect with it; the MinIO root
  credential appears in no application config (it lives only in the
  MinIO container's own bootstrap env).
- The REST catalog is the Apache fixture image, which enforces **no**
  authentication: it answers unauthenticated and bogus-bearer requests
  alike (proven live, W7 record). Its port is bound to loopback +
  tailnet only, and its SQLite catalog file is owner-only on the host.
  Putting the catalog behind real authentication means replacing the
  fixture with a real catalog — the estate already runs Apache Polaris
  (continuum stack) and ADR 0026 names Cloudflare R2 Data Catalog for
  the production archive; either is a cutover decision, not a fixture
  setting. Until then the catalog-auth leg of FR-08 stays open on
  record.

## Redaction (FR-09, W7)

`iceberg_archive.py` redacts the `detail` column of every delta row
before append (estate secret shapes: PEM/private blocks, AWS keys,
provider tokens, bearer tokens, credential assignments). Each batch's
redaction receipt — counts and rule names, never values — rides the
snapshot properties (`archive.redaction.*`) and the commit event's
`redaction` field.

Rows archived before W7 are rewritten by the one-time remediation,
`iceberg_archive.py remediate` (run once on the host with the unit's
environment and `substrate-iceberg-archive.timer` stopped, so no append
lands mid-rewrite): it overwrites every archived row whose
`detail` still carries a secret shape with its redacted form, expires
every snapshot that predates the rewrite, and deletes the manifest
lists, manifests and data files only those snapshots referenced, so the
unredacted data files leave the bucket. It refuses to start while any
branch or tag other than `main` pins a snapshot, checks the row count is
unchanged, and a rerun after it completes rewrites nothing. FR-09 covers
existing rows once it has run; its JSON result is the receipt.

## Retention (FR-10, W7)

- Snapshot expiry: `substrate-iceberg-retention.timer` (daily) runs
  `iceberg_retention.py run`: snapshots older than **30 days** expire,
  the newest **10** are always kept (`ICEBERG_RETENTION_MAX_AGE_DAYS` /
  `ICEBERG_RETENTION_KEEP_LAST` override). The policy is also stamped
  on the table as `history.expire.*` properties. pyiceberg expiry
  removes snapshots from table history (metadata); physical deletion
  of files only an expired snapshot referenced is the engine
  orphan-cleanup leg and is not claimed.
- Bucket lifecycle (MinIO, read back Enabled on every archive bucket):
  `warehouse` and `wave-evidence` carry a 7-day expiry on the `tmp/`
  scratch prefix plus zombie delete-marker expiry; `build-artefacts`
  carries its pre-existing 30-day expiry. (This host's mc has no
  abort-incomplete-multipart rule flag; that rule is not claimed.)
  Live data objects are never lifecycle-expired — Iceberg snapshot
  expiry owns snapshot removal, so a lifecycle rule can never orphan
  a live snapshot.
