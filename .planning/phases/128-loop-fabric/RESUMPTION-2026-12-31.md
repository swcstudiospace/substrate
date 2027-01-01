# Phases 4, 5 and 6 — Resumption verification, 2026-12-31 (Substrate 40, SPE-51513/51514/51515)

Same resumption as .planning/phases/127-presence-comms/RESUMPTION-2026-12-31.md: the owner estate
pause of 2026-12-19 was lifted for this programme only on 2026-12-31, and every remaining feature
was re-verified against current main (c305f9b6) instead of being rebuilt. Plane: SUBSTRATE-693
(parent), 695 (Phase 4), 696 (Phase 5), 697 (Phase 6), 698 (open remainders).

## Verified landed (modules + tools present on main; merges in production release 2583958c)

- Phase 4 — Shared Work: F16 #393 d2b74d44, F12 #394 41084683, F18 #396 eba7d7dd, F4 #397 fb63dcf5,
  F2 #398 8f27a47f.
- Phase 5 — Memory Governance: F9 #391 591c002c, F7+F36 #392 117b9452, F6 #395 f42d9532,
  F8 #399 f0f3922e, F5+F39 #400 a3e30ce9.
- Phase 6 — Loop Fabric (substrate-only): F23 #401 aee83015, F37 #402 f9c0c6a9, F34 #405 04a94dfd,
  F22 #406 6e12059d, F21 #408 4a114d4e; SPE-51559 fix #404 38fb2f49.
- Phase 6 — F24 (G-wave): #410 2c4b0176.
- Phase 6 — Joint with Core (J-wave): #430 (F10+F25+F40), #431 (F35), #432 (F29), #433 (F26),
  #434 (F30), #435 (F33), #436 (F32), #437 (F28), #438 (F31), #439 (F27), #440 (F38);
  Core consumers gsd-pstack #116–#123, closed out by #124–#126.

## Recorded deviations (stand as built, per the phase records)

- F21 omits the design session_checkpoint join (ckpt_id). F34 omits the design completion-side
  check; the claim-side seam gate binds. F37 corpus leg lacks a per-citation repository filter
  (docs/phase-retrieval.md) and finds nothing durable until blackboard_close promotes entries.
- F7 (PR #392) merged code includes ship-flow bot changes beyond the author local verification;
  CI was green on the merged head (recorded in PHASE456-RECORD).

## Review-gate debt — discharged as recorded basis

PHASE456-RECORD and G-WAVE-RECORD named the same debt for these merges: green-CI merges under the
owner rulings of 2026-12-19 (Phases 4–6 substrate-only) and 2026-12-20 HITL (F24, J-wave), the
review provider being down (429 quota, then credits exhausted), with the rulings not recorded on
the PRs. On 2026-12-31 the basis was recorded on each Substrate-repo PR listed above and here, on
the same terms as the Phase 3 discharge: no 5/5 is claimed anywhere it was not earned. The J-wave
Core-side PRs (gsd-pstack #116–#126) carry their own programme record; basis comments for them were
not posted from this programme (Plane SUBSTRATE-698, item 4).

## Open remainders (Plane SUBSTRATE-698)

1. Production enablement of every Substrate 40 flag — operator act, not done.
2. Phase 1 A2 (SPE-51517): handoff signing key item not worked; the graph_transition half was
   dispositioned in Wave 2 as by-design absence.
3. Phase 1 A3 closing proof (SPE-51518): never started; a deployed build now exists
   (release 2583958c) but the features are dark, so the proof rides on item 1.
