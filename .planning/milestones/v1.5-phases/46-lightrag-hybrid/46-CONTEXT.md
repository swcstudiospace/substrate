# Phase 46: LightRAG hybrid RAG - Context
Gathered: 2026-11-28
Status: Ready for planning

<domain>
Docs answers come from LightRAG (hybrid default) with opt-in Hindsight context. Phase carries the RAGFlow→LightRAG migration: archive, deploy, migration job, parity gate, cutover, then RAGFlow removal. Every live step needs per-run operator approval.
</domain>

<decisions>
- D46-6: Keep T5–T8 as HARD_STOP with no live run without per-run approval (criterion 6 standing rule; only T5-archive approval on record).
- D46-7: Treat criteria 2 (archive + verified checksum), 4 (comparator + PARITY_GATE), 5 (cutover removal + dependent phases) as the concrete gaps (VERIFICATION 2026-11-18: all NOT MET).
- D46-8: Keep PARITY_GATE at 100% fail-closed with amended Q8 wording (rate set before run per criterion 4; original Q8 unanswerable).
- D46-9: Naive-mode deploy stands; graph/hybrid live proof needs a real LLM route (Run 11 passed naive only; bypass LLM in place).

### Claude's Discretion
- If allowed, scaffold the comparator against the recorded export schema in-repo; otherwise keep T4 blocked on the T5 export. Confirm the dependent-phase list (25, 40, 42, 51 + any VERIFICATION naming a live RAGFlow call) before cutover planning.
</decisions>

<code_context>
- Reusable: `packages/mcp-server/src/planes/lightrag.ts:57` hybrid default; `service.ts:6774` context opt-in; `docs-search.ts:231` non-storable context, `:860` Hindsight fallback (verified 2026-11-28 at HEAD `cafc58e6`; older records cite :59/:6294/:242/:1005).
- Patterns: per-call `context: true` block; failed LightRAG falls back to Hindsight recall, never retries RAGFlow.
- Integration: `lightrag-smoke-run` test + `infra/railway/lightrag-llm-bypass.ts`; docs `docs-plane.md`, `docs-search-ingest.md`; `planes/ragflow.ts` removed (`ab1fc338`) — cutover/removal approvals and storage deletion stay gated.
</code_context>

<specifics>
- T3 sample: 10 fixed queries (Q1 docs-plane, Q2 ingest, Q3 memory-governance, Q4 greptime-ledger, Q5 event-vocabulary, Q6 redaction, Q7 dispatcher, Q8 skills-propose amended, Q9 railway-tailscale, Q10 mcp-audit).
- PARITY_GATE order: (1) zero dataset/source-URL/version mismatches, then (2) 100% same-source citation match; any miss fails closed, no ingestion.
- Cutover is logged, reversible, with a delta pass; RAGFlow code/service removal and storage deletion each need their own approval.
</specifics>

<deferred>
- Operator-gated: T5 archive, T6 deploy re-probe, T7 migration + gate, T8 cutover/removal, storage deletion, LLM route for graph/hybrid, dependent-phase confirmations. No live step runs in planning.
</deferred>
