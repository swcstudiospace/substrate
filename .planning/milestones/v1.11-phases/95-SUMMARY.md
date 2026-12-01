# Phase 95 SUMMARY — Ephemeral test stack and resource limits: COMPLETE

Branch `gsd/v1-11-95-ephemeral`, pushed. All Wave 1/2 work landed and verified.

## Outcome vs plan

- Test stack runs only when tests need it (mechanism proven twice end-to-end, 3–4s cold).
- Limits measured (idle snapshot, honestly labelled — no 7-day history exists) + applied: test set bounded at create, prod bounded live with generous headroom, verified healthy, zero restarts.
- Duplicate resolved with evidence: leftover removed, keeper documented, stale docs corrected.
- Reclaimed: 12M disk now; RAM bounded going forward (limits cap future growth, not current idle).
- Cold-start cost: 4s/3s measured.

## Carry-forward (explicit, not deferred silently)

- A `docker update` does not survive container recreation: the next manual prod launch must re-apply the documented limits (numbers recorded in the mechanism + Wave 2 report); a boot-time applier belongs to a future hardening pass.
- `-5432` keeps its anonymous volume + no healthcheck (adopted, not reconfigured); U2's measure script still names the old set (U2's file — left for its owner or a follow-up).
- Live scratch PG (`-5432`) remains externally managed; the mechanism adopts rather than owns it.
- Merge green-light still blocked on the Greptile trial (unchanged standing item).
