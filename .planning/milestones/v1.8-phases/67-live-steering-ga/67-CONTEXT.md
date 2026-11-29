# Phase 67: Live Steering GA - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Make v1.6 steering visible/usable plus cross-session context; agents never author
directives. Scope: `packages/mcp-server/src` (steering routes, session_context,
brief sections, registry + migrations) and `packages/cli/src` (steer, session hook).
Depends on: none (v1.6 planes on main). Out of scope: host hook installation,
production flag enablement, operator tokens — operator-gated, never agent-executed.
</domain>

<decisions>
- Gap criterion 4 (FAILED literal): accept supersession — session authority is `live_session_bindings` (mandatory v42, SQL expiry, EXPIRY_PASS_LIMIT=100/pass), not inert opt-in `steering_sessions` v37; amend criterion 4 + STEER-04 and state/drop the cap bound — needs owner record in .planning.
- Gap criterion 4 proof: run `live-session-restart.pg.test.ts` + `live-session-authority.pg.test.ts` with SUBSTRATE_TEST_PG_URL at candidate HEAD (currently 18 skip, 0 fail).
- Keep criteria 1,2,3,5,6 as-shipped (31/28+12/44/85+41/235/21 tests pass): REST+CLI parity, bounded redacted digest (24KB/2s), brief sections in compact cap, hook checkpoint_hint + 5-target hook-config, /steering/wait long-poll.
- Keep delivery-to-real-session, restart-during-held-wait, and steps-44/45 dump rehearsal as operator-gated human markers, not plan steps.
### Claude's Discretion
- Wording of the criterion-4 amendment, cap-bound choice, Postgres run venue, rehearsal dump source.
</decisions>

<code_context>
Reusable: `server.ts` steering routes (2435-2538) + `steeringRouteOpen`; `session-context.ts`
(limits 24KB/2s, stale-row exclusion); `brief-sessions.ts` (1_200-char sections, compact-cap
proof :536); `hook.ts` checkpoint_hint reader + context trigger; `hook-config.ts` 5 targets;
`steer/client.ts` listen over `/steering/wait`; `live_session_bindings` v42 authority + step 45 hints.
Patterns: audit-before-queue, flag-off-by-default, redaction-before-cap, bounded waits (1s-120s).
Integration: steer CLI -> REST -> MCP guards; sessionContext -> GET /session/context; liveBriefSections.
</code_context>

<specifics>
STEER-01/02/03/05/06 satisfied in-repo. STEER-04 needs human: survival via live_session_bindings
unproven on Postgres; acknowledged-directive restart hint (b9ecd215) landed, rehearsal pending.
Inert-flag warning: SUBSTRATE_STEERING_SESSIONS_TABLE selects a migration that does nothing at runtime.
</specifics>

<deferred>
- Host hook install + live delivery demo; production flag/table enablement; operator tokens.
- `steering_sessions` runtime restore alternative (only if owner rejects supersession).
</deferred>
