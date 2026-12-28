# Phase 141 verification: wake and steering

Verified 2026-12-28 by the SI Waves W4.1 lane against `origin/main` at
`10f9dc1a9a778a3685387548804ca8446eb5c85e`, in a clone under
`/data/administrator/si-waves-work/substrate-w41`. Method: each sub-issue's
"done when" criterion from `milestones/v1.20-huddle-continuum.md`, checked
against the code and the phase's own tests. The canonical folder and
production were not touched.

Merged by PR #497 (HC-20, `4508d6c4`), PR #517 (HC-22, `289b129f`) and
PR #537 (HC-21 and HC-23, `e0944420`) — all ancestors of `origin/main`. The
wake-receipt semantics were then corrected by phase 142's PR #580 (see
`142-VERIFICATION.md`).

| ID | Criterion | Verdict | Evidence |
|---|---|---|---|
| HC-20 | A room post queues a wordless notice to the recipient's live sessions on the existing steering queue; the recipient sees it at its next boundary; rate limits and audit apply | PASS | PR #497 put the notice on the steering queue; `steering-wiring.test.ts` passes, and the huddle/room suites assert the notice carries no words (the notice names only the huddle and the call to make; the words are read through `room_read`). |
| HC-21 | Harness hooks turn the notice into a `room_read`; two surfaces exchange a message without being told to look | PASS | PR #537 wires the wake to the room read. The live form of this criterion was proven in production by the phase 142 wake leg and is recorded in `142-01-SUMMARY.md`: a resident omp session consumed a huddle notice with no human relay and took turns 1 and 2 (huddle `hd-b74fe184b432be24`, release `release-20261228-6687e3d`). |
| HC-22 | Messages the operator types in a room are shown with their author; decided and documented which identities count as the operator | PASS | PR #517 (Delta invites and operator messages). `delta-rooms.test.ts`: "only a listed user id typed in the app is an instruction; a peer's message never is" and "the server's own account gives no instruction unless trusted". The identity rule is documented in `docs/delta-rooms.md`. |
| HC-23 | Watch bridge for agents running outside Delta; a held `thread watch` delivers the notice within seconds, and survives restarts | PASS | `room-watch.test.ts`: "after a restart only what arrived while it was down is noticed", "a notice that fails reconnects, and the replay delivers it", "the held threads are bounded". |

Suites: `delta-rooms.test.ts` + `room-watch.test.ts` **73 pass, 0 fail**;
`steering-wiring.test.ts` within a 34 pass / 0 fail batch.

Phase verdict: **PASS** — all four criteria are met; HC-21 also carries a
recorded live proof from the phase 142 deployment.
