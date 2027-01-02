# Phase 168 PLAN — Databend + Anda programme Phase 2: warehouse sources & assurance (D3 re-scoped, D4)

- **Programme:** Substrate Databend + Anda Brain specialisations — 20 cohesive features (tracked goal_3235eb21c715; programme record `~/workspace/programmes/substrate-databend-anda-20/`, spec `wave2-feature-spec.md` Phase 2 = "Warehouse sources & assurance": D3, D4)
- **Ruling:** Ove, main chat 2026-12-31 10:35 AEDT (Card 9 of the board card run): Phase 2 approved — D4 as specced; D3 RE-SCOPED from LightRAG to the document index. The same ruling resumed the programme from the 2026-12-19 estate pause.
- **Predecessor:** programme Phase 1 (D1, D2, D5) — PR #349 merged 5/5, deployed release 069ccc2b 2026-12-17 (VPS era). Production has since moved to Texas; current release c305f9b68 == origin/main at build start (FR-22 live; PRs #704/#705/#707/#709/#711/#713 merged since the pause).
- **Owner-held, NOT in this phase:** D2's PG client-cap relief; MF14 enablement (SUBSTRATE_ANDA_DOCS). Named only.

## D4 — On-chain anchor verification (as specced)

Reconcile `wh_anchors` tx_sigs against Solana devnet RPC and warehouse the verdicts. Read-only: `getSignatureStatuses` is a read; nothing is ever submitted (standing default: Solana devnet design-only, no live submits).

- New source label `anchors` in `scripts/databend-sync.ts`; readers in `packages/mcp-server/src/planes/databend-sources.ts` (the one module allowed to name the stores): `readAnchorChainStatusesSource` (batched JSON-RPC, 64 signatures per call — measured 2026-12-31: a 256-signature history search took 19.3s against the public devnet endpoint, a 64 batch 37ms — `searchTransactionHistory: true`, null when `SOLANA_RPC_URL` is unset), pure shapers `anchorChainStatusOf` / `anchorVerdictOf`.
- Verdict vocabulary: `failed` when the RPC reports a transaction error (an errored anchor never landed, however final); else the confirmation status (`processed`/`confirmed`/`finalized`, defaulting to `processed` when omitted); `not_found` when the RPC has never seen the signature. Confirmation status is validated against the chain's vocabulary before it is stored or read as a verdict; an out-of-vocabulary answer lands in the bounded marker verdict `unknown` (review round-2 F-2/F-4). The lag view counts DISTINCT document ids — the register holds one row per document version (round-2 F-3). Failure isolation (round-4 F-8): signatures are shape-checked before sending, a failed batch degrades to per-signature reads, unfetched signatures get no row (never an invented `not_found`), and only a zero-fetch run fails the leg. The persisted `err` text is a summary BUILT from validated tokens/numbers (`anchorErrSummaryOf`) — raw endpoint text is never persisted or thrown into the DLQ (review round-1 F-1, fixed in this PR).
- New table `wh_anchor_verifications` (tx_ref, merkle_root, hour_start, verdict, confirmation_status, slot, err, verified_at, content_hash, ingested_at). The content hash excludes the check time, so an unchanged verdict dedupes and a changed verdict appends — verdict history with a current-state view.
- New view `wh_v_anchor_verification`: latest verdict per tx_ref (arg_max by verified_at).
- Anchors with an empty tx_ref are counted in the run details (`anchor_verification_no_tx_ref`), never sent to the RPC.

## D3 — RE-SCOPED: document index warehouse source (was: LightRAG corpus)

The specced source (LightRAG corpus) no longer exists as a serving store: ADR 0029 replaced it with a document index in the substrate's Postgres (`doc_index_documents` 15,389 rows / `doc_index_chunks` 235,048 rows, verified live 2026-12-31). The index supplies documents, chunks and dataset statistics. It supplies **no entities and no relations** — ADR 0029 states entity and relation counts are zero on this backend by design (no knowledge graph). Per shrink-never-pad, no entity/relation tables are created and no source is invented; the gap is recorded here and in the SUMMARY.

- New source label `docindex` (only with `SUBSTRATE_PG_URL`): documents paged in full via `readAllPages` over `readDocIndexDocumentsSource` (identity and shape only — chunk text and embedding columns are deliberately not read), one aggregate read `readDocIndexDatasetStatsSource` for per-dataset statistics (aggregated in Postgres; the chunk table is never row-copied for a rollup).
- New table `wh_docindex_documents` (dataset, source_url, document_id, title, commit_sha, sha256, version, model, chunk_count, updated_at, content_hash, ingested_at) — one row per document version; a replaced page re-inserts under its new sha256/version.
- New table `wh_docindex_dataset_stats` (dataset, document_count, chunk_count, chunk_rows, total_content_chars, avg_chunk_chars, newest_doc_updated_at, sampled_at, …) — one snapshot row per dataset per run; `chunk_count` is the documents table's own sum, `chunk_rows` counts the chunk table itself, so drift between the two is visible, not hidden. Added to `PRUNE_TABLES` (snapshot accumulation, like wh_hindsight_bank_stats).
- **Chunks are not row-mirrored.** The warehouse dedupe contract loads at most DEDUPE_LIMIT (200,000) content hashes per table (`loadExisting`); the index holds 235,048 chunks, so a chunk mirror would silently re-insert past the cap on every run. Chunk-level analytics ride the documents table (per-document chunk_count) and the dataset statistics (counts, total/average chunk content characters). Recorded as a deliberate bound, not an oversight.
- New views: `wh_v_docindex_datasets` (latest statistics snapshot per dataset) and `wh_v_docindex_lag` (per-dataset document count, newest update, lag hours — the index counterpart of wh_v_corpus_lag).

## Registries and docs touched (warehouse contract parity)

`scripts/databend-sync.ts` (DDL, WH_VIEWS, transforms, dispatch, header), `scripts/databend-ddl.recorded.json` (regenerated from `schemaStatements()`), `packages/mcp-server/src/planes/databend.ts` (WH_TABLES, WH_VIEWS), `packages/cli/src/warehouse.ts` (WAREHOUSE_VIEWS), `docs/runbooks/databend-warehouse.md`, tests in `scripts/databend-sync.test.ts`, `packages/mcp-server/src/planes/databend-sources.test.ts`, `packages/mcp-server/src/planes/databend.test.ts` (view count).

## Gates

PR to main; merge on all-green CI + review leg run + findings dispositioned (5/5 a signal, not a gate). Deploy via `infra/vps/deploy-release.sh` with `SUBSTRATE_RELEASE_ROOT=/data/opt/agent-substrate` per the current Texas discipline; post-deploy proof = a real sync run writing both sources (journal summary + Databend counts + sampled verdicts), healthz green. Canonical Texas folder reconciled after merge only if its tracked tree is clean; otherwise reconcile recorded as owed.

## Observed adjacent faults (not this phase's scope)

- `substrate-anchor.service` is in failed state on Texas (hourly anchor job) — the producer side of the anchors D4 verifies; verification covers the anchors that exist.
- `substrate-databend-backup.service` failed (nightly backup) — D7 territory (Phase 3).
