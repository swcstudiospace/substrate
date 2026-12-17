# Phase 124 — Live Session Steering P1+P2 landing record (P-SPE-31)

Status: P1 + P2 landed in production 2026-12-17/18 (Wave 4 of the
P-SPE-31 programme). This record is the `.planning/` write-back for
the two phases; the full wave record lives in the programme archive
(`~/workspace/programmes/substrate-lss-comms/wave4-report.md`).

## P1 — Enablement & addressability (SPE-51365) — Done

- F1-U1 (SPE-51370): production enablement in spec order — audit-table
  opt-in (`SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE=on`), then
  `SUBSTRATE_PLANNING_STEERING_PRINCIPALS=muse` +
  `SUBSTRATE_PLANNING_STEERING=on`, each step backed up and followed
  by a `substrate-mcp` restart. Tools/list 94 → 97
  (`steering_queue`/`steering_list`/`steering_acknowledge`).
  Restart-restore, audit-before-listable and non-allowlisted refusal
  (`principal-not-allowed`) all proven live. `wh_v_steering` 0 → 4
  rows. Rollback is a recorded config diff; 7-day observation opened.
- F1-U2 (SPE-51371): the Muse binding lifecycle convention
  (open/heartbeat/close, programme association via the steering note,
  proceed-unbound-and-record posture) written into the custom.substrate
  connector doc + the substrate-coordination skill; live binding
  proof (open → heartbeat → queue/list → close, `closed_at` recorded
  on the `live_session_bindings` row). Enforcement picture recorded
  honestly: unbound sessions are unaddressable; heartbeat/close are
  binding-gated; list/ack also answer the operator surface, so the
  per-session discipline is consumer-side (spec §2.4).

## P2 — Delivery & effect (SPE-51364) — Done

- F1-U3 (SPE-51373): pull at consumption points (session start,
  transitions, pre-long-call, post-wake) as the primary delivery
  path + the `steering-wake` hook (60 s poll, kill switch, ≤6
  wakes/hour, notice summary only, never acks) as the out-of-session
  complement. Live proof: a directive queued to an idle bound session
  woke the hook and was consumed via `steering_list`; kill-switch
  drill passed.
- F1-U4 (SPE-51372): effect-before-ack proven live — pause → stop +
  pause report + `applied` + substrate PAUSED (+ RESUMED on resume);
  redirect → brief re-read + restated objective + `applied` +
  CONTEXT_REFRESH; unperformable effect acked `declined`, never
  `applied`; a `conflictsWithActivePlan` directive left unacknowledged
  absent a decision-path ruling. Regression: all 9 non-PG steering
  suites pass unmodified (195 pass / 0 fail).

## Not in these phases

P3–P6 (governed agent authorship F2, visibility F3/F4, digest F5/F6,
analytics + `loop-steering.ts` retirement F7/F1-R) are untouched and
remain as materialised under P-SPE-31.
