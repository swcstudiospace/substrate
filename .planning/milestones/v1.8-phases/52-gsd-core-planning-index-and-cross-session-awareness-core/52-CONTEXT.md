# Phase 52: GSD-Core planning index and cross-session awareness core - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Re-verification refresh only. Phase 52 shipped (PR #104 core + PR #134 wiring)
and the v1.8 record (`52-VERIFICATION.md`, 2026-11-18, branch head `357d6b15`)
verifies 6/6 success criteria with no gaps and no human items. HEAD has since
moved (`cafc58e6`); the report is stale by drift, not by findings. The v1.5
archived record's 3 live/operator items (scratch Dragonfly, ledger ingest,
TimescaleDB adapter) are explicitly out of the six criteria. No new behavior,
no new decisions, no scope change.
</domain>

<decisions>
- Re-run the five targeted named tests plus `check:phase-close`-equivalent gates at HEAD and re-stamp the verification; rationale: code already passed, only the HEAD binding is stale.
- Leave the SC2 retention advisory and TimescaleDB operator gate as advisories; rationale: both were accepted in CONTEXT and are outside the criteria.
- Plan/artifact provenance stays split (PLAN+SUMMARY under v1.5 dir, record under v1.8 dir); rationale: recorded in the v1.8 advisory, not worth moving.

### Claude's Discretion
- Whether to re-run the full planning test files or just the five named tests.
- Whether to fold the v1.5 live/operator items into a milestone-level residual list.
</decisions>

<code_context>
- `packages/mcp-server/src/planning/` — index, diff, events, presence, read, observer, checkout, config (reusable as-is).
- `packages/mcp-server/src/mcp.ts:2422,2438` — `planning_status`, `planning_sessions` registrations.
- `packages/audit/src/policy.ts:98-99` — phase 52 read-only fail-open entries.
- `docs/config-reference.md:128-133`, `.env.example:1114-1119` — five `SUBSTRATE_PLANNING_*` settings.
</code_context>

<specifics>
- Success criteria unchanged: hash-keyed index with incremental==full rebuild; server-time TTL presence, stale-at-read; hash-only `note`/`substrate` change events with six-field hints; two read-only tools + policy entries; file-only fallback; env-only config.
- Evidence to refresh: the five named-test results in the v1.8 record's spot-check table, at current HEAD.
</specifics>

<deferred>
- TimescaleDB `HistorySink` adapter + migration (operator-gated, D52-b).
- Live Dragonfly/GreptimeDB/TimescaleDB checks (operator residuals, not criteria).
- Steering onto other sessions' state (phase 53 scope, D52-f).
</deferred>
