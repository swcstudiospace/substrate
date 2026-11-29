# Phase 63: Corpus Atlas - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
One manifest of every owner-kept repo's docs (VPS clones, GitHub orgs, Greptile KB exports) in Postgres `corpus_documents`; bulk send of new/changed docs to LightRAG with provenance; tombstones for removed/renamed docs. Shipped in PR #177; re-verified 2026-11-19: 6/7 criteria verified in code + corpus suite (410 pass, 0 fail); criterion 3 restore + live store tests human_needed (need Postgres).
</domain>

<decisions>
- Record all three prior gaps (cross-collection rename, archive/operator gate, source-carrying plane name) as closed in code — re-verification evidence cites exact lines and passing tests.
- Keep remaining live checks (archive restore, 23 skipped Postgres tests, LightRAG long-name acceptance, live deploy/ingest) as operator-gated human verification, not gaps — they need services, not code.
- Resolve the metadata-only refresh question by owner decision (freeze plane name at first send + fix docs, or re-send on fact change) — cost-vs-currency tradeoff only an owner can make.
- Fix the three stale name-format references (`names.ts` header, `docs-plane.md:168`, `docs-rag-operations.md:170`) to match first-send naming — removes the only WARNINGs left.

### Claude's Discretion
- Prefer documenting first-send naming over re-sending on fact change unless the owner demands currency; no code change required for the doc fix.
- Leave per-process single-flight lock and manifest-rebuild-by-reingest as accepted limits; out of scope for refresh.
</decisions>

<code_context>
- Reusable: `packages/corpus` (protocol, classify, discover, scan, adapters, names); `packages/cli/src/corpus` (scan/plan/ingest/status, dry-run until `--execute`); `packages/mcp-server/src/corpus` (plan, ingest, store, service operator gate); `planes/lightrag-bulk.ts` (batches via `POST /documents/texts`, one poll per batch); migration step 35; `POST /corpus/plan|ingest`, `GET /corpus/status`; MCP `corpus_status`/`corpus_ingest`.
- Patterns: tombstones-first phasing under one lock; rename by sha with `renamedFromRepo`; scope as `{coverage: [{repo, source}], maxTier}` so narrow scans never tombstone.
- Integration: builds on v1.6 docs plane; feeds phases 64–66, 69, 70.
</code>

<specifics>
- Gap closure verified: cross-collection rename pairing (`plan.ts:71-115`, `protocol.ts:135`); archive spec + identity reset (`index-archive-spec.ts:213-241`, `index-store.ts:3167-3170`) + operator-only ingest (403 `operator-required`); corpus name `corpus:<repo>:<path>@<sha12>.<kind>.<tier>.<commit>` as `file_sources`.
- Human gates: `SUBSTRATE_TEST_PG_URL` archive-restore + store tests; one live LightRAG long-name send; owner refresh-policy decision; carried-forward live deploy/ingest/route-diff/adapter/migration-35 rehearsal.
</specifics>

<deferred>
- Live ingest of the real corpus, `SUBSTRATE_CORPUS=on` deploy, real Greptile-export layout confirmation.
- Graph-mode entity extraction (needs LLM route); per-repo LightRAG workspaces; legacy RAG-backend removal.
</deferred>
