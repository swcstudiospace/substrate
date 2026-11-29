# Phase 22: Skills sync, bridge and miners - Plan

Goal: Re-verify the repo-code sync/bridge/miner truths at HEAD and restate the four owner gates with status honestly `human_needed`.

Mode: refresh

Scope: files you may touch — default: only `.planning/milestones/v1.3-phases/22-skills-sync-bridge-and-miners/22-VERIFICATION.md` plus stale path/wording fixes in that dir; NO product code (no gap-closure: no FAILED artifact, stub, or broken link in repo code per 2026-11-12 verification).

Steps:

1. Drift check (read-only, touches no files): run `git log --oneline --since="2026-11-12" -- packages/projector/src/skills.ts packages/projector/src/skills-sync.ts packages/projector/omp/substrate-skills.ts packages/miner/src/substrate_miner/ infra/vps/substrate-skills-sync.service infra/vps/substrate-skills-sync.timer infra/vps/substrate-skills-bridge.service infra/vps/substrate-skills-bridge.timer` and record whether any watched path drifted since the 2026-11-12 verification.
2. Conditional targeted re-run (read-only, touches no files): if Step 1 shows drift, run `bun test packages/projector/src/skills.test.ts packages/projector/src/skills-sync.test.ts packages/projector/omp/substrate-skills.test.ts` (expect 82 pass, 0 fail) and `python3 -m pytest packages/miner/tests -q` (expect 52 passed); if no drift, cite the 2026-11-12 evidence (82 bun + 52 pytest pass) without re-running.
3. Grep gates (read-only, touches no files): run `grep -rn "propose\.key\|PROPOSE_KEY\|propose-key" packages/miner/src packages/miner/tests packages/projector/omp packages/projector/src` (expect no matches) and `grep -rn "SUBSTRATE_TOKEN_SUBSTRATE=" infra/ packages/` (expect no matches).
4. ROOTS wording check (read-only, touches no files): run `grep -n "openclaw-ws\|cursor" packages/projector/src/skills.ts | head -20` and count ROOTS entries; confirm the seven-ROOTS superset is still informational only (plan text says six) and record it as a wording note, not a gap.
5. Write the new `22-VERIFICATION.md` (only file this plan writes): refresh `verified:` timestamp, carry over the 5/8 code-verified score and the exact four human items (SC5 live PR+merge+tick; SC4 cron rebind + unchanged-hour skip; SC3 skill-autonomy/Omp host rebinds; production restarts + dirty-tree cleanup) with their test/expected/why-human from the prior file; keep status `human_needed`; do NOT re-prove the 22-04 twin smoke unless Step 1 showed drift; do NOT touch production units, cron, `/root/agent-skills`, or `propose.key`; if the owner waives the live tail, record the waiver explicitly rather than flipping status to passed.

Acceptance: `bun test packages/projector/src/skills.test.ts packages/projector/src/skills-sync.test.ts packages/projector/omp/substrate-skills.test.ts` green (or no-drift citation), `python3 -m pytest packages/miner/tests -q` 52 passed (or no-drift citation), both grep gates clean, and `verification.status` honest `human_needed` with all four human_needed items carried over (waiver recorded, never flipped to passed).

AI-SPEC verdict: N/A — no new AI integration; this phase re-verifies deterministic sync/bridge/miner repo code and restates operator-gated host steps. Do not create AI-SPEC.md.

Research note: re-verification must confirm at HEAD the sync gate (dirty→branch→diverged→ff), bridge quiet/final-reply rules (QUIET_S=120, FINAL_STATUSES), Omp interception, miner precheck (≤3 proposals, never-flip flags), token-by-name units, and propose-key absence.

Patterns note: no new code — closest analog is the 2026-11-12 re-run verification (targeted bun + pytest suites plus two grep gates); reuse that evidence shape.
