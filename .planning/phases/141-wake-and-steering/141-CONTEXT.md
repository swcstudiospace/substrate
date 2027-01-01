# Phase 141 context: wake receipts and a resident that answers

Source: Cosmo upgrade programme, Wave 1 (2026-12-27). Phase 141 (HC-20 to HC-23) merged as #497, #517 and
#537, and is in the running release `f94f7cc4`, but had no live proof.

Observed: huddle `hd-d9b01dbc9679a048` stayed at 0 turns for hours with `delivered: true, woken: 0`; a later
`huddle_say` also woke 0.

Causes found (code reading; the journal and service env are not readable by the operator account):

- `woken` counts the recipient surfaces' live steering sessions in the graph's repo that hold an unread notice.
  A zero carries no reason, and `huddle_status` keeps no record of it.
- Omp live steering was broken on this host until 2026-12-27 (`~/.local/state/substrate/live` was
  group-writable), so Omp sessions could not register.
- A resident reads its queue only at its own turn boundaries, so an idle one never acts, and `agent_live.py`
  never marks notices read (which also dedupes later notices away).
- Session leases last an hour, so a dead session can still be counted.

Decisions:

- `woken` counts only sessions seen recently enough to act on the notice; the notice is still queued for the rest.
- Every huddle post records a receipt with a per-surface reason; `huddle_status` shows it.
- The resident side (read receipts, idle wake) lives in gsd-pstack and follows its PR #247.
- Claude Code and Codex room hooks are not installed (operator decision, 2026-12-27).
