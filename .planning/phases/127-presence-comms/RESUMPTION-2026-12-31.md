# Phase 3 — Resumption verification, 2026-12-31 (Substrate 40, SPE-51512)

The Substrate 40 programme sat under the owner estate pause of 2026-12-19 while this phase landed
(PRs #383–#388, 2026-12-19). The pause was lifted for this programme only on 2026-12-31 (owner word,
main chat, board card run Card 6) and the resumption re-verified the phase against current main
instead of rebuilding. Record: ~/workspace/programmes/substrate-40/ (VM), Plane SUBSTRATE-693/694.

## Verification (2026-12-31, main c305f9b68c684e0969fbba9104642c2f983c22b2)

- All six feature modules present on main: presence.ts (F1), memory-push.ts (F3),
  loop-htil-bus.ts + htil-settings.ts (F19), memory-digest.ts (F15), session-shadow.ts (F13),
  steering-messaging.ts (F11); tools registered in tool-names.ts (presence_publish, presence_who,
  htil_escalate, htil_sweep, memory_subscribe, session_shadow_grant, session_shadow_read,
  steering_message, steering_receipts, steering_mark_read); docs present as PHASE3-RECORD lists.
- All six merges (d8ff917f, 7f16df6c, ba31f32f, 1e9d8a6e, c78ff63a, 09cf4118) are ancestors of
  production release 2583958c (release-20261231-2583958c, deployed 2026-12-31).
- Tests on current main: the six features unit suites pass 58/58 and the service suites pass 42/42
  (bun test, scratch clone of main, 2026-12-31).
- Features ship dark: every flag default off; production enablement (env seed + restart) remains an
  operator act and has not been done. Tracked in Plane SUBSTRATE-698.

## Review-gate debt — discharged as recorded basis

PHASE3-RECORD named open review-gate debt: the six merges went in on green CI under the owner
authorization of 2026-12-19, with no Muse Code Review score and the authorization not recorded
on the PRs or in this repo. On 2026-12-31 that basis was recorded on each of PRs #383–#388 and here:
the merges stand on the owner ruling of 2026-12-19 (review provider down — 429 quota) plus the
verification above, under the current gate law (2026-12-29: the score is a signal, not a gate; done =
green CI + review leg run + findings dispositioned). No 5/5 is claimed for any of the six merges.
