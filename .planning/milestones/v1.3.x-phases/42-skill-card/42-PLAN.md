# Phase 42: SKILL-CARD - Plan

Goal: Skills list with approve/decline audit stays cited and agent-skills re-ingest stays searchable via docs_search.

Mode: refresh

Scope: Only `.planning/milestones/v1.3.x-phases/42-skill-card/42-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.3.x-phases/42-skill-card/`; NO product code.

Steps:

1. Re-verify Truth 1 (F-D3 existing-code citation, no behavior change): confirm `packages/mcp-server/src/mcp.ts` `skills_list`/`skills_approve` and `packages/mcp-server/src/server.ts` approve/list audit lines still match VERIFICATION.md citations; then run `cd packages/mcp-server && bun test src/config.test.ts src/docs-ingest.test.ts src/skills-approve.test.ts src/skills/registry.test.ts ../audit/src/policy.test.ts` (expect 283 pass, 0 fail).
2. Re-verify Truth 2 (F-D4 in-repo fake-plane proof): run `cd packages/mcp-server && bun test src/docs-search.test.ts -t "docs_search answers from the new agent-skills version"` (expect 1 pass) and `cd packages/mcp-server && bun test src/server.test.ts -t "agent-skills"` (expect 4 pass: ingest+record, commit-mismatch, unset noop, checkout-unreadable).
3. Re-run hardening/config companions and typecheck: run `cd packages/mcp-server && bun test src/docs-plane-hardening.test.ts src/docs-ingest.test.ts src/config.test.ts` and `cd packages/mcp-server && bunx tsc --noEmit`; record results without editing product code.
4. Refresh verification record only: rewrite `.planning/milestones/v1.3.x-phases/42-skill-card/42-VERIFICATION.md` with new timestamp, preserved 2/2 in-repo truths, `status: human_needed` carry-over for the operator-gated live fast-forward proof, and `grep -rn "TBD\|FIXME\|XXX" <covered_files>` clean check.
5. Check record staleness (wording/paths only): confirm `.planning/milestones/v1.3.x-phases/42-skill-card/SUMMARY.md`, `PLAN.md`, and `42-CONTEXT.md` line citations still resolve; fix only stale paths/wording inside the phase dir, no product or cross-phase edits.

Acceptance: Named bun suites pass (283-pass batch + docs-search named 1 pass + server agent-skills 4 pass + hardening/config companions), `bunx tsc --noEmit` clean, `TBD/FIXME/XXX` grep clean, and `verification.status` stays `human_needed` (2/2 in-repo verified; live fast-forward proof carried over as operator-gated, not run).

AI-SPEC verdict: N/A — no new AI integration in this phase (existing skills/docs-search plumbing only; do not create AI-SPEC.md).

Research note: Re-verification must confirm F-D3 citation lines still exist, F-D4 fake-plane refresh still records version and serves docs_search, commit-mismatch/checkout-unreadable fail-closed paths unchanged, and live fast-forward proof remains operator-gated.

Patterns note: No new code — refresh only; closest analog is prior VERIFICATION.md spot-checks (server/docs-search/docs-ingest/config/skills-approve suites).
