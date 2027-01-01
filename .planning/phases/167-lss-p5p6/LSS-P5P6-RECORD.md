# LSS P5/P6 phase record — Digest & ranking (P5), Analytics & retirement (P6)

Programme: Substrate Live Session Steering for Muse +
agent-communication features (P-SPE-31, parent SPE-51363).
Spec: ~/workspace/programmes/substrate-lss-comms/wave2-feature-spec.md
§6–§9. Executed 2026-12-30/31 under Ove's Wave 6 commission
(2026-12-31 05:48 AEDT). Full records in the programme dir:
wave6-p5-record.md, wave6-f7-record.md, wave6-f1r-record.md,
f7-effectiveness-report.md, wave6-closeout-record.md.

## P5 — Digest & ranking (SPE-51368)

**F5 — Steering digest in session briefs (SPE-51377): COMPLETE.**
All four acceptance criteria proven live on production through the
Muse connector: a bound session's brief renders the steering
section naming its pending directives and session state; after ack
the brief no longer lists them; an unbound brief renders without the
section and without error; a redirect's effect cites the brief
re-read (session to CONTEXT_REFRESH). Enablement was already in
place (`SUBSTRATE_BRIEF_SESSIONS=on`, carried by the running
production process) and is recorded as pre-existing. The U2
convention gained its one line (start-of-work brief read = first
steering consumption point) in the substrate connector doc. No code
change: brief and inbox agreed at every proof step.

**F6 — Anda-ranked steering priority (SPE-51378): ENABLED, one
criterion open.** The gating flag was settled from the code as
`SUBSTRATE_ANDA_ATTENTION` (not `SUBSTRATE_ANDA_DOCS`, the MF14
producer flag) and enabled in production under the U1 ops pattern
(env backup `substrate.env-bak-20261230T190109Z-lss-f6`; restart
verified, healthz all-true, tools/list 171 unchanged). Criterion 1
(divergence case) is NOT constructible from the shipped ranking:
`mergeSteeringItems` appends ranked attention items after all inbox
items in priority+age order, so no queued directive changes
position — recorded as a FAIL against the spec's wording, with the
code agreeing with its own documented design (no fix built). The
spec's named fallback (crit. 2) and the flags-off regression
(crit. 3) pass in the repo suites (16/0). Crit. 4 residue recorded:
enabled, inputs pending the phase-114 cognition enablement (empty
Nexus for the muse space). Also recorded: the U3 notice summary
carries no ranking, against spec §7(c)'s wording. Owner decision
owed: amend the criterion to the shipped semantics, or rule a
re-ranking build.

## P6 — Analytics & retirement (SPE-51369)

**F7 — Steering-effectiveness analytics (SPE-51379): COMPLETE.**
Crit. 1 baseline stands from the U1 rollout record (view 0 rows
pre-U1; 0→4 post-U1). Crit. 2 FAILED as drift on first proof:
`wh_v_steering` carried no steering transition rows — the sync's
events leg reads the Greptime ledger (session notes only) and the
audit's ordered events sat unread in Postgres. The fix (a
receipts-shaped steering leg in `scripts/databend-sync.ts` reading
`planning_steering_audit`) landed as PR #702, merged `6d5b3a72`
(review 5/5 after 4 rounds; the CI Typecheck leg is baseline-red on
main itself — pre-existing, disclosed on the PR; merge via --admin
on that basis). Crit. 2 re-proven exact afterwards: queued 31=31,
applied 14=14, declined 3=3, timeout 13=13 (61 audit rows). Crit. 3:
the effectiveness report is filed with re-runnable queries
(f7-effectiveness-report.md): applied 45.2%, declined 9.7%, timeout
41.9%, human median ack 29s; no per-programme split exists in the
stored data (named limitation). Residue: the production sync timer
runs the pre-fix release until the next release deploy; the filed
idempotent `--source=steering` run closes any gap meanwhile.

**F1-R — `loop-steering.ts` retirement (SPE-51381): HELD.** The
build seat's fresh scratch clone tripped the runtime execution-risk
check on its first exec; that gate clears only on the owner's
Unblock stamp. Nothing was deleted and the build-time caller
re-check has not run. On Unblock, a fresh seat resumes at the
re-check under the §2.5 decision (a live non-test caller stops the
deletion and returns the decision to the main seat).

## Closeout (spec §9)

- Steering suites on the final tree (`6d5b3a72`): 182 pass / 0 fail
  across 13 files (PG-backed suites not re-run; exercised in the
  W4/W5/F2 builds).
- Live round trip re-run end-to-end: binding
  `ls_f9f23bd5…` → annotate `idem-31be3440…` queued → consumed via
  `steering_list` → effect performed (annotation recorded in the
  closeout record) → ack `applied` → warehouse rows written by the
  steering sync leg (seen 63, written 2, skipped 61, failed 0).
- Space-receipt leg of the re-run FAILED as a mechanism: the F3
  mirror's detector still reads the retired VPS audit (production
  moved to Texas 2026-12-23) — ledger ends at audit_id 25 against
  the Texas audit's 63+. Found defect, surfaced for its own lane;
  no receipt claimed.
- U1 7-day observation window closed on its daily records (Days
  1–6; Days 7–8 unrecorded, named): one anomaly (Day-2 TTL expiry),
  diagnosed and fixed in-window by PR #381 — verified in this
  closeout as merged (2026-12-23, `588f4a35`) and an ancestor of
  the live production release `afc0f5e2`.
- Carried item resolved: F2's agent-principal ruling was given by
  Ove on 2026-12-29 (dedicated agent surface; `muse` on the agent
  allowlist); agent proposals are live in the audit (12; 0 applied,
  11/12 expired at TTL — an operations observation).
- Linear: F5 and F7 Done (read-back verified); F6, F1-R, both
  phase issues and the parent commented and left In Progress on
  the two owner-held items. Notion mirror not updated: the
  gateway's Notion OAuth has expired (owner-side re-login named).
- F4 post-close-closure blindness: undecided; its three recorded
  options stand, compounded by the dark mirror above.

Wave 6 does not close the programme: it lands in full when the
owner rules the F6 criterion and stamps (or declines) F1-R.
