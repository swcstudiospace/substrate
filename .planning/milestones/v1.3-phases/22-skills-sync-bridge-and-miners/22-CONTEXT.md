# Phase 22: Skills sync, bridge and miners - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Phase goal: a skill mined anywhere on the host becomes a PR, never a direct publish, and once the owner merges it every agent sees it within one sync tick, all from code on `main`.
Prior verification (2026-11-12, re-run) status is `human_needed`: 5/8 must-haves verified in repo code, 2 code-verified with operator-gated host halves, 1 live proof gated. No FAILED artifact, stub, or broken link in repo code. Phase marked completed 2026-10-11; v1.8 audit (2026-11-22) acknowledged `human_needed`.
Out of scope: changes to the Phase 21 propose route/tool/CLI, new event kinds, new redaction rules, per-surface allowlists, production token values.
</domain>

<decisions>
- Re-verify repo-code truths only (sync gate, bridge quiet/final-reply, Omp interception, miner precheck, token-by-name units, no propose-key) against current HEAD; do not re-prove the 22-04 twin smoke unless code drifted.
- Route all four human items (SC5 live PR+merge+tick; SC4 cron rebind + unchanged-hour skip; SC3 skill-autonomy/Omp host rebinds; production restarts + dirty-tree cleanup) to explicit OWNER gates; the planner must stop, never execute them.
- Keep the seven-ROOTS superset as informational (plan text says six); planner reconciles wording only.
- Auto-accept: no new gates beyond the existing bun/pytest suites plus the two grep gates (propose-key absence, token-value absence).

### Claude's Discretion
- If HEAD drift touched `packages/projector/src/skills*.ts`, `packages/projector/omp/substrate-skills.ts`, `packages/miner/src/substrate_miner/`, or `infra/vps/substrate-skills-*`, re-run the two targeted suites and record results; otherwise cite the 2026-11-12 evidence (82 bun + 52 pytest pass).
- If the owner waives the live tail again (as in v1.3.x/v1.8 debt acceptances), record the waiver explicitly rather than flipping status to passed.
</decisions>

<code_context>
Reusable assets: `packages/projector/src/skills.ts` (projector, ROOTS, backup/restore), `skills-sync.ts` (`decide()` dirty→branch→diverged, `childEnv()` four-key allowlist, ff-only merge), `packages/projector/omp/substrate-skills.ts` (manage_skill/learn interception), `packages/miner/src/substrate_miner/{bridge.py (QUIET_S=120, FINAL_STATUSES), monitor.py, __main__.py}`, `SKILL.md` (≤3 proposals, never-flip flags), `infra/vps/substrate-skills-{sync,bridge}.{service,timer}` (5-min, ConditionPathExists, env-by-name).
Patterns: port leaf modules whole, rewrite only auth call sites (propose-key → surface-token bearer via `token.py`/Phase 20 resolver); refusals carry rule names, exit 0; token by name, never value.
Integration points: Phase 21 `POST /skills/propose` wire contract (1 MB cap, final-vs-keep reply classes); Phase 17 `skills.sync.refused` warning from surface `substrate`; Phase 19 Cursor transcripts; Phase 20 dormant:22 token rows.
</code_context>

<specifics>
Success = repo-code truths re-verified at HEAD plus four owner gates restated with exact test/expected/why-human from 22-VERIFICATION.md; status stays `human_needed` until the owner runs the live tail. Do not touch production units, cron, `/root/agent-skills`, or `propose.key`.
</specifics>

<deferred>
- Live Cursor-mined PR → owner merge → one sync tick into Claude Code + Grok Build (SKILL-07).
- Hermes cron rebind to main's monitor + SKILL.md; unchanged-hour skip proof.
- skill-autonomy reinstall + Omp symlink repair; production restarts; `.gitignore` PR + propose.key deletion.
- Per-surface allowlist/rate-limit and >1 MB exports (deferred since Phase 21).
</deferred>
