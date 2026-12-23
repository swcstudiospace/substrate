# "Guaranteeing the telling" (G1–G20) and F24 — .planning record

Landed 2026-12-20 by the orchestrated /gsd-poteto run, continuing `PHASE456-RECORD.md`. Linear parent **SPE-52817** (under SPE-51515, project P-SPE-34), children SPE-52818..SPE-52837 (G1..G20), F24 is SPE-51542.
Every merge was a squash into main with CI job `Typecheck, lint, tests and repo locks` green on the merged head. The `Ultrathink Muse Review` check cannot score code PRs (every bot in its provider
hierarchy errors: Anthropic "purchase credits", DeepSeek empty, Qwen/OpenRouter errors, so "no score"): Ove ruled on 2026-12-20, through the HITL form, to keep merging on green CI and skip Muse. That is
not a waiver recorded on the PRs beyond the comment each carries; until the review runs these merges are open review-gate debt. No 5/5 is claimed.

Every feature ships **dark**: behind an env flag whose default is off, no Postgres migration, one PR per feature, wiring edits wrapped in `// phase-G<N>:begin/end` markers. Owner rulings (HITL 2026-12-20):
the telling programme in dependency order; signing uses the existing coord_handoff HMAC key; retention is plan-only; the schema registry enforces registered pairs only with shadow first; the publishing target is
99.5 % of events within 5 s; G8 and G15 are built although flagged as overlapping existing mechanisms.

The ledger is GreptimeDB, not Postgres: no shared transaction or trigger with the index. That shaped G1 and G2 (below) and is why none of this needs a migration.

| Item | Linear | PR | Merge | Flag(s), default off | Tool(s) |
| --- | --- | --- | --- | --- | --- |
| F24 Phase-aware steering | SPE-51542 | #410 | `2c4b0176` | `SUBSTRATE_STEERING_PHASES`, `SUBSTRATE_STEERING_PHASES_TTL_S` | (steering directives) |
| G5 Per-aggregate sequence numbers + gap proof | SPE-52822 | #411 | `5315d5fd` | `SUBSTRATE_EVENT_SEQ` | `events_verify` gains `chain.seq` |
| G4 Deterministic event ids | SPE-52821 | #412 | `bf44d71a` | `SUBSTRATE_EVENT_ID=deterministic` | (emit) |
| G16 Atomic batch emit | SPE-52833 | #413 | `9e279560` | `SUBSTRATE_EVENT_BATCH` | `events_emit_batch` |
| G13 Secret gate on external emits | SPE-52830 | #414 | `e40b34f4` | `SUBSTRATE_EVENT_GATE` (off\|shadow\|enforce) | (emit gate) |
| G9 Filter lists + keyset cursor | SPE-52826 | #415 | `f29d23ea` | none (additive) | `events_query` |
| G14 Acks written back as events | SPE-52831 | #416 | `8b23cf53` | `SUBSTRATE_EVENT_ACK` | `events_ack`, `events_acks` |
| G6 Subscriber registry | SPE-52823 | #417 | `2040e879` | `SUBSTRATE_CONSUMERS` | `consumer_register/retire/list` |
| G7 Durable consumer checkpoints | SPE-52824 | #418 | `1c2cda9f` | `SUBSTRATE_CONSUMERS` | `consumer_checkpoint/resume/reset` |
| G10 Snapshot-then-tail onboarding | SPE-52827 | #419 | `131fbdf0` | `SUBSTRATE_CONSUMERS` | `consumer_onboard` |
| G12 Signed envelopes | SPE-52829 | #420 | `99a2d67a` | `SUBSTRATE_EVENT_SIGN` (needs `SUBSTRATE_HANDOFF_KEY`) | `events_attest` |
| G1 + G2 + G3 Outbox announce, bypass sweep, per-kind subjects | SPE-52818/19/20 | #421 | `436011c7` | `SUBSTRATE_EVENT_OUTBOX`, `SUBSTRATE_EVENT_OUTBOX_SWEEP_S` | `events_outbox_status`, `events_outbox_reconcile` |
| G17 Consumer lag telemetry | SPE-52834 | #422 | `1b327a87` | `SUBSTRATE_CONSUMER_LAG_SAMPLE_S` (with `SUBSTRATE_CONSUMERS`) | `consumer_lag`; `fabric_status` gains `consumer_lag` |
| G19 Reconciliation drills | SPE-52836 | #423 | `535c81bb` | `SUBSTRATE_DRILLS`, `SUBSTRATE_DRILLS_INTERVAL_S` | `drill_status`, `drill_run` |
| G20 Publishing SLO + error budget | SPE-52837 | #424 | `1f52a72c` | `SUBSTRATE_SLO_PUBLISH_MS`, `SUBSTRATE_SLO_PUBLISH_RATIO` (report-only, always on) | `/slo` `publishing` array |
| G11 Payload schema registry | SPE-52828 | #425 | `56e817e9` | `SUBSTRATE_EVENT_SCHEMA` (off\|shadow\|enforce) | `events_schemas` |
| G18 Tiered retention plan (plan-only) | SPE-52835 | #426 | `9fddc8b8` | `SUBSTRATE_RETENTION_PLAN`, `_DAYS`, `_KINDS` | `retention_plan` |
| G15 Single-writer aggregate leases | SPE-52832 | #427 | `3bdfc8b2` | `SUBSTRATE_AGGREGATE_LEASE` (off\|shadow\|enforce) | `aggregate_lease` |
| G8 Dragonfly Stream hot tier | SPE-52825 | #428 | `c41c9b26` | `SUBSTRATE_EVENT_STREAM`, `SUBSTRATE_EVENT_STREAM_MAXLEN` | `events_stream_read` |

## Deviations from the brief, and limits

- **G1 is not write-ahead.** The ledger is GreptimeDB, which shares no transaction with Postgres, so a transactional outbox is not available. Every stored event is announced into the existing dataplane `FabricOutbox` *after* the append (from `publishHint`, the one place every stored event passes), and **G2** is the sweep that closes the crash window between the append and the announcement; its `events_outbox_reconcile` is also the bypass detector. A relay publishes only with `SUBSTRATE_FABRIC_OUTBOX` on, NATS not off and a Postgres URL; none of it was exercised against a live NATS or Postgres. `ledger-write-choke.test.ts` pins the ledger's row writers.
- **G2 is not CDC.** GreptimeDB has no triggers or change feed; the sweep finds a bypass within one sweep interval, not instantly.
- **G3** reuses the existing NATS stream: one subject per kind (`fabric.ledger.event.<kind>`) carrying the id, kind and time only.
- **G8** overlaps the JetStream plane and the pub/sub hint; built on the owner's call. It is a capped ring of identities read by position, resolved through the ledger under the caller's repository scope. It is not reconciled against the ledger and has no consumer groups.
- **G12** proves the substrate accepted the event from that surface and the hash covers its content and position; surfaces hold no keys, so it does not prove the surface signed it.
- **G15** guards a session's append rights by surface (two agents on one surface are one writer), has no force-break by design, and does not replace F23 or fence the substrate's own writers.
- **G17** has no per-consumer series in the history (a closed label set cannot hold consumer names); it samples the worst lag.
- **G18** is a plan only: nothing is moved, copied or deleted, and it does not check the warehouse sync already covers what a plan would expire.
- **G19** reports `applicable: false` when a drill's subject is off and never counts that as a pass; results are in-process since boot.
- **G20**: "published" means accepted and stored in the ledger, from the start of the emit (consumer delivery is G17); the window is the process's counting lifetime continued by the SLO checkpoint, **not a rolling 30 days** (that needs a persisted good/bad series that does not exist). The Solana devnet head anchoring half already existed (the hourly anchor job, ADR 0006, and `SUBSTRATE_LEDGER_DIVERGENCE`) and was not rebuilt.
- **G4**: an unkeyed re-emit without the original `ts` is a new event. **G9**: the cursor is a `ts`-ordered browse position, not an ingest position (G8's stream is the ingest-order one). **G14/G6** do not compute who has not answered and do not block unregistered readers. **G5**: the consumer's head and lag come with G7 and G17.
- **G11** registers five pairs (the four desktop actions and `docs.sync`); `loop.transition` is deliberately not registered because its own contract already refuses on the one ingest path.

## Still open

- **Core-joint items** F10, F25, F26, F27, F28, F29, F30, F31, F32, F33, F35, F38, F40 need a joint design session with the Core repository; not built (unchanged from `PHASE456-RECORD.md`).
- **Notion**: the workspace has been restricted (payment failed) since mid-run, so no Notion rows exist for F24 or any G item; Linear is complete. An owner must clear the invoice before the Notion side can be reconstructed from Linear.
- **Muse**: provider credits exhausted; the review gate has not run on any code PR since.
- Phase 1 audit A2 (handoff signing key, the missing `graph_transition` tool) and A3 untouched.

## Notes for the next reader

- Production enablement of every flag (env seed and restart) is a separate operator act; nothing here is deployed or enabled.
- Folds are done in chain order (`inChainOrder`), never by the clock, wherever a same-millisecond tie matters (G14, G6, G7).
- Two repo locks catch what a feature forgets: a Grafana panel per metric-history series (`scripts/dashboards.ts`), and a scan that refuses a tracked literal assignment to the Greptime URL, user or password variables (store-lock.test.ts; use bracket assignment in tests).
