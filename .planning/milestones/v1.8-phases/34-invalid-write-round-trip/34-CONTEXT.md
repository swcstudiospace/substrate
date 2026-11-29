# Phase 34: Invalid-write round trip - Context

Gathered: 2026-11-28
Status: Ready for planning
Classification: owner-gated (human_needed; only a live-Postgres run closes it)

<domain>
Write-surface refusal round trip for uplift-7 row "Invalid writes are rejected, with nothing partially persisted". Surfaces: POST /memory, MCP memory_write, POST /skills/propose+approve (+MCP), POST /docs/ingest (+MCP). Criterion 1: documented refusal status per surface. Criterion 2: before-and-after stored-content equality on every refusal (digests, not row counts alone) in isolated namespace `ut-iwr-<RUN>`.
</domain>

<decisions>
- Re-run, don't rebuild: reuse `packages/mcp-server/src/invalid-write-roundtrip.test.ts` (~940 lines) at HEAD against throwaway Postgres 16. Rationale: harness already asserts statuses + content digests; code is present and wired.
- No new refusal semantics in this phase. Rationale: statuses (memory 403 shape / 400 non-object, skills+docs 400) are documented and pinned; changing them is a contract change.
- Keep digest comparison (`storedState` row+md5, `registryState` pr/state/decided, `storedDocs` uploads+state file) as proof; row counts extra only. Rationale: `decideSkill` can mutate without count change; docs do uploads + disk writes.
- Human runs the Postgres suite; docs-only subset already passed here (21 pass). Rationale: no Postgres on verifier hosts; memory/skills suites skip without `SUBSTRATE_TEST_PG_URL`.

### Claude's Discretion
- Re-anchor `server.ts` line refs at plan time (they drifted 1070s→1400s→2200s across verifications); trust symbol names (`proposalBodyProblem`, `approvalBodyProblem`, ingest gates) over line numbers.
</decisions>

<code_context>
Reusable: `invalid-write-roundtrip.test.ts` harness (`storedState` :355, `registryState` :365, `storedDocs` :785, `refuses()` :201, `ClientTransport` :117, `startHttp` :150). Routes: `server.ts` memory :1070-1085, docs ingest :1683-1715, skills propose/approve :2195-2245. Validation: `skills/request.ts`, `docs-ingest.ts` per-page gates (LightRAG fix 76f2707). Docs: `docs/memory-governance.md` status table :465-470.
Patterns: one valid control per suite so zero-delta proves the counter moves; `afterAll` deletes by `ut-iwr-<RUN>` marker; docs suite runs without PG, memory/skills gate on `describeLive`.
Integration: REST via real `createHttpServer` ephemeral port; MCP via `StreamableHTTPClientTransport` to POST /mcp.
</code_context>

<specifics>
Human gate: `SUBSTRATE_TEST_PG_URL=<throwaway pg16 URL> bun test src/invalid-write-roundtrip.test.ts` from `packages/mcp-server` at HEAD. Expect 72 pass, 0 fail, 0 skip; memory 403/400 with `storedState` unchanged; skills 400 with `storedState`+`registryState` unchanged. Prior evidence: 2026-10-21 pass at be7bcfe (71 pass) predates LightRAG case + harness changes, so not valid for HEAD.
</specifics>

<deferred>
Audit-attempt lines before refusal (documented design, not target-table writes); REST coercion of optional wrong-typed memory fields vs MCP zod refusal (contract change); memory shape 403 vs 400 (documented "denied by policy"); multi-page valid-then-fail mid-ingest (plane failure, out of scope).
</deferred>
