# 142-01 summary: the huddle wake leg

Landed: PR #580, merge `6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763`, deployed as
release `release-20261228-6687e3d` (deploy preflight enforce: pass, 6 ok / 4 warn / 0 error).

## What changed

- `huddle.ts`: a huddle's `woken` counts addressed surfaces that have actually taken a turn,
  folded from `huddle.turn` notes alone; `turned_by` names them. Guests never count and are
  never named (fix-loop rounds 2–4). Wake receipts keep their evidence as `noticed`.
- `room-wake.ts`: `huddleNotice` (names the huddle and the `huddle_say` call) and
  `huddleClosedNotice` (names no call; a landed huddle takes no turn).
- `service.ts`: huddle posts wake with the huddle notice; `sendRoomMessage` answers `noticed`,
  not `woken`, when a huddle notice is in play. Plain room posts unchanged.
- `huddle-run.ts`, `mcp.ts`, `docs/delta-rooms.md`: replies, tool descriptions and docs state
  the new meaning.

## Review

Muse Code Actions: reviewer score 5/5 on the final head; the driver's rubric score stayed 3/5
because its findings ledger still lists 8 minor/nit findings (F-1, F-2, F-6, F-8, F-9, F-10,
F-11, F-12) as open — 0 blocker, 0 major — although F-1/F-2/F-6/F-9/F-10 were fixed in code by
the fix loop (rounds 2–4) and F-11 was dispositioned on the PR. Merged by admin on all-green CI
(Bazel pass, typecheck/lint/tests pass) under the standing 2026-12-25 green-CI ruling, the same
way PR #575 merged. No 5/5 driver score is claimed.

Tests: huddle + delta-rooms + guest suites 121 pass; `tsc --noEmit` clean. Full mcp-server
suite: 12,425 pass, 13 fail — all 13 reproduce on unmodified origin/main in this checkout
(tree-scanning store-lock tests tripped by pre-existing untracked `.wt-*` leftovers, plus
ledger-archive/db-endpoints host-state tests); none touch the huddle change.

## Live acceptance (release-20261228-6687e3d, 2026-12-28)

A resident omp session was started at 01:03Z in this repo (PTY holder, no prompt) and
registered live session `ls_3bd1a65a023b43cd199acbcad6b16ae0b8f805f69d61c7c365c3aff08481586b`.

`huddle_open` by claude-code on graph `ut-my2r6ek1-397d4ffa`, surfaces [omp, duet]:

    huddle_id hd-b74fe184b432be24, delivered: true, woken: 0, turned_by: [],
    noticed: 1, surfaces: [{omp, woken: 1}, {duet, woken: 0, reason: no_live_session}]

With no human relaying anything, omp consumed the huddle notice and took turns 1 and 2
(01:06:51Z, 01:07:16Z). Its turn 1: "omp: confirmed, woken by the huddle notice with no human
relay." Final `huddle_status` before close:

    turns: 2, woken: 1, turned_by: ["omp"], wakes[0] = turn 0 receipt (noticed 1, omp woken 1)

Closed by claude-code: state landed, missed [], memory kept.

## Honest remainders

- **Duet did not turn.** It has no resident runtime on this host (token and state only); the
  receipt says `no_live_session` and its share of `woken` stays 0. Waking duet needs Duet's own
  resident/connector side, outside this repo.
- **The muse surface cannot wake anyone today.** Production
  `SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS=duet,claude-code,codex,omp` excludes `muse`, so
  a huddle opened by `muse` queues no notice at all (`agent-author-refused`). One-line remedy,
  owner's call: append `muse` to that variable in `/etc/substrate/substrate.env` and restart
  `substrate-mcp`. Not changed by this phase (the connector record documents agent-principal
  enablement as awaiting the owner's ruling).
- The proof's omp resident (PTY holder under /data scratch) was left running; its live-session
  lease and the holder's 6-hour bound end it on their own.
