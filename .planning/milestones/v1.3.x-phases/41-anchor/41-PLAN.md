# Phase 41: ANCHOR - Plan

Goal: Re-verify the closed in-repo anchor bundle work and carry the operator-gated live devnet proof as human_needed.

Mode: refresh

Scope: Only `.planning/milestones/v1.3.x-phases/41-anchor/41-VERIFICATION.md` refresh plus stale path/wording fixes inside `.planning/milestones/v1.3.x-phases/41-anchor/`; NO product code.

Steps:
1. Re-read phase records: read `41-CONTEXT.md`, `CONTEXT.md`, `SUMMARY.md`, `VERIFICATION.md`, and `PLAN.md` in `.planning/milestones/v1.3.x-phases/41-anchor/`; confirm D41-5 fail-closed semantics and the two operator-gated human checks are still the only open items.
2. Confirm implementation presence without editing code: run `rg -n "devnetExplorerTxUrl|anchorEvidenceOf|teachableEvidenceOf|graphTeachables" packages/evidence/src packages/mcp-server/src packages/cli/src` and check the hits match VERIFICATION.md covered files.
3. Re-run evidence unit tests: run `bun test packages/evidence/src/explorer.test.ts packages/evidence/src/html.test.ts packages/evidence/src/report.test.ts` and record pass/fail counts.
4. Re-run anchor bundle tests: run `bun test packages/mcp-server/src/evidence-anchor.test.ts` then `bun test packages/cli/src/evidence.test.ts`; record pass/fail counts (fake RPC only, no live devnet, no live Postgres).
5. Re-run typecheck: run `bunx tsc --noEmit` and record clean or failing files.
6. Refresh verification record: rewrite `.planning/milestones/v1.3.x-phases/41-anchor/41-VERIFICATION.md` from the fresh evidence above, keeping `status: human_needed` with the two human checks (live devnet G1–G3 proof; fail-closed exit-1 pre-timer confirmation) carried over; do not claim live proof.

Acceptance: `bun test` on `packages/evidence/src/explorer.test.ts`, `packages/evidence/src/html.test.ts`, `packages/evidence/src/report.test.ts`, `packages/mcp-server/src/evidence-anchor.test.ts`, `packages/cli/src/evidence.test.ts` all pass; `bunx tsc --noEmit` clean; `41-VERIFICATION.md` `status` is honestly `human_needed` with the operator-gated live devnet + timer checks carried over as human_needed.

AI-SPEC verdict: N/A — no new AI integration in this phase; no AI-SPEC.md to create.

Research note: Re-verification must confirm anchors/teachables wiring (`verifyGraph(anchors:true)`, `graphTeachables`, explorer URL builder, CLI exit-1 on `unverified`, HTML rows) still passes on HEAD and that the only remaining proof is the operator-owned live devnet send + hourly timer.

Patterns note: Closest analog is the fake-RPC anchor test pattern (`evidence-anchor.test.ts` with injected RPC and virtual clock); no new code.
