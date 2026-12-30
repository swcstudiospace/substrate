# Phase 142 context: the wake leg, not just the receipt

Source: runners-upgrade programme, Wave 1 (2026-12-28), after Phase 141's receipts landed in
release 45078a3 with "live proof against a deployed build" still open.

Live state found 2026-12-28 before building:

- Production (release-20261227-45078a3) serves the Phase 141 receipts; `SUBSTRATE_HUDDLE=on`,
  steering messaging on, agent principals include omp and duet.
- No omp or duet live session existed in the agent-substrate repository (session_registry showed
  only a muse session): the last omp live session for that repo ended 2026-12-27 10:54 local.
  With no live session, `noticeRoom` can only answer `no_live_session` — delivery was never the
  missing leg; a consuming resident was.
- Duet holds a token and state on Texas but runs no resident process here; its live sessions
  exist only while Duet itself is connected. There is no invocable duet runtime on this host.

Decision: make `woken` honest (a turn taken) and make the notice actionable (names the huddle
and `huddle_say`), then prove it with a real resident omp session started for the acceptance
huddle. Duet's `woken` stays 0 until Duet itself turns — reported, never faked.
