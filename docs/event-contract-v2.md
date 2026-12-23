# Event contract v2: typed fields (Phase 1)

Substrate 50 Phase 1, slices E1/E2/E5. Every event can carry typed, queryable fields beside the closed `kind`: `action`, `outcome`, `item`, `phase_id`, `parent_node_id`, and the identity-spine pair `trace_id` (= graph) / `span_id` (= node). Existing `graph_id`, `node_id`, `session_id`, `repo` were already top-level.

Promotion is opt-in (`SUBSTRATE_EVENT_TYPED_FIELDS=on`, default off) and marker-based for hash safety:

- At ingest (`normalizeEvent`), when on, typed fields are derived from the **redacted** payload (explicit input fields win; `phase` counts as `phase_id`; trace/span fall back to graph/node), bounded and cleaned like other stored fields, written back into absent payload keys (and keys an explicit input won), and stamped with `_typed_v2: true`. The hash then covers them, as it covers every field. A deterministic id (`deriveEventId`) is taken from the pre-promotion body plus the caller's explicit typed inputs, so the same input replays to the same id with promotion on or off.
- At read (`rowToEvent`), typed fields are re-derived from the payload **only when the marker is present**. Events stored before promotion have no marker: they read back with no typed fields and their hashes verify exactly as before (`canonicalJson` omits undefined, so absent fields never enter the digest). A marker-bearing row whose stored hash reproduces in neither the derived nor the plain shape (for example a reprojected graph/node fallback diverged) reads back in its plain shape, so `verifyChain` reports the hash mismatch instead of the read throwing.
- Values already in a payload keep their meaning: bounding applies to the typed top-level copy, not to the payload value itself, so enabling promotion never truncates `payload.outcome` and friends. When off, ingest is byte-identical to the pre-v2 path.

Not in this slice: Greptime typed columns and Databend reprojection (E9/W-sync read the payload today), the action schema registry (E3), and traceparent propagation (O4). Those build on these fields without changing stored rows again.
