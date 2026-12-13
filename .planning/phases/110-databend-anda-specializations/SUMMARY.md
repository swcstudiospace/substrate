# Phase 110 SUMMARY — Databend warehouse + Anda Cognitive Nexus specializations (v1.15, 20 features)

**Status:** Shipped — PR #345 merged `622eb7e6`, deployed `release-20261213-622eb7e6`, main CI green; Hindsight repointed to loopback (fabric hindsight ok) and prune timer installed live with clean first pass. Record: STATE.md v1.15 deploy record + runbook §13.11.
**Linear:** parent SPE-48021; W1 SPE-48022, W2 SPE-48023, W3 SPE-48024, W4 SPE-48025 (all In Review at write time).
**Notion:** https://app.notion.com/p/435bc1a0c7ae81e48509c2ca55fa30ea
**ADR:** docs/adr/0019-databend-anda-specializations-v115.md · Runbook §13 (docs/runbooks/databend-warehouse.md) · Plan: PLAN.md in this dir.

## The 20 features

### Warehouse (WH-1..WH-10)
1. **Ledger chain columns + view** — `hash`/`prev` added to `wh_events` (fresh DDL + `ALTER TABLE ADD COLUMN IF NOT EXISTS`, idempotent; sync selects quoted `"hash","prev"` from Greptime, absent → `""`); `wh_v_ledger_chain` (lag-window expected_prev mismatch rows). Cycle risk: none — view-only.
2. **Cache keyspace snapshots** — `wh_cache_snapshot` + `cache` sync source: bounded SCAN (`substrate:*`, ≤2000 keys), per-class key counts from DRAGONFLY_URL (read inside sources module; `RedisClient` isolated there). Live: 6 class rows.
3. **Hindsight bank trend** — `wh_v_hindsight_bank_trend` over `wh_hindsight_bank_stats`; live until the loopback repoint (post-merge), then populated by the existing bank-stat mirror.
4. **Sync-lag view** — `wh_v_sync_lag`: per-table rows/newest/lag_hours over all tables (coverage pattern, UNION ALL).
5. **Lease turnover view** — `wh_v_lease_turnover` over REAL kinds `claim`/`release` (verified at emit sites; there are no `graph.%` lease kinds) + steal kind `claim-steal` if present.
6. **Docs provenance gap** — `wh_v_docs_provenance_gap` + coverage field `docsProvenanceMissing` (wh_docs commit/source_path empty) through plane → service replies (status + coverage, 0 on all default paths).
7. **Title-boost ranking v2** — `buildSearchSql` ORDER BY: title-LIKE match first, then kind priority, then updated_at.
8. **Restore drill** — `scripts/databend-restore-drill.ts`: newest tarball → scratch container (`--entrypoint sh` tar-extract lesson applied; plain `docker run <image> sh -c` is ignored by the image entrypoint), per-table counts both sides, `{backup, drillCounts, liveCounts, match}`, exit 0 iff match, teardown unless `--keep`, refuses pre-existing drill container/volume unless `--force`. **Live proof: fresh backup → drill `match:true` across 17 tables.**
9. **Prune timer unit** — `substrate-databend-prune.service/.timer` (Mon 04:17, Persistent, own state dir, sync-shaped sandbox; measured exposure 8.1 → 4.7 with drop-in, ceiling 5.0 declared) running `--source=files --limit=1 --prune-older-than-days=90 --apply` (prune is not source-gated — verified in sync main flow). Installed live post-merge per HITL.
10. **Anchor-event gap view** — `wh_v_anchor_event_gap`: anchors whose graph has no anchor event in wh_events (coverage-integrity signal).

### Anda Nexus (NX-1..NX-10)
1. **healthz anda operations** — `/healthz` gains top-level `anda` entry (mirror of `databend`): configured/ok/breaker/lastErrorAt/version/latencyMs/lifecycle/operations (copy semantics; zero-filled when unconfigured). Fabric snapshot operations also copied.
2. **Compliance floor** — `anda-recall-floor` check (gauge `ANDA_RECALL_WORST_FLOOR = 0.5`): PASS ≥0.5, FAIL below, NOT_APPLICABLE when no scored run mirrored yet.
3. **Sessions view** — `wh_v_anda_sessions` over REAL kinds `session.start`/`session.end` (never closes live identity — open sessions = starts without end).
4. **Decisions-daily view** — `wh_v_anda_decisions_daily`: per-day counts + tx-rate proxy (documented caveat: tx nulls coalesced, rate is directional).
5. **Recall-sources view** — `sources_used` column added to `wh_anda_recall_runs` (fresh DDL + ALTER; source already selected it) + `wh_v_anda_recall_sources` (per-day exact stored value groups; comma-joined shape documented).
6. **Formation durable dead-letter sink** — was in-memory only: `anda/wiring.ts` now appends newly dead-lettered entries (JSONL `{id,surface,text,attempts,deadLetteredAt}`) to `$SUBSTRATE_ANDA_FORMATION_DEAD_PATH` else `/var/lib/substrate/anda-formation-dead.jsonl`, fail-soft into `persistFailures`. Sync mirrors identity/count only (**text never stored**) into `wh_anda_formation_dead` (excluded from prune).
7. **Relations mirror** — raw Hindsight documents-list read in sources (plane has no list method; consistency-run shape) for the relations bank → `wh_anda_relations(document_id, relation_kind, from_path, to_path, updated_at)` via pure `andaRelationFromDocument` (metadata/tags fallbacks); part of the `anda` sync source, fail-soft null.
8. **Swarm handoffs view** — `wh_v_swarm_handoffs` over exact `kind='handoff'` (verified emit kind).
9. **Parity v2** — `warehouse-parity-eval.ts`: per-surface `andaOperations` (from fabric anda row detail) + `warehouseKindProbe` (kind-filtered warehouse_search, recorded honestly incl. count 0). **Live: 41/41 probed, operations flowing (sample codex: success 11, empty 132).**
10. **`docsProvenanceMissing` surface** — listed under WH-6 (same feature, counted there).

## Verification (orchestrator, post-last-edit)
- `bunx tsc --noEmit` (env-scrubbed): clean. `bunx biome lint .`: no errors (2 pre-existing infos).
- Targeted suites: **1385 pass / 1 fail → fixed** (restore-drill test fixture scope; store-lock catch: `HINDSIGHT_URL` literal in sync test fixture → computed key) → re-verified: sync+store-lock 91/91, drill suite green in full run.
- `bun run check:phase-close`: **PASS** (4 lock files green; EVENT_KINDS unchanged at 12; SURFACES 43).
- Live: sync all (2066 seen / 93 written / 0 failed; new schema applied: 18 tables + 3 ALTERs + 17 views); cache snapshot 6 rows; **restore drill match=true** on fresh tarball (17 tables); parity 41/41 with new fields.
- Flag registry: +2 rows (`SUBSTRATE_DATABEND_BACKUP_DIR`, `SUBSTRATE_ANDA_FORMATION_DEAD_PATH`), config-reference regenerated (+2 rows, no drift).

## HITL locked (2026-12-13)
scope=all20 · gate=quota_manual (merge on CI green after review attempt; quota exhausted until Dec 14) · hindsight=repoint_loopback (post-merge `HINDSIGHT_URL` → http://127.0.0.1:8888 + restart, fail-soft skip until then) · retention=90d_live (prune timer installed post-merge).

## Honest remainders
- Post-merge only: deploy release, Hindsight repoint + restart + fabric proof, prune timer install + first pass, brief docs-provenance line (optional, not in 20).
- F2/F3 flags remain default-off (unchanged this milestone).
- `wh_v_anda_sessions` open-session semantics: a start without end stays "open" until its end event mirrors (identity lag, documented in view comment).
