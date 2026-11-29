# Phase 67: Live Steering GA - Plan

Goal: Close criterion-4 gap by recording the owner-accepted live_session_bindings supersession and proving restart survival on Postgres.

Mode: gap-closure

Scope: May touch `.planning/milestones/v1.8-phases/67-live-steering-ga/67-VERIFICATION.md` plus the owner-record amendment (criterion-4 / STEER-04 wording naming `live_session_bindings` v42, SQL `expires_at` expiry with `EXPIRY_PASS_LIMIT=100/pass`, and stated cap-bound removal) recorded in `.planning` (ROADMAP/STATE/MILESTONES entry + dir-local note); stale wording fixes inside the phase dir only. NO product code changes (`packages/` untouched — restart proof runs existing suites only).

Steps:

1. Record owner supersession amendment in `.planning` (docs-only edit): amend criterion 4 + STEER-04 to state session authority is mandatory `live_session_bindings` (migration v42, SQL `expires_at` expiry, `EXPIRY_PASS_LIMIT=100/pass`), `steering_sessions` v37 retained as inert history, and the 1,000-row cap clause stated/dropped; verify wording present via `grep -rn "live_session_bindings" .planning/ROADMAP.md .planning/STATE.md .planning/MILESTONES.md`.
2. Prove restart survival suite on Postgres: `SUBSTRATE_TEST_PG_URL=<operator-provided> bun test packages/mcp-server/src/live-session-restart.pg.test.ts` — expect 0 fail (was 18 skip without PG URL); covers teardown/reconstruction, SQL-time expiry, v37 stale-row non-revival.
3. Prove authority suite on Postgres: `SUBSTRATE_TEST_PG_URL=<operator-provided> bun test packages/mcp-server/src/live-session-authority.pg.test.ts` — expect 0 fail; confirms owner proof, canonical state, terminal tombstones survive.
4. Re-run in-repo regression gates (no PG needed): `bun test packages/mcp-server/src/server.steering.test.ts packages/mcp-server/src/session-context.test.ts packages/mcp-server/src/brief-sessions.test.ts packages/cli/src/session/hook.test.ts packages/cli/src/steer/index.test.ts packages/mcp-server/src/planning/steering-waiters.test.ts` then `bunx tsc --noEmit` then `bun run check:phase-close` — expect 31/28+12/44/85+41/235/21 pass, tsc clean, locks green.
5. Refresh `67-VERIFICATION.md` only (honest status edit): mark criterion 4 satisfied under amended wording with PG evidence from Steps 2–3, keep delivery-to-real-session / held-wait restart / steps-44/45 dump rehearsal as operator-gated human markers, set `verification.status` to `passed` only if all gates pass else `human_needed` with carry-over.

Acceptance: Steps 2–3 PG suites pass with SUBSTRATE_TEST_PG_URL set (0 fail); Step 4 named suites + tsc + check:phase-close pass; 67-VERIFICATION.md records amended criterion-4 wording, PG digests, and operator-gated markers with honest status.

AI-SPEC verdict: N/A — no new AI integration; phase wires existing steering/session-context surfaces behind flags.

Research note: Re-verification must confirm v37 inert (flag-registry.ts:544, steering-sessions-store.ts header), v42 authority (index-store.ts:898), step-45 restart hints (b9ecd215), and that no `steering_sessions` runtime path was reintroduced.

Patterns note: Closest analog is Phase 28 scratch-ledger + fake-RPC anchor proof pattern; here the proof is live Postgres restart suites rather than fake RPC.
