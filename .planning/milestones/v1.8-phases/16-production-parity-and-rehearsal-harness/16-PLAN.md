# Phase 16: Production parity and rehearsal harness - Plan

Goal: Re-verify shipped harness/parity/runbook evidence and carry the two live-operator facts as human_needed without touching product code.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/16-production-parity-and-rehearsal-harness/16-VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.8-phases/16-production-parity-and-rehearsal-harness/`; NO product code.

Steps:
1. Re-read static evidence (no execution): confirm `scripts/rehearsal.ts` (`up|down|status|smoke|pause|unpause`, scratch port 17410, prod-port refusal), `packages/mcp-server/src/rehearsal-env.ts` (`buildRehearsalEnv`, `assertLoopback`), `scripts/parity-check.ts` (read-only check), `docs/runbooks/production-parity.md` (check + rollback line 211), `infra/vps/substrate-mcp.service` (+ `20-watchdog.conf`) still match 16-VERIFICATION.md required-artifacts table; note any stale line numbers/paths for the VERIFICATION refresh.
2. Re-run targeted tests at execute time: `bun test packages/mcp-server/src/rehearsal-env.test.ts scripts/parity-check.test.ts scripts/rehearsal.test.ts` — expect 187 pass / 0 fail; record exact counts in 16-VERIFICATION.md behavioral spot-checks, do not re-execute live `up/smoke/down` or live `parity:check`.
3. Refresh 16-VERIFICATION.md human-gated section only: keep criteria 1, 2, and runbook-half of 4 closed on recorded evidence (rehearsal.ts smoke, proof tag `rh-p16-proof-mv00v314`, runbook rollback), and carry over the two operator items verbatim (read-only `bun run parity:check` exit-0 reading; stray `:7410` holder retirement window with date/actor/retired PID); set `status: human_needed`, `score: 2/4`, no gaps unless the targeted run fails.

Acceptance: `bun test packages/mcp-server/src/rehearsal-env.test.ts scripts/parity-check.test.ts scripts/rehearsal.test.ts` passes (187 pass / 0 fail); no live-stack or live-host commands run; `16-VERIFICATION.md` status stays honest `human_needed` with both operator items carried over.

AI-SPEC verdict: N/A — this phase re-verifies an existing rehearsal harness and read-only parity check with no new AI integration.

Research note: Re-verification must confirm the 2026-10-08 proof tag, 2026-10-10/2026-11-18 records, and v1.3-CLOSEOUT unverified-restart note still describe the live-host gap, and that no code drift invalidates criteria 1/2/4-runbook.

Patterns note: No new code; closest analog is the v1.3 phase implementation (`scripts/rehearsal.ts` + `rehearsal-env.ts` + `scripts/parity-check.ts` + runbook) reused verbatim via `bun run parity:check`.
