# Phase 73: Ledger tamper evidence - Plan

Goal: Refresh tamper-evidence verification at HEAD; confirm 2/2 criteria still green with no behavior change.

Mode: refresh

Scope: Default — only `.planning/milestones/v1.8-phases/73-ledger-tamper-evidence/73-VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.8-phases/73-ledger-tamper-evidence/` (covered_files paths, service.ts/anchor.ts line refs). NO product code unless a real regression forces escalation to gap-closure.

Steps:
1. Confirm zero behavioral diff in phase-73 paths since 13bdade5: `git diff 13bdade5..HEAD -- packages/ledger/src/memo.ts packages/ledger/src/heads.ts packages/ledger/src/merkle.ts packages/mcp-server/src/anchor.ts packages/mcp-server/src/reanchor-plan.ts`; confirm `packages/mcp-server/src/event.ts` shows only additive phase-76 `StoredEvent` and `packages/mcp-server/src/greptime.ts` hunks touch no leaves/heads symbols.
2. Re-anchor symbol refs (trust names over numbers): `buildGraphHeads`, `anchorMemo`, `storeAnchor` in `packages/mcp-server/src/anchor.ts`; `compareToAnchoredHead` in `packages/mcp-server/src/event.ts`; `trustHour`/`verifyGraph` in `packages/mcp-server/src/service.ts`; `headsRoot` in `packages/ledger/src/heads.ts`; `formatMemoV2` in `packages/ledger/src/memo.ts`.
3. Run ledger unit suites at HEAD: `cd packages/ledger && bun test src/memo.test.ts src/heads.test.ts` — expect all pass.
4. Run anchor/event tamper suites at HEAD: `cd packages/mcp-server && bun test src/anchor.test.ts src/reanchor-plan.test.ts` and the `service.test.ts` heads-trust describe (`:5526`; mutation tests ~:5612/:5624/:5640/:5653, trust tests ~:5690/:5698/:5708) — expect all pass, no skips.
5. Rewrite `73-VERIFICATION.md` at HEAD: fix stale `covered_files` (`.planning/phases/73-…` → `milestones/v1.8-phases/73-ledger-tamper-evidence/`), update line refs and `covered_digest`, keep status `passed` with D73-05/D73-06 operator deferrals noted; leave older `73-VERIFICATION.md` (human_needed + owner override) untouched as history.
6. If step 1 or 3–4 surfaces a real regression in shared files (`service.ts`, `greptime.ts`), stop the refresh and escalate to gap-closure instead of forcing a pass.

Acceptance: Ledger + anchor/event/service tamper suites green at HEAD; `73-VERIFICATION.md` rewritten with corrected `covered_files` paths, re-anchored refs, status `passed`, `verification.status` honest (D73-05/D73-06 live-network items deferred, not claimed); no product-code diffs.

AI-SPEC verdict: N/A — no new AI is integrated; this phase refreshes tamper-evidence verification of existing ledger/anchor code. Do not create AI-SPEC.md.

Research note: Re-verification must confirm (a) `compareToAnchoredHead` still reports first-differing/first-missing against the saved anchored head for edit/delete/truncate/rewrite mutations, and (b) `trustHour` trusts only the on-chain v2 `heads_root` (leaves-before-anchor ordering intact), with live devnet/operator items remaining deferred by design.

Patterns note: Closest analog — prior passed verification at 13bdade5: heads keyed by (graph, session), leaves written before the anchors row, `trusted` only against on-chain v2 `heads_root`; no new code.
