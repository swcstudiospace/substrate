# 166-01 summary: the second 200 catalogued data plane features

Status: **BUILT** (2026-12-28). The features are behind `SUBSTRATE_DATAPLANE` (default off).

## Landed

200 features on 12 surfaces, 400 in the catalogue with phase 165.

| Surface | Ids | Features | Covers |
|---|---|---|---|
| loops | CF-LOOPS-01 to 17 | 17 | health policy, halt advice, budgets and claim holds, incremental folds and checkpoints, transition integrity, FSM conformance, outcome write-back |
| planning | CF-PLANNING-01 to 17 | 17 | co-edit conflict holds and merges, step checkpoints, programme and subgraph graphs, blockers, verdicts, landing receipts, the phase continuum |
| corpus | CF-CORPUS-01 to 17 | 17 | drift findings, delete debt, refused documents, secret rescans, documentation gaps, sync watches, durable refresh jobs, embedding migration |
| recall | CF-RECALL-01 to 17 | 17 | served-set verdicts, golden questions, source-mix trials, warm snapshots, plane lag and embedding parity, memory reverification, Nexus attestation |
| sessions | CF-SESSIONS-01 to 17 | 17 | shadow grants, presence and file contention, context window pins and rehydration, briefing receipts and deltas, checkpoint retention, memory capsules |
| skills | CF-SKILLS-01 to 17 | 17 | proposal arbitration and repair, duplicate and reference checks, rollout and withdrawal, mining coverage, lending, lessons |
| collectors | CF-COLLECTORS-01 to 17 | 17 | refused event redrive, rescans and checkpoints, source ownership, session identity, transcript custody, capture drift |
| planes | CF-PLANES-01 to 17 | 17 | failure episodes, plane suspension, reconcile and repair, chain verification, retention, restore rehearsal, signer funding, read copy freshness |
| insights | CF-INSIGHTS-01 to 16 | 16 | stored snapshots and findings, threshold watches, digests and subscriptions, calibration, objective ownership and attainment |
| identity | CF-IDENTITY-01 to 16 | 16 | call attribution, revocation and rotation, lockout, elevation, write grants and guest shares, tenant allowances, redaction rules, unaudited calls |
| governance | CF-GOVERNANCE-01 to 16 | 16 | court follow-through and appeals, gate precedent, blocking questions, board close-out, handoffs, completion approvals, artefact retention, agent cards |
| operations | CF-OPERATIONS-01 to 16 | 16 | deploy journal, gate receipts, rollback safety, bake watch, freeze and maintenance, alerts and incidents, job freshness, backup proof, disk reclaim |

- Index migrations 79 (`corpus_seen_versions`), 80 (`recall_probe_sentinels`) and 81 (`worktree_sessions`),
  opt-in `dataplane`.
- Server hooks: MCP and REST authentication, admission and attribution (identity); brief, recall and
  `recall_feedback`; docs ingest and refresh; planning writes and landings; claims; court and gates; the SLO
  notifier. With the data plane on, `brief` takes `since_trace_id` and answers with the changes since that brief.
- Host and client halves: the collectors, `substrate session prune`, `substrate lessons cite`, the corpus watch
  and session hooks, the skills projector, the omp extensions, the skill miner (`mined` and `skip`), and
  `deploy-release.sh`, `release-gate.ts`, `offbox-backup.ts`, `doctor-runtime.ts` and `substrate-alert.ts`.

## Flags

| Name | Default | Effect |
|---|---|---|
| `SUBSTRATE_DATAPLANE` | off | serves the features; applies migrations 75, 77, 79, 80 and 81; turns on the client and host reporting where it is set |
| `SUBSTRATE_DATAPLANE_SURFACES` | every surface | a list narrows the surfaces and now accepts the 12 new names |
| `SUBSTRATE_LOOP_RETRY_HOLD` | off | `shadow` or `enforce`: hold claims of a node out of retries |
| `SUBSTRATE_LOOP_BUDGET_HOLD` | off | `shadow` or `enforce`: hold claims of a node over budget |
| `SUBSTRATE_PLANNING_WRITE_GATE` | off | `shadow` or `enforce`: judge section writes naming a contended phase |
| `SUBSTRATE_PLANNING_LANDING_GATE` | off | `shadow` or `enforce`: judge landings with open blockers or missing receipts |
| `SUBSTRATE_SESSION_BLOB_DIR` | `sessions/` under the artefact directory | where capsule bytes are kept; with neither, none are kept |
| `SUBSTRATE_HINDSIGHT_PINNED_VERSION` | none | version drift is recorded only against a pinned version |
| `SUBSTRATE_DEPLOY_FREEZE` | off | `report` or `enforce`: ask about a deploy freeze before the swap |
| `SUBSTRATE_RELEASE_UNITS` | MCP server and the grok, herdr and muse collectors | units a deploy restarts and the bake watch counts |
| `SUBSTRATE_HERDR_SURFACE` | omp | surface the herdr collector reports as |
| `SUBSTRATE_HOST_ID` | hostname | name the collectors give their host |

The four holds and gates also need `SUBSTRATE_DATAPLANE` on.

## Operator steps

1. Server: set `SUBSTRATE_DATAPLANE=on` in the server environment (the features need `SUBSTRATE_PG_URL`) and
   restart, which applies the migrations. If `SUBSTRATE_DATAPLANE_SURFACES` is already set, add the new surfaces
   to it. List CI, scanner and daemon surfaces in `SUBSTRATE_DATAPLANE_RUNNERS`.
2. Holds and gates: set each of the four to `shadow`, read the `would_refuse` reports, then set `enforce`.
3. Server settings as needed: `SUBSTRATE_SESSION_BLOB_DIR` (absolute and writable by the server) or artefacts on,
   for memory capsules; `SUBSTRATE_HINDSIGHT_PINNED_VERSION`; `SUBSTRATE_SLO_NOTIFY=1`, which bake watches need.
4. Host jobs and collectors: set `SUBSTRATE_DATAPLANE=on` in the environment of each job that should report
   (collectors, corpus watch, skills sync, skill miner, session hooks, omp, off-box backup, runtime doctor,
   release gate, alert unit). The runtime doctor reports only on its `--emit` run. Host scripts authenticate
   with `SUBSTRATE_TOKEN` or `SUBSTRATE_TOKEN_SUBSTRATE`.
5. Deploys: `deploy-release.sh` reads `SUBSTRATE_DATAPLANE`, `SUBSTRATE_DEPLOY_FREEZE` and
   `SUBSTRATE_RELEASE_UNITS` from its own environment. With the data plane on it reports each attempt (queued in
   `.deploy-reports.jsonl` under the release root), reuses a stored gate receipt for the commit, assesses a
   rollback before the swap and reports unit digests. No script change is left to the operator.
6. Unit failure alerts: no script installs units. Install `infra/vps/substrate-alert@.service` with
   `substrate-alert@.service.d/10-environment.conf`, then copy the `40-on-failure.conf` drop-in of each installed
   unit (33 are provided) into `/etc/systemd/system/<unit>.service.d/` and run `systemctl daemon-reload`. See
   `infra/vps/README.md`.

## Verified

- Biome on the changed files: 0 errors. Value import cycles: only the three pairs `biome.json` already allows.
- The repository lock tests (redaction, ratchet, store lock, flag registry, config reference, conformance,
  catalogue index, migration contract, manifest): pass, except the migration-digest script test, which reads the
  working folder and fails the same way on the base commit in this sandbox.
- The test files that failed on the merged tree before the fixes pass on their own after them.
- The typecheck and the whole test suite run in CI on the pull request.
- No host was checked; nothing here is live.
