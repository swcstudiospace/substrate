# Phase 125 — Live Session Steering P3+P4 landing record (P-SPE-31)

Status: P4 landed live 2026-12-18; P3 (F2) merged 2026-12-18 as
substrate PR #375 (Wave 5 of the P-SPE-31 programme). This record is
the `.planning/` write-back for the two phases; the full wave record
lives in the programme archive
(`~/workspace/programmes/substrate-lss-comms/wave5-report.md`).

## P3 — Governed agent authorship (SPE-51366) — Done

- F2 (SPE-51375): governed agent-to-agent steering, propose-only.
  An agent author is admitted only from the separate fail-closed
  agent allowlist (`SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS`),
  may propose `annotate`/`redirect` only (never `pause`), is held
  to the 1,024-char body bound and the instruction-injection hazard
  filter, draws on a per-author rate bucket beside the per-target
  one, and can never acknowledge — the target session's ack is the
  sole effect path. The principal is derived server-side from the
  proposer binding's recorded owner surface, never caller-supplied.
  All six governed refusals write no queued audit row; the suites
  (steering-agent 20 tests incl. the F-1 block, steering-agent-tools)
  pass, and the PR merged at Muse Code Review 5/5 + green CI
  (merge commit recorded in the programme state file).
- F-1 (review finding, addressed on the PR): the hazard filter now
  scans a normalised body (NFKC; zero-width characters removed;
  remaining control characters become a space) and its patterns
  include the gate-skip class (skip/bypass the gate, review, checks,
  tests or CI; merge without them). Refusal tests cover zero-width,
  control-character and fullwidth obfuscation plus gate-skip
  wording, with a benign-wording guard. The propose-only boundary
  and the target's sole ack remain the primary controls.
- NOT enabled in production: `SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS`
  is unset in the production env, so agent authorship is absent
  there, not merely dormant. Enablement awaits the owner's ruling
  on the agent principal shape (a dedicated agent surface vs a
  dual-list ruling): the only principal a Muse session can derive
  today is the surface `muse`, which is the human principal and
  would refuse as kind-principal-mismatch by design.

## P4 — Visibility & non-delivery (SPE-51367) — Done

- F3 (SPE-51374): steering receipts mirrored into the Agent Tasks
  Space by the `steering-mirror` bridge (60 s detector over
  `planning_steering_audit`, read-only; the audit stays the
  authority, the mirror is a projection keyed by
  `(directive_id, transition)`). Baseline/rebuild semantics proven:
  a lost ledger re-baselines in one entry and never re-creates
  receipts. Detector-side in-flight exclusion added after the
  drills exposed an overlapping-wake duplicate.
- F4 (SPE-51376): non-delivery alerts on exactly the timeout
  closure shape (`acknowledged` + `declined` + reason `timeout`),
  aggregated one alert per programme per wake, high-priority
  first; considered declines are receipts, never alerts. Proven
  in production (decline drill, no alert) and in a scratch-DB
  expiry harness (3 closures → exactly one aggregated alert;
  restart and rebuild legs silent). F4's injection failure-log
  leg stays deferred (SPE-51380): no server read of the injector's
  `failuresFor` log exists — the spec §11.2 return condition is
  unmet.

## Not in these phases

P5/P6 (digest & ranking F5/F6, analytics F7 and the
`loop-steering.ts` retirement F1-R) are untouched and remain as
materialised under P-SPE-31, for Wave 6 on the owner's word.
