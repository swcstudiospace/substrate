# Phase 34: Invalid-write round trip - Plan

Goal: Re-verify invalid-write refusal round trip at HEAD; carry honest human_needed status if the live-Postgres run remains operator-gated.

Mode: owner-validation

Scope: Only `.planning/milestones/v1.8-phases/34-invalid-write-round-trip/34-VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.8-phases/34-invalid-write-round-trip/` (line refs, commit SHAs). NO product code unless Mode changes to gap-closure with explicit authorization.

Steps:
1. Re-anchor route line refs in `packages/mcp-server/src/server.ts` by symbol (`proposalBodyProblem`, `approvalBodyProblem`, docs-ingest gates, memory 400/403 branches); record current line numbers, do not trust 1070s/1400s/2200s refs from prior verifications.
2. Skim `packages/mcp-server/src/invalid-write-roundtrip.test.ts` head (~940 lines): confirm `storedState` (~:355), `registryState` (~:365), `storedDocs` (~:785), `refuses()` (~:201), `ClientTransport` (~:117), `startHttp` (~:150) still present and unchanged in semantics.
3. Run docs-only subset without Postgres: `cd packages/mcp-server && bun test src/invalid-write-roundtrip.test.ts -t "docs ingest"` — expect 21 pass, 0 fail (51 skip).
4. Confirm memory/skills Postgres gating: run `cd packages/mcp-server && bun test src/invalid-write-roundtrip.test.ts` without `SUBSTRATE_TEST_PG_URL` — expect memory/skills suites skip via `describeLive`; record skip as operator gate, not a pass.
5. If a throwaway Postgres 16 URL is available, run `SUBSTRATE_TEST_PG_URL=<throwaway pg16 URL> bun test src/invalid-write-roundtrip.test.ts` from `packages/mcp-server` — expect 72 pass, 0 fail, 0 skip with `storedState`/`registryState` digests unchanged on every refusal; otherwise record as human_needed carry-over.
6. Rewrite `34-VERIFICATION.md` frontmatter + report at HEAD: honest `status` (passed only if step 5 observed green at HEAD; else `human_needed`), updated `covered_digest`, `behavior_unverified_items`, and `human_verification` block.

Acceptance: Docs subset green (21 pass, 0 fail); `34-VERIFICATION.md` rewritten at HEAD with `verification.status` honest (`passed` only on observed 72/0/0 live-PG run at HEAD, else `human_needed` carry-over); no AI-SPEC created; no product-code diffs.

AI-SPEC verdict: N/A — this phase integrates no new AI; it re-verifies refusal statuses and digest-equality checks on existing write surfaces.

Research note: Re-verification must confirm (a) documented refusal status per surface (memory 403 shape / 400 non-object, skills+docs 400) still matches route code and `docs/memory-governance.md` table, and (b) before/after digest equality (`storedState` row+md5, `registryState` pr/state/decided, `storedDocs` uploads+state) holds in isolated `ut-iwr-<RUN>` namespace.

Patterns note: Closest analog — prior verification pattern of one valid control per suite so zero-delta proves the counter moves, `afterAll` cleanup by `ut-iwr-<RUN>` marker, REST via real `createHttpServer` ephemeral port + MCP via `StreamableHTTPClientTransport`; no new code.
