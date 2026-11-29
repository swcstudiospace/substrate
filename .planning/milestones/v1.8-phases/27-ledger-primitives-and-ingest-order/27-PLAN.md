# Phase 27: Ledger primitives and ingest order - Plan

Goal: Re-verify shipped ledger primitives and ingest-order truths at current HEAD with no code changes unless a unit re-run fails.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/27-ledger-primitives-and-ingest-order/27-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.8-phases/27-ledger-primitives-and-ingest-order/`; NO product code (refresh is verification-only).

Steps:
1. Static drift check — run `git diff ffacc938 HEAD -- packages/mcp-server/src/greptime.ts packages/ledger/src packages/mcp-server/src/service.ts` and confirm ingest/digest paths (`recordIngest`, append-mode `event_ingest` DDL, `hourLeaves`, `hourDigest`/`hourDigestOrFault`) are unchanged except known corpus-only diffs; record full diff output in VERIFICATION evidence.
2. Re-run ledger unit scope — run `bun test packages/ledger` (recorded scope: 155 pass, incl. 87 core) at current HEAD; record pass/fail counts verbatim.
3. Re-run ingest/hourDigest filtered scopes — run recorded filters verbatim `bun test -t ingest` and `bun test -t hourDigest` (recorded: 32 pass hourLeaves/ingest, 12 pass hourDigest); do not invent a new harness.
4. Re-run store-lock guard scope — run `bun test packages/mcp-server/src/store-lock.test.ts` plus exact static replica of the guard's token scan over `git ls-files`; expect only self-match (guard test file, explicitly excluded) and sanity-check against pre-fix image only if the replica is dirty; record result.
5. Rewrite `27-VERIFICATION.md` — update front-matter (`verified`, `status`, `score`, `covered_digest`) and truths table SC1a/SC1b/SC2a/SC2b with fresh evidence from steps 1–4; set `status: passed` only if all green, else `human_needed` carry-over for the operator window (scratch/production/devnet) with gaps listed; do NOT re-run scratch smoke (`rehearsal up`, `smoke:greptime`) from this checkout.

Acceptance: `bun test packages/ledger`, `bun test -t ingest`, `bun test -t hourDigest`, and `bun test packages/mcp-server/src/store-lock.test.ts` all green at current HEAD plus guard-pattern replica clean plus step-1 diff empty on ingest/digest paths → `verification.status: passed`; any operator-window fact (scratch smoke, production table shapes, devnet memo send) deferred → `human_needed` carry-over, never a code plan.

AI-SPEC verdict: N/A — no new AI integration; this phase re-verifies shipped deterministic ledger primitives.

Research note: Re-verification must confirm unit scopes green at current HEAD, guard replica clean, and ingest/digest paths unchanged since `ffacc938`; operator-window facts (scratch/prod/devnet) remain carry-over only.

Patterns note: No new code; closest analog is the 2026-11-19 static-only re-verification (4/4, `ffacc938`) carried forward from the v1.3 record.
