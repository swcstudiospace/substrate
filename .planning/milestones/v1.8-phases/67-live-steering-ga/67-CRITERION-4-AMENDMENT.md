# Phase 67 criterion-4 / STEER-04 amendment (owner decision 2026-11-19, recorded 2026-11-28)

## Amended wording

Session authority is the mandatory `live_session_bindings` table (migration v42,
`packages/mcp-server/src/index-store.ts:898`), not the opt-in `steering_sessions`
table (migration v37). Session state survives a restart; expiry is enforced in SQL
(`expires_at`; at most `EXPIRY_PASS_LIMIT = 100` expiries per pass,
`packages/mcp-server/src/planning/steering-sessions-store.ts:169`).
`steering_sessions` is retained as inert history: `SUBSTRATE_STEERING_SESSIONS_TABLE`
selects the migration only and "never grants live authority"
(`packages/mcp-server/src/flag-registry.ts:544`); the store header states the table
has no runtime adapter or authorization role. The 1,000-row cap clause is stated
and dropped — no live-session count cap exists.

## What this supersedes

ROADMAP Phase 67 criterion 4 literal wording ("With `SUBSTRATE_STEERING_SESSIONS_TABLE`
on, session state lives in `steering_sessions` ... TTL and cap are enforced") and the
same literal in STEER-04. Superseding commits: ac313051 / d535f8c6.

## Proof still owed (operator-gated)

`SUBSTRATE_TEST_PG_URL`-backed runs of
`packages/mcp-server/src/live-session-restart.pg.test.ts` (teardown/reconstruction,
SQL-time expiry, v37 stale-row non-revival) and
`packages/mcp-server/src/live-session-authority.pg.test.ts` (owner proof, canonical
state, terminal tombstones). Without `SUBSTRATE_TEST_PG_URL` both suites skip
(18 skip, 0 fail observed 2026-11-28 at HEAD `cafc58e6`) — recorded as
blocked-carry-over, never faked. Live legs (delivery to a real session,
restart-during-held-wait, steps-44/45 dump rehearsal) remain operator-gated human
markers in 67-VERIFICATION.md.
