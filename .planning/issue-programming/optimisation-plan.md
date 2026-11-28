# Optimisation Plan (P0–P3) — lowest-cost path

Date: 2026-11-23. Scope: local spec only. Sources: `.planning/audit/outstanding-phases.md`,
`markdown-verification-15.md`, `substrates-databases-inventory.md`, `quality-baseline.md`,
`audit/FINAL-REPORT.md` (baselines restated below). No bulk ingest, no Linear/Notion writes;
reconciliation and deletes are operator-gated (`docs/runbooks/corpus-sync.md` pattern).

## Recorded baselines

| Signal | Reading (2026-11-23) | Threshold / target | Status |
|---|---|---|---|
| Corpus manifest | **21 rows, 21 active, 0 tombstoned, v21**; programming-desk only (planning-summary 20, readme 1; tier 2: 21) | — | baseline |
| Freshness | last ingest `2026-11-16T21:56:15Z`; **lag ~559k s** (559785 s at 09:26Z) | `corpus.slo` 86400 s | breached — corpus is the 1 degraded fabric row (7 ok / 1 degraded / 1 unconfigured) |
| Dry-run reconcile | **orphans 432, adds 35** | — | unapplied; bulk reconcile operator-gated |
| Recall / latency | **recall@5 `null`, ingest throughput `null`** | recall 0.6; throughput 0.2 doc/s | unmeasured |
| TTFB / latency thresholds | **no baseline measured** | SLO TTFB threshold (set in P0) | unmeasured |
| LightRAG | v1.5.7, PGTableGraphStorage, `/health` 200, `pipeline_busy:false`; mode `naive` (hybrid deferred) | — | healthy, retrieval quality unmeasured |
| TEI | BAAI/bge-small-en-v1.5 @ 8080, ~2 ms | recall@5 0.6 | ok, just wired; no ingest through it yet |
| Stores | TimescaleDB (index), GreptimeDB (ledger), Dragonfly (cache TTLs 300/600/60 s), Hindsight (pending=0) — all RUNNING_HEALTHY | — | probes green; no throughput/slow-query baselines |
| Quality gates | verify 31 pass parity; 113 pass / 33 PG-skip (Phase 71 group); 695 test files; boot-gate required; dependency-audit on PR | — | regression anchor for P0–P3 |

Trace spine: `substrate:m<ver>:p<num>`. Outstanding phases P0–P3 must not regress the above.

## Design direction (lowest-cost path)

Cheapest end-to-end fix is **incremental hash-keyed ingestion with reconciliation** — only
changed corpus documents are re-ingested; unchanged documents are skipped by content hash, and
reconciliation (adds/orphans) is reported before any delete. Hash-based stale detection replaces
mtime/wall-clock freshness (the 559k s drift came from trusting last-manifest-write time, not
source content). A typed graph over existing stores (milestone/phase/artifact/issue/resource
nodes; sequence/provenance/parentage/usage edges) gives parentage and orphan traversal without a
new store: build on TimescaleDB index tables + LightRAG PGTableGraphStorage, validate on write,
and traverse for orphan cleanup. DB work is pushdown/batching/dedup only — no new schema platform.

## P0 — Measure baselines

Goal: make every later trade-off measurable before changing behaviour.

- Measure corpus baseline: manifest row count (21), freshness lag (559k s), orphan count (432),
  adds (35); record as the pre-change checkpoint.
- Measure retrieval baseline: recall@5 (currently `null`) against a fixed golden set; record
  TTFB (p50/p95) for `docs_search` naive mode; record ingest throughput (currently `null`)
  via TEI embeddings. These become the SLO thresholds (recall 0.6, throughput 0.2 doc/s,
  TTFB p95 budget) for P1–P3 gates.
- Measure DB baselines: TimescaleDB slow-query log, GreptimeDB write/query throughput,
  Dragonfly hit-rate per TTL tier (300/600/60 s), Hindsight recall latency. All currently
  unmeasured — probe truth only.
- Measure quality-gate baseline: `bun run verify` / `verify.test.ts` (31 pass) and Phase-71
  group (113 pass / 33 PG-skip) recorded; every P1–P3 phase must re-run and hold these numbers.

Exit gate: baseline table above filled with measured recall@5, TTFB, throughput; no code change.

## P1 — Incremental ingestion + typed graph

Goal: stop paying full re-ingest cost; make parentage/orphans queryable.

- **Incremental hash-keyed ingestion**: key each corpus document by content hash (sha256 of
  source bytes + repo/path); maintain the manifest as hash → doc-id map. On each run, ingest
  only adds/changed hashes, skip unchanged, and reconcile deletes against the orphan list.
  Reconciliation report (adds/updates/orphans, counts + first mismatching key) is emitted
  before any mutation — clean run writes 0 rows (Phase 78 target).
- **Hash-based stale detection**: staleness = source hash ≠ ingested hash, not wall-clock age;
  freshness SLO re-defined on hash drift. Fixes the failure mode where the manifest timestamp
  sat 559k s while dry-run evidence claimed 15/15 completed.
- **Typed graph**: nodes = milestone / phase / artifact / issue / resource; edges =
  sequence (ordering), provenance (derived-from), parentage (belongs-to), usage (cited-by).
  Store in TimescaleDB index tables; mirror retrieval relations in LightRAG PGTableGraphStorage.
- **On-write validation**: reject writes with missing parentage/provenance or unknown node type;
  never create an orphan artifact/issue edge. Validation is synchronous and cheap (lookup only).
- **Orphan traversal**: BFS from roots (milestones) following parentage/sequence; nodes
  unreachable after bounded depth are reported as orphan candidates — the traversal that turns
  the 432-orphan number into a named list.

Trade-offs: hash computation per document per run (CPU ~O(bytes), negligible vs embedding cost);
graph writes add latency to ingest path (validation + edge inserts) in exchange for query-time
parentage/orphan traversal; incremental runs shift cost from throughput to correctness — recall
must be re-measured after P1 to confirm no regression vs P0 baseline.

Exit gate: incremental run on unchanged corpus writes 0 rows; changed-hash docs only are
re-ingested; orphan traversal reproduces the 432 count by name; recall@5 ≥ P0 baseline.

## P2 — DB optimisation (indexing / pushdown / batching / dedup)

Goal: cut latency and cost on the hot paths — only after P1 makes the query shape known.

- **Indexing**: composite indexes on TimescaleDB graph tables (node-type, parent-id) and corpus
  manifest (repo, hash, kind, tier) matching P1 traversal/search patterns; `ANALYZE` after
  bulk ingest; review slow-query log from P0 baseline.
- **Pushdown**: move filtering/sorting into SQL (recall candidate selection, orphan traversal,
  per-layer counts) instead of fetching rows to the app; push cache-aside lookups to Dragonfly
  with the existing TTL tiers.
- **Batching**: batch embedding calls through TEI, batch ingest writes (manifest upserts),
  batch node/edge inserts from P1; bounded batch size to protect the 2 ms TEI probe latency.
- **Dedup**: content-hash dedup across repos (same document hash ingested once, referenced N
  times); idempotency keys on ingest writes so retries apply 0 duplicate effects (Phase 74/77
  pattern: replay writes 0 rows).

Trade-offs: index writes cost ingest throughput (more indexes = slower writes); batching adds
latency to first byte (larger batches, higher TTFB tail) in exchange for throughput; pushdown
couples app semantics to SQL dialect. Gate on P0 TTFB/throughput: any change that improves
throughput but breaches the TTFB p95 budget is rejected.

Exit gate: TTFB p95 and ingest throughput measured vs P0; deduped ingest of duplicate hashes
writes each unique hash once; slow-query count decreased or equal.

## P3 — Reconciliation + cleanup (only where proven)

Goal: remove drift that P1–P2 proved real; nothing else.

- Run scheduled read-only reconciliation (Phase 78 pattern): per-layer counts + first mismatching
  key, clean run = 0 writes. Repair only via a confirmed plan record; no destructive auto-repair.
- Cleanup candidates admitted **only** when proven by P1 orphan traversal + P2 evidence:
  named orphan nodes with hashes, duplicate-hash groups, stale graph edges. Each delete is
  tombstone-first (manifest tombstones already supported; 0 tombstoned today) so removal is
  reversible within the runbook window.
- Operator gate: bulk reconcile (432 orphans + 35 adds) remains operator-approved; P3 plans
  the window, it does not fire it.
- Keep the corpus freshness SLO (86400 s) green by scheduling incremental runs; freshness is
  hash-based, so a quiet source produces a 0-write run, not a breached SLO.

Trade-offs: reconciliation reads cost full-layer scans (O(rows)) on a schedule — accepted
because it is read-only; tombstone-first deletes cost storage (tombstoned rows retained) in
exchange for reversibility. No cleanup without a proven orphan list; unproven counts are
reported, never deleted.

Exit gate: reconciliation report with per-layer counts; 0 unplanned repairs; freshness SLO
within 86400 s after first incremental run; orphan count decreasing by named, proven groups only.

## Cost / latency summary

| Change | Cost | Latency | Gate |
|---|---|---|---|
| Hash-keyed incremental ingest | +CPU per doc (cheap) | −ingest time on unchanged corpus | 0 writes on unchanged run |
| Hash-based stale detection | manifest hash map (small) | −false-stale refreshes | freshness breach gone |
| Typed graph + validation | +writes per ingest | +write latency / −query traversal cost | orphan list reproduced |
| Indexing / pushdown | −read cost | −query latency | slow-query log down |
| Batching / dedup | −embedding + duplicate cost | +TTFB tail risk | TTFB p95 within budget |
| Reconciliation / cleanup | +scheduled scans | 0 user-facing (read-only) | 0 unplanned repairs |

## Sequencing

P0 measure → P1 incremental + graph → P2 DB optimisation → P3 reconciliation + proven-only
cleanup. Each phase carries its exit gate; no phase starts while the prior gate is red.
