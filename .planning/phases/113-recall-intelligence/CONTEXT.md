# Phase 113: Recall intelligence

Goal: recall utility feedback, intent routing, learned source weights, Hindsight reflect consolidation, causal recall enrichment, and contradiction and supersession detection. Catalog items MF6 to MF11 (`local://V117-CATALOG.md`).

Flags, all default off: `SUBSTRATE_RECALL_FEEDBACK` (on|off), `SUBSTRATE_RECALL_BANDIT` (off|shadow|enforce), `SUBSTRATE_RECALL_INTENT` (on|off), `SUBSTRATE_RECALL_CAUSAL` (on|off), `SUBSTRATE_MEMORY_REFLECT` (on|off), `SUBSTRATE_MEMORY_CONTRADICTIONS` (off|shadow|enforce). Config values: `SUBSTRATE_RECALL_BANDIT_FLOOR` (default 0.05), `SUBSTRATE_RECALL_BANDIT_MIN_SAMPLES` (default 30).

Migrations: step 67 `recall_feedback_and_issued`, step 68 `recall_bandit_snapshot`. Both additive. Step 66 belongs to phase 115.

Recorded deviations:
- MF6: `recall_id` is issued and recorded for `memory_search` only. The brief fan-out has no response channel for an id.
- MF7: the mix includes `greptime`, which has no recall call site in the fan-out, so its share gates nothing. Fixture agreement is 63 of 66 (95.5%) on labels fixed before the classifier was written.
- MF8: the F20 parity feed (`applyParityReport`) is implemented and tested, but has no production caller, because no golden row carries an intent label. `databend` and `greptime` receive MF6 outcomes only. Reads and writes to Dragonfly and the snapshot have a 250 ms deadline and fail open to the static mix. Migration 68 is double precision.
- MF9: Hindsight 0.9.1 exposes no reflect endpoint in the pinned client. Consolidation is composed client-side and written through `governMemoryWrite`.
- MF10: `because` lines render on the `memory_search` reply, not in the brief, because the brief recall snapshot carries no event references. Byte cap 2048.
- MF11: the supersession uses the existing Anda revise path. The assertion id mapping (entry id versus receipt id) is unverified at a live join. `wh_v_contradictions` is registered beside the existing views and verified by static count tests only; live Databend was not run.
- `memory_feedback` is fail-closed in the audit policy.
