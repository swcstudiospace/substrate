# Phase 98 PLAN — Trace ids and drift in every brief

Context: 98-CONTEXT.md. Worktree `/root/src/worktrees/as-v111-p98` (stacked on 97). Edit only; skip ALL gates/formatters/tests (orchestrator verifies). Do not commit. No merges. No live token handling; redact everything.

File ownership (exclusive — no two units touch the same file):
- U1 owns `brief.ts` + trace plumbing (`server.ts`/`mcp.ts` trace wiring) + their co-located tests.
- U2 owns ONLY new `packages/mcp-server/src/drift-snapshot.ts` + co-located test (provider contract below); NEVER edits `brief.ts` (Wave 2 does the one-line hookup).
- U3 owns ONLY the LightRAG query path files (find them; likely `packages/mcp-server/src/lightrag*` or docs/rag plane) + co-located tests; read-only elsewhere.

## Wave 1 (3 parallel units)

### U1 — trace id in every brief, with chain

- Mint a trace id per brief response (format: `tr_` + 26 chars `[0-9a-z]`, matching repo id style); expose in `X-Substrate-Trace` header + body field `trace_id`.
- Chain: client may send last-seen id (`If-None-Match`-style or explicit `last_trace_id` param — pick one, document); server records linkage and returns `past_trace_ids` (bounded, e.g. last 5) in the body. Stateless-fallback: no client id → chain starts fresh, still valid.
- Acceptance: header + body carry id; chain links across two sequential briefs in test; ETag/caching semantics unchanged (prove with existing fast-path tests untouched); no new storage backend (chain rides existing request/response + documented bound).

### U2 — immediate-drift snapshot provider (no brief edit)

- New `drift-snapshot.ts`: `readDriftSnapshot(deps): DriftSnapshot` (synchronous-cheap signals only: pending-journal depth vs cap, unsynced count, last-sync age, ledger-behind flag — all fail-open to `unknown`) + `formatDriftSnapshot(snap): string[]` returning brief-ready lines.
- Contract for Wave 2: exported function names + line format fixed; brief.ts hookup is ONE call inserting these lines (orchestrator does it).
- Acceptance: all signals fail-open (prove each with fault-injection test); lines are human-parseable and capped in count; zero edits to existing files.

### U3 — LightRAG inputs bounded + inspectable

- Find the LightRAG query path; enforce an input bound (token/char cap with truncation-that-says-so, or refusal with reason — pick per existing conventions, document) + expose what-was-sent (query fingerprint: hash + lengths + truncation flag in the response/debug surface, never raw secrets).
- Acceptance: over-bound input is capped-or-refused with a VISIBLE marker; fingerprint present on every query path response; tests prove bound + marker; no behavior change for in-bound queries.

## Wave 2 (orchestrator integration)

Insert U2's lines into brief.ts (one call), reconcile U1/U3, full union verification, commit, closeout.
