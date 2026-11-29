# Phase 52: GSD-Core planning index and cross-session awareness core - Plan

Goal: Re-stamp the 6/6 passed verification at current HEAD with no code changes, refreshing only the stale HEAD binding.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/52-gsd-core-planning-index-and-cross-session-awareness-core/52-VERIFICATION.md` plus stale path/wording fixes in that dir; NO product code unless Mode gap-closure names it (it does not).

Steps:
1. Re-run incremental==full rebuild test at execute time: `bun test src/planning/index.test.ts -t "after an add, an edit and a delete"` from `packages/mcp-server` — expect 1 pass, 0 fail.
2. Re-run stale-at-read presence test at execute time: `bun test src/planning/read.test.ts -t "past its freshness window is stale"` from `packages/mcp-server` — expect 1 pass, 0 fail.
3. Re-run hash-only event tests at execute time: `bun test src/planning/events.test.ts -t "no file text reaches the event"` and `bun test src/planning/events.test.ts -t "the bus receives only the six hint fields"` from `packages/mcp-server` — expect 1 pass, 0 fail each.
4. Re-run file-only fallback test at execute time: `bun test src/planning/read.test.ts -t "no cache endpoint, sessions answer unavailable"` from `packages/mcp-server` — expect 1 pass, 0 fail; confirm `read.ts:209` still answers `presence-backend-unset` with `presence: null`.
5. Re-check wiring statically at execute time: `packages/mcp-server/src/mcp.ts:2422,2438` (`planning_status`, `planning_sessions` with `readOnlyHint`), `packages/audit/src/policy.ts:98-99` (read-only fail-open entries), `docs/config-reference.md:128-133` + `.env.example:1114-1119` (five `SUBSTRATE_PLANNING_*` settings), and no hardcoded hosts/ports/paths in non-test planning files — record results in verification status, leaving the SC2 retention advisory and TimescaleDB operator gate as advisories.

Acceptance: All five named tests pass (5 pass, 0 fail total), wiring/config checks confirm unchanged, and `verification.status` stays honestly `passed` with advisories carried over and no human items added.

AI-SPEC verdict: N/A — none of these phases integrates a new AI; no AI-SPEC.md to create.

Research note: Re-verification must confirm the six success criteria still hold at HEAD `cafc58e6` (hash-keyed index, server-time TTL presence stale-at-read, hash-only note/substrate events with six-field hints, two read-only tools + policy entries, file-only fallback, env-only config); the 2026-11-18 record at `357d6b15` is stale by drift only.

Patterns note: No new code — closest analog is the existing `packages/mcp-server/src/planning/` read-only file-first modules (`index`, `presence`, `events`, `read`, `observer`) with optional Dragonfly backend and `null`-presence fallback.
