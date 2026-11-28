# Markdown Verification — 15 Repos LightRAG Ingestion

- Date: 2026-11-23
- Evidence file: `.planning/15-repos-lightrag-ingest-evidence.md` (mtime 2026-11-20, sha256 `e128d4bdd991f9e434014f5a3c04184dcea13c82760e7e0dbf3160a789381d92`)
- Ingestion record `.lightrag_ingest_state.json`: NOT PRESENT in checkout (referenced by evidence file, absent on disk); per-row state taken from evidence file.
- Corpus manifest (read-only, `bun packages/cli/src/index.ts corpus status`): **21 rows, 21 active, 0 tombstoned, manifest v21**; last ingest `2026-11-16T21:56:15.229Z`; manifest write **559785 s ago**; by tier `2: 21`; by kind `planning-summary 20, readme 1`; repositories: `swcstudiospace/programming-desk  21 active  0 tombstoned` — **programming-desk only**.
- Fabric (`mcp__substrate_fabric_status`, checked `2026-11-23T09:26:10.281Z`): LightRAG `ok`, TEI `ok`, 7 ok / 1 degraded / 1 unconfigured; **corpus `degraded`, source `corpus.slo: breached freshness`, freshnessS reading ~559795 s vs threshold 86400 s**; ragflow `unconfigured` (retired).
- Graph store: **PGTableGraphStorage active** per evidence file; RAGFlow retired, no backend in live path.

## Overall verdict: PARTIALLY

LightRAG ingestion is evidenced in **dry-run state (2026-11-20)**: all 15 projects reached `completed` (0 failed after empty-project fix) via `scripts/lightrag_ingestion_orchestrator.py`, samples include entities/relations per non-empty project. **But the corpus manifest in Postgres/LightRAG is displaced**: it holds 21 rows for programming-desk only (stale ~559k s, freshness SLO breached). The dry-run evidence therefore does **not** equal current corpus content for 14 of 15 repos.

## 15-row verification

Ingestion record (all rows): state `completed`, record hash `e128d4bdd991f9e434014f5a3c04184dcea13c82760e7e0dbf3160a789381d92` (evidence file sha256; `.lightrag_ingest_state.json` absent).
Path check: `ls /root/src/repos/<name>` — all 15 exist.

| # | Repo | Source path exists | Docs / samples | Ingested (state) | Graphed | Classification | Corpus manifest |
|---|------|--------------------|----------------|------------------|---------|----------------|-----------------|
| 1 | agent-realm | yes (26 entries) | docs=23, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 2 | agent-substrate | yes (20 entries) | docs=30, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 3 | agent-swarm | yes (42 entries) | docs=30, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 4 | auctioning | yes (28 entries) | docs=6, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 5 | autonogrammer | yes (41 entries) | docs=30, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 6 | claude-ultrathink | yes (40 entries) | docs=30, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 7 | ClippyOS | yes (28 entries) | docs=5, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 8 | desklanes | yes (13 entries) | docs=0, samples=False | completed | no | ingested-empty | not currently in corpus manifest |
| 9 | hypergrok | yes (21 entries) | docs=4, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 10 | motion-playbook | yes (6 entries) | docs=10, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 11 | programming-desk | yes (23 entries) | docs=10, samples=True | completed | yes | ingested-current | **present: 21 active rows (only manifest repo)** |
| 12 | purpleteam | yes (36 entries) | docs=30, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 13 | spectrumwebco-marketing | yes (39 entries) | docs=30, samples=True | completed | yes | ingested-current | not currently in corpus manifest |
| 14 | token-optimisation | yes (4 entries) | docs=0, samples=False | completed | no | ingested-empty | not currently in corpus manifest |
| 15 | trading-desk | yes (11 entries) | docs=0, samples=False | completed | no | ingested-empty | not currently in corpus manifest |

## Notes

- **ingested-current** = docs>0 and samples=True in evidence (12 repos: all except desklanes, token-optimisation, trading-desk).
- **ingested-empty** = docs 0, samples=False per q3 empty-project handling (desklanes, token-optimisation, trading-desk); completed with 0 documents, not graphed.
- **Not currently in corpus manifest** = absent from `corpus status` repository list (14 repos; only programming-desk present). A live ingest would be needed to move dry-run evidence into the live corpus; no bulk ingest was performed for this verification.
- Non-goals honoured: no external writes, read-only checks only.
