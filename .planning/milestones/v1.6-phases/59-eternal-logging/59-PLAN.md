# Phase 59: Eternal logging, checkpoint and rollback on devnet - Plan

Goal: Re-verify the six repo-code eternal-logging truths at HEAD and restate the three owner gates with status honestly `human_needed`.

Mode: refresh

Scope: files you may touch — default: only `.planning/milestones/v1.6-phases/59-eternal-logging/59-VERIFICATION.md` plus stale path/wording fixes in that dir; NO product code (no gap-closure: no FAILED artifact, stub, or broken link in repo code per 2026-11-18 verification).

Steps:

1. Drift check (read-only, touches no files): run `git log --oneline --since="2026-11-18" -- packages/ledger/src/merkle-proof.ts packages/ledger/src/devnet-reset.ts packages/ledger/src/signer-set.ts packages/ledger/src/rpc.ts packages/mcp-server/src/checkpoint-verify.ts packages/mcp-server/src/anchor-verify-deps.ts packages/mcp-server/src/reanchor.ts packages/mcp-server/src/reanchor-run.ts packages/mcp-server/src/reanchor-plan.ts packages/mcp-server/src/config.ts` and record whether any watched path drifted since the 2026-11-18 verification at HEAD `357d6b15`.
2. Conditional targeted re-run (read-only, touches no files): if Step 1 shows drift, run `bun test packages/ledger/src/merkle-proof.test.ts packages/ledger/src/devnet-reset.test.ts packages/ledger/src/signer-set.test.ts packages/ledger/src/rpc.test.ts` (expect 99 pass, 0 fail) and `bun test packages/mcp-server/src/checkpoint-verify.test.ts packages/mcp-server/src/reanchor-run.test.ts packages/mcp-server/src/config-anchor-signer-set.test.ts` (expect 106 pass, 0 fail); if no drift, cite the 2026-11-18 evidence (99 ledger + 106 mcp-server pass) without re-running. Targeted runs only, no full suite, no network calls, no transactions.
3. Send-site check (read-only, touches no files): run `grep -rn "sendMemo\|sendTransaction\|connection.send" packages/ledger/src packages/mcp-server/src/checkpoint-verify.ts packages/mcp-server/src/anchor-verify-deps.ts packages/mcp-server/src/reanchor-plan.ts` and confirm the only send path is `executeReanchor` in `reanchor.ts` reachable only via `reanchor-run.ts --execute`.
4. Memo-v2 note check (read-only, touches no files): run `git log --oneline -1 83779a1d` to confirm phase 73 memo v2 exists, and record it as informational (graph-owned hours) rather than a criterion failure; memo v1 stays per D55-2.
5. Write the new `59-VERIFICATION.md` (only file this plan writes): refresh `verified:` timestamp, carry over the 6/6 code-verified score and the exact three human items (funded-key anchor cycle + checkpoint_verify round trip; live genesis-hash check vs `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`; re-anchor executor against a real cluster) with their test/expected/why-human from the prior file; keep status `human_needed`; do NOT run live devnet steps, funding, timer install, sends, or network writes; if no live anchor has ever been sent, keep `human_needed` even at 6/6 and record any owner waiver explicitly rather than flipping to passed.

Acceptance: targeted `bun test` ledger (99) + mcp-server (106) suites green (or no-drift citation), send-site check confirms send only under `--execute`, and `verification.status` honest `human_needed` with all three human_needed items carried over (waiver recorded, never flipped to passed).

AI-SPEC verdict: N/A — no new AI integration; this phase re-verifies deterministic Merkle/devnet-guard/checkpoint-verdict repo code and restates operator-gated live devnet steps. Do not create AI-SPEC.md.

Research note: re-verification must confirm at HEAD Merkle proofs for all sizes/indices with tamper-fail, the five-status checkpoint verdict, the devnet URL guard at load and construction, signer windows plus rotation event, reset classification plus dry-run re-anchor, and send only under `--execute`.

Patterns note: no new code — closest analog is the 2026-11-18 independent re-verification (targeted bun suites, offline fakes, no transaction sent); reuse that evidence shape.
