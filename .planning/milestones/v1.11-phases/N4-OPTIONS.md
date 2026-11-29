# N4 — Storage sizing & backup options (planning only)

Source task: [SPE-41238](https://linear.app/swcstudio/issue/SPE-41238/n4-compare-storage-sizing-backup-options) ·
Notion: `Agent Task Graph / [n4] Compare storage sizing backup options` · Graph `ut-83c6a37650-4d727808`.
No code edits, no commits, no merges. This doc is the deliverable.

Grounded in: `docs/corpus-eval.md` + harness entry `scripts/docs-eval.ts`
(+ `scripts/docs-eval.baseline.json`), rehearse/test-stack definitions
(`scripts/rehearsal.ts`, `.github/actions/scratch-postgres/action.yml`,
`.github/workflows/ci.yml`), backup-relevant state locations
(`docs/runbooks/index-archive.md`, `docs/greptime-ledger.md`,
`docs/data-planes.md`), retention governance (`docs/memory-governance.md`,
`docs/config-reference.md`).

## Settled defaults (applied everywhere below, not re-asked)

- **Eval rule:** 5% recall standby OK — a single-store candidate wins if it is
  within 5% on recall@k / precision of the dual-store reading.
- **Freshness labels:** 5m warn / 15m stale wherever a staleness threshold appears.
- **Backup:** Owner SSH host (host TBD at Phase 5), owner key, 7 daily + 4 weekly,
  secrets-by-reference (names only, never values).
- **Retention:** auto 30-day gated, abstraction-verified; holds (predicate-verified
  liveness) beat raw age.

## (a) H1 — Hindsight-only vs dual on recall@k / precision vs RAM / disk

| Option | Recall posture | Footprint |
|---|---|---|
| H1 Hindsight-only (preferred iff within 5%) | `memory_recall` fans out over the configured `sub-*` banks today (`docs/data-planes.md` § Recall in the brief); single-store recall is the same fan-out minus the Postgres-index leg. Wins if within 5% on recall@k / precision per the settled eval rule. | Drops the Hindsight Postgres private store + its volume; keeps the Timescale index (system of record for governed memory — `memory-governance.md`: index rows are served, Hindsight banks are "retained until replaced"). |
| Dual (index + Hindsight) | Baseline; two legs, merge with derived-marking. | Pays both: Timescale index + Hindsight service + its pgvector Postgres. |

Recommendation: pre-register X = 5% on recall@k and precision, run the bounded
rerun, prefer Hindsight-only on a pass. Demote (on a pass) means: losing store
**stopped, data retained, proven restart for one milestone** — volumes kept,
restart rehearsed, no delete until the milestone closes. On a fail, keep-everything
with a budgeted footprint (cap + alert, not silent growth). Inconclusive triggers
a bounded rerun with wider k / more queries — **never rounding up** to a pass.

- 7-day RSS evidence: no 7-day RSS series is exposed in-repo today
  (`/healthz.capacity` reports point ratios — `hotUpdateRatio`/`deadRatio`,
  cosmetic at 45 live rows — not a memory time series). The rerun must record
  peak RSS per store so the footprint leg is measured, not asserted.
- Staleness labels on any recall-age readout: 5m warn / 15m stale.

## (b) H2 — Timescale-only vs dual Greptime on p95 latency

| Option | Latency posture | Cost |
|---|---|---|
| H2 Timescale-only (preferred iff within Y) | Events/index served from one Postgres; wins if p95 latency is within the pre-registered Y (recommend Y = 5% or an absolute ms bound set at rerun time, same shape as H1). | Drops the GreptimeDB service + volume. |
| Dual (Timescale + Greptime) | Baseline; Greptime is the hot ledger (`agent_events`, 180d hot, `SUBSTRATE_LEDGER_TTL=180d`; `docs/data-planes.md`). | Pays both stores. |

Recommendation: mirror H1 — pre-register Y, bounded rerun on the harness's
`p50Ms`/`p95Ms` shape (`docs/corpus-eval.md`: `scoreRun` folds per-question
latency into nearest-rank p50/p95; CI guards are recall@5 −0.02 / MRR −0.03,
latency is reported not gated — so the rerun must gate p95 explicitly).
Demote = stopped + data retained + proven restart for one milestone; fail =
keep-everything budgeted; inconclusive = bounded rerun, never round up.

## (c) Why Dragonfly + Solana stay out of removal scope

- **Dragonfly** is a cache, not a store (`docs/data-planes.md` wiring row:
  production points at loopback redis after a measured 180–310 ms tailnet RTT
  made the Railway hop unusable; budgets 250 ms sized for loopback; the Railway
  Dragonfly is idle and "whether to keep, repurpose or decommission it is an
  operator decision this repo does not make"). Fail-open by design
  (`SUBSTRATE_CACHE=0` disables; every miss falls through with a logged reason).
  Removing it changes failure semantics (prompt-blocking risk), not footprint —
  out of scope for a storage-sizing verdict.
- **Solana devnet** is witness-only: the anchor memo carries period + Merkle root
  + event count, never content; devnet "may reset and publishes no retention
  window" (`docs/runbooks/devnet-reset-and-reanchor.md`); roots live in the
  ledger's `anchors` table. Nothing to "demote" — no data, no volume, no recall
  or latency leg. Out of scope.

## (d) Ephemeral test stack (compose profile) vs resident

Evidence (no compose files exist in-repo today — the stack is Docker + scratch-PG):

- `scripts/rehearsal.ts`: `DEFAULT_PG_IMAGE = "postgres:16"` (non-alpine: host
  daily prune keeps only referenced images; v1.2 scratch containers pin it) +
  `DEFAULT_LEDGER_IMAGE = "greptime/greptimedb:v0.14.4"`; overridable without a
  code change. Label-filtered teardown (`Label every harness container carries;
  teardown filters strictly on it`), removal verified (`survived removal;
  keeping state`), **never prunes** (`the harness never prunes`), 2 GiB free-disk
  floor on Docker's data root.
- CI (`.github/workflows/ci.yml` + `scratch-postgres` action): throwaway PG16
  cluster in `RUNNER_TEMP`, loopback-only, kernel-picked free port (parallel jobs
  never clash), `fsync=off`, trust-auth URL in `SUBSTRATE_TEST_PG_URL`, `stop`
  on `always()`.

Recommendation (per issue P4): **compose-profile lifecycle owned by test
entrypoints, volumes removed** (`down -v` equivalent — the rehearsal label filter
is the enforcement), **limits from measured peak RSS plus headroom** (see (e)).
Report **reclaimed RAM/disk and cold-start seconds in SUMMARY**. A resident stack
saves cold-start seconds per run but holds RAM/disk between runs and risks
cross-run state leakage; ephemeral pays a measured cold start and guarantees a
clean slate. Cold-start cost must be measured (image-present pull-through on the
host vs cold pull) and stated, not assumed.

## (e) Limit sizing — tight vs headroom-inclusive

- **Tight** (limit ≈ measured peak RSS): minimal resident footprint; risk is OOM
  flake under parallel CI jobs / burst ingest, i.e. trading determinism for MB.
- **Headroom-inclusive** (limit = peak RSS + margin): absorbs bursts; costs
  headroom RAM that is mostly idle.

Recommendation: **headroom-inclusive with the headroom stated and justified from
the measured peak** (margin as % + absolute MB, one line in SUMMARY). Tight is
only acceptable with a recorded OOM-free soak over the parallel-job case. Either
way the basis is measured peak RSS from the bounded rerun — no guessed limits.

## (f) Duplicate test-PG verdict path (compose history + test config refs)

Two paths name "the test Postgres" today:

1. **Compose/docker history:** v1.2 scratch containers pin `postgres:16`
   (`rehearsal.ts` comment) — image tag only, no compose file in-repo.
2. **Test config refs:** `SUBSTRATE_TEST_PG_URL` — exported by the
   `scratch-postgres` action (CI), consumed by `verify.test.ts` skip logic,
   `mirror-smoke.ts` (`consumer.env`), `rehearsal.ts` drill paths
   (`consumer.SUBSTRATE_TEST_PG_URL`), and `index-store.archive.test.ts`
   (which cites the `postgres:16` service form).

Verdict (recorded here in writing, per P4): **canonical path is (2)** — the
action-owned `SUBSTRATE_TEST_PG_URL`. Path (1) is a legacy image-pin reference,
not a second live stack. No second Postgres is kept, started, or budgeted. If a
compose profile is introduced under (d), it must source the same URL contract
(one variable, one database per job) rather than adding a parallel definition.

## (g) Backup scope — under the SETTLED owner decision

Settled: **Owner SSH host (host TBD at Phase 5), owner key, 7 daily + 4 weekly,
secrets-by-reference.** Destination / custody / retention are therefore decided;
Phase 5 names the host. What exists to back up (inventory now):

| State | Location / mechanism | Covered by owner-host backup |
|---|---|---|
| Index graph + governed memory (closed 10-table list) | `substrate index archive` → `<ARCHIVE_DIR>/index-<stamp>/` + `manifest.json`; verify offline; restore to scratch only (`docs/runbooks/index-archive.md`) | Yes — archive dir contents + manifests |
| Live-session authority (`live_session_bindings`, tombstones) | **Excluded** from the logical archive by design; needs a complete PostgreSQL-native base backup + WAL/PITR (operator path, `index-archive.md` § Live-session authority) | Yes — native backup must cover it; logical archive alone is **not** disaster recovery for authority state |
| Ledger events + anchor roots | Greptime `agent_events`/`event_ingest` (180d hot) + `anchors` table; `SUBSTRATE_LEDGER_TTL` retention (`docs/greptime-ledger.md`) | Yes — export + anchors |
| Docs state (last-5 bookkeeping, commit pins) | `SUBSTRATE_DOCS_STATE_FILE` (survives restarts) | Yes |
| Hindsight banks | Hindsight's private Postgres (read by nothing else) | Yes — or accept re-retain; decide at Phase 5, record it |
| Quarantine/review text, lease/idempotency fencing tokens | Withheld by design (`[withheld by index-archive]`, NULL lease restore — text **unrecoverable** from archive) | No — counts/digests only; never row contents, never paths |
| Cache / presence / inbox | Ephemeral by design | No |

Secrets-by-reference: connection URLs and keys travel as env names
(`SUBSTRATE_PG_URL`, `GREPTIME_*`, `HINDSIGHT_API_KEY`, …); prefer the env form
over argv (`--scratch` vs `SUBSTRATE_INDEX_SCRATCH_URL`) because arguments are
visible in `ps`; the ledger note and every report name tables/counts/digests
only. Nightly encrypted job + monthly ephemeral-stack restore (per issue P5)
prove the backup: receipt carries backup id, duration, smoke results, ledger
continuity; failed or sabotaged restores file a Linear issue via the dispatcher
path. 7 daily + 4 weekly rotation is the operator's prune — code deletes no
archive (`index-archive.md`: "old snapshots are the operator's to prune").

## (h) Retention — under the SETTLED decision (auto 30-day gated, abstraction-verified, holds beat age)

Settled: auto 30-day gated. Mechanics (all already in-repo):

- Memory TTL classes (`docs/memory-governance.md`): `30d` (created + 30d),
  `graph` (ends with its graph — terminal status or no `graph_index` row),
  `permanent` (never). One predicate, `memoryExpiry(entry, graph, now)`,
  enforced at the single serving point (`IndexStore.servable` — brief, search,
  listings cannot disagree); every served entry carries `expired`/`expires_at`.
- Gate: `SUBSTRATE_MEMORY_EXPIRY=report` (default: serve tagged, count only) vs
  `enforce` (hide unless operator `include_expired`; mode is part of the cache
  key so a flip can't be answered from stale entries). Retain-forward refuses
  expired entries in **both** modes.
- Deletes only via the sweep's `entries-ttl-*` classes under
  `SUBSTRATE_INDEX_SWEEP=apply` **plus** `--apply` — two switches before a TTL
  row goes; the 30-day cutoff is the predicate's own constant and the sweep
  removes exactly what reads already hide. Idempotency keys: explicit 30d,
  derived 24h; trust shelf lives 14d / 30d / 180d (decay ≠ retention).
- Ledger: `SUBSTRATE_LEDGER_TTL` (180d hot, then export — `greptime-ledger.md` §
  Retention; unset alters nothing, malformed refuses boot). Docs telemetry rows
  swept at boot + hourly when enabled. Index-archive age SLO is report-only
  until `SUBSTRATE_INDEX_ARCHIVE_MAX_AGE_H` is set.

"Holds beat age": enforcement keys off the abstraction-verified predicate
(servable + sweep parity), never off raw row age — a row whose `created` can't
be parsed or whose class is unknown never expires. 5m/15m stale labels apply to
any age readout derived from these gauges.
