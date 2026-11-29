# Phase 18: Guard Rails and Shared Redactor - Plan

Goal: Refresh verification that one shared redactor guards every publication path with the counter exemption intact.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/18-guard-rails-and-shared-redactor/18-VERIFICATION.md` plus stale path/wording fixes in that dir; NO product code (no changes to `packages/mcp-server/src/redact*.ts`).

Steps:
1. Confirm `packages/mcp-server/src/redact.ts` still carries the D-04 `RULES` table and exported `REDACTION_RULES` — check: `rg -n "RULES|REDACTION_RULES" packages/mcp-server/src/redact.ts | head -20`.
2. Confirm the `COUNTER_KEY` exemption still gates `redactValue` — check: `rg -n "COUNTER_KEY|isCount" packages/mcp-server/src/redact.ts | head -20`.
3. Confirm the skill pass still lives in the same module — check: `rg -n "redactSkillContent|scanSkillFiles" packages/mcp-server/src/redact.ts`.
4. Confirm the single-module lock still scans `{packages,scripts,infra}/**` — check: `rg -n "packages|scripts|infra" packages/mcp-server/src/redact-lock.test.ts | head -20`.
5. Confirm consumers still import from `redact.ts` (Phases 19/21/25/28) — check: `rg -ln "from.*redact" packages/collectors/src/emit.ts packages/mcp-server/src/skills/propose.ts packages/mcp-server/src/docs-ingest.ts packages/mcp-server/src/anchor*.ts`.
6. At execute time, run targeted suites — command: `cd packages/mcp-server && bun test src/redact.test.ts src/redact-contract.test.ts src/redact-lock.test.ts src/redact-adversarial.test.ts`.
7. Refresh stale refs in `18-VERIFICATION.md` only (v1.3 paths, `357d6b15` pin, line numbers) and set honest `verification.status`.

Acceptance: `bun test` on the four redact suites passes (prior: 295 pass / 1 skip / 0 fail; skip is the `SUBSTRATE_REHEARSAL_NAME`-gated harness round-trip, non-blocking); `tsc` totality of `FIXTURES: Record<RedactionRuleName, …>` holds; `verification.status` stays `passed` with `human_needed: none` carried over (no operator gates).

AI-SPEC verdict: N/A — no new AI integration; pure verification refresh of the shipped v1.3 redactor, so no AI-SPEC.md is created.

Research note: Re-verification must confirm the RULES table rule count/names, the COUNTER_KEY exemption for `input_tokens`-style counts, same-module skill redaction with parity exclusions, and the lock test's five enforcement rules with planted-offender self-tests.

Patterns note: No new code; closest analog is the archived v1.3 phase record (`.planning/milestones/v1.3-phases/18-guard-rails-and-shared-redactor/`) and the 2026-11-18 refresh pattern.
