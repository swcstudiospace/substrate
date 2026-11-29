# N6 — Risk register + safety posture (planning only)

Source task: SPE-41244 n6 · Notion `427bc1a0c7ae811684ace29b3a5cf5f0`.
No code edits, no commits, no merges. This doc is the deliverable.

Grounded in (read, no edits): `N2-DECOMP.md`, `N3-DESIGNS.md`, `N4-OPTIONS.md`,
`N5-AMBUGUITIES.md` in this folder; `docs/redaction.md` (shared-`redact()` lock +
allowlist); loopback posture (`docs/data-planes.md` loopback/proxy URL classes,
fail-open cache; `packages/mcp-server/src/service.ts` fail-open reads /
fail-closed writes; `docs/observability.md` fail-open brief + budget breakers).

Settled owner decisions (used, not re-asked): backup = Owner SSH host
(hostname TBD at Phase 5), owner key, 7 daily + 4 weekly, secrets-by-reference;
retention = auto 30-day gated, abstraction-verified, holds beat age;
eval rule = 5% recall standby OK (H1; H2 mirrors); freshness display labels =
5m warn / 15m stale. Residual opens live in N5 (A1–A9); fallbacks there are
assumed, never answers.

Cross-cutting invariants (from N3): reads fail open (omit tag/section, label
`stale`/`unknown`); writes fail closed (existing refusal vocabularies only);
emitted values limited to ids / counts / checksums / enums / ISO instants
(redaction allowlist holds by construction); no new doors (metrics via
`GET /metrics`, objectives via `GET /slo`, health via `GET /healthz`, text via
the existing brief + `memory_brief`).

Ordered by severity, highest first. Per risk: mitigation, the N2 phase gate
(unit + acceptance) that enforces it, and the required failure-mode proof.

---

## R1 — Confident-wrong steering (CRITICAL)

**Risk.** A brief served from drifted, stale, or unverified provenance that
presents itself as fresh and authoritative. The reader acts on wrong guidance
with high confidence — worse than no brief at all. Sources: legacy-unverified
rows read as verified; drifted file graphs rendered clean; stale recall lines
replayed as current; correlation-id confusion (swarm `graph_bindings` id vs
ultrathink Phase-4 id, N5-A2) joining the wrong lineage.

**Mitigation.** Tolerant provenance reader (N3-a: missing header →
`legacy-unverified` + `missing-header`, never an error; malformed field ignored
with `malformed-field:<name>`; future-dated → legacy per `FUTURE_SKEW_MS`
precedent); per-file sidecar limited to ids/counts/checksums/enums (N3-b);
read-time recompute-and-compare drift check emitting prefix + count + closed
enum only (N3-c); brief freshness headers (`X-Substrate-Brief-Provenance:
fresh|stale|unknown`, `X-Substrate-Brief-Drift: none|<count>|unknown`) and
`(stale)` line labels (N3-d); always-present drift section that reads
`not yet checked` when the check never ran, so absent is distinguishable from
clean (N3-e); withhold = tag-only, the line still serves (fail-open read);
backfill fills only ids already present on Linear/Notion links, never
fabricated (N5-A2 fallback); ledger write path untouched — additive nullable
columns only, zero chain/hash change (N2 re-scope 4).

**Phase gate that enforces it.** 92-U1 (header parse + fixture matrix per
missing-field case) → 92-U2 (sidecar stored, recall carries class) → 92-U3
(drift finding → brief surface) → 93-U3 (every brief carries
generated-at/graph-as-of/lag; steering labels/withholds above threshold) →
98-U3 (every brief opens with drift counts + last reconcile + lag; section
never silently absent; seeded drift appears then clears). L0-1 requires SLO
values from discuss, no invented numbers.

**Required failure-mode proof — MCP-down fail-open.** Stop the MCP plane and
request a brief: the brief still serves (200 / `complete|degraded`) with
headers `unknown`, drift section `not yet checked`, recall lines untagged —
never an error, never a confident-clean rendering. Receipt recorded in 99-U2
VERIFICATION.md (command + exit code + header capture).

---

## R2 — Alert storms (HIGH)

**Risk.** Freshness/drift alerting becomes the outage: every poll re-fires,
forced-backlog alerts loop, or flapping lag re-opens one Linear issue per
minute, burying the real breach signal and training operators to ignore the
path that also carries restore-failure issues (96-U3).

**Mitigation.** SLO + alert-once on the existing path only (N2 93-U2): breach
alerts via the existing Linear-issue path, once per breach window; forced
backlog alerts exactly once; quiet period observed silent. Drift breach needs
persistence (`> 0 for > 3 polls`, N5-A4 fallback) so a single flapping sample
never fires. No new notifier, no parallel stack — `GET /slo` row judges only
(`unconfigured` while no stamped row; `null` never a breach, N3-d).

**Phase gate that enforces it.** 93-U2 acceptance: alert once per breach
window; forced-backlog exactly once; quiet period silent (VERIFICATION.md
carries the issue timestamps as counts). 93-U1 keeps instrumentation on
existing surfaces only (no second pipeline to storm from).

**Required failure-mode proof.** Drive a sustained breach fixture, then clear
it: exactly one issue per breach window exists; no duplicate issues during the
quiet period; VERIFICATION.md shows the issue count, not contents.

---

## R3 — OOM-kill limits (HIGH)

**Risk.** Memory/CPU limits set by guess (tight ≈ peak) OOM-kill prod or the
ephemeral eval stack under parallel CI / burst ingest — a weekly-OOM limit is
a scheduled outage. Conversely, headroom set by vibes wastes the RAM the
storage-consolidation eval (94) was supposed to reclaim.

**Mitigation.** Limits sized from measured 7-day peak RSS plus a
discuss-decided headroom stated as % + absolute MB per container (N4-e,
N5-A5); headroom-inclusive is the default, tight only with a recorded OOM-free
parallel soak; no guessed limits — the rerun itself records peak RSS per
store because no 7-day series exists in-repo (N4-a). Limits land on every
Substrate container including prod (N2 95-U2).

**Phase gate that enforces it.** 95-U2: memory + CPU limits everywhere incl.
prod; sizing evidence delivered; prod restarts clean under limits with health
checks passing; SUMMARY reports reclaimed RAM/disk + cold-start cost. A
weekly-OOM limit = gate failure, recorded as such.

**Required failure-mode proof — double cold-run + standby restart bound.**
Cold-host full suite green twice in a row with `docker ps` showing prod only
at idle (95-U1); demoted store (94-U3) stopped with data retained and restart
rehearsed for one full milestone before any decommission — restart time
measured and bound published in the ADR.

---

## R4 — Partial writes (HIGH)

**Risk.** A kill (or crash) mid-write leaves half a row: sidecar without
manifest, provenance columns without checksum, correlation-id stored but row
not committed — the next reader then serves R1 (confident-wrong) from a
torn state. Adjacent danger: touching the ledger write path shared with
phase-73 tamper-evidence (N2 re-scope 4).

**Mitigation.** Sidecar rides the existing fail-closed row write in the same
row write — no extra phase, no second commit (N3-b); ingest refusals still
refuse whole (`REFUSAL_REASONS` / `GATE_REASONS` closed vocabularies
untouched, N3-a); 98-U1 scoped to additive nullable columns only, zero
chain/hash changes; reads of a torn sidecar degrade to tag-omitted, line
stays (same discipline as `stripBadRecallEnvelope`, N3-d).

**Phase gate that enforces it.** 92-U2 (sidecar write atomicity rides the row
write; migration contract-tested on frozen digests) + 98-U1 (nullable-only
review: any chain/hash diff fails the unit) + 99-U2 failure receipt below.

**Required failure-mode proof — kill-during-write fail-closed.** Kill the
writer mid-ingest (fixture corpus, accelerated clock): no partial state is
readable — the document is either fully ingested with sidecar or refused as
before, verified by recompute-and-compare showing zero `digest-mismatch`
attributable to the kill. Receipt in 99-U2 VERIFICATION.md.

---

## R5 — Backup as secret store / credential exfil (HIGH)

**Risk.** The off-box backup concentrates every store (index graph, ledger
events, Hindsight banks, docs state) into one artifact; if connection URLs,
keys, or quarantine/review text ride along, the backup becomes the credential
store and a single host compromise (owner SSH host) exfiltrates everything.
Second-order: argv-visible secrets (`ps`) and content-bearing findings
leaking through the drill receipts.

**Mitigation.** Secrets-by-reference, settled: connection URLs and keys travel
as env names (`SUBSTRATE_PG_URL`, `GREPTIME_*`, `HINDSIGHT_API_KEY`, …),
prefer env form over argv because arguments are visible in `ps` (N4-g);
quarantine/review text and lease/idempotency tokens withheld by design
(`[withheld by index-archive]`, NULL lease restore — counts/digests only,
never contents, never paths); live-session authority excluded from the
logical archive, covered only by native base backup + WAL/PITR (N4-g table);
drill receipts carry backup id / duration / smoke results / ledger continuity
— counts and digests, never row contents (redaction allowlist).

**Phase gate that enforces it.** 96-U1 (per-store inventory naming what the
backup covers and what it must not: `blob-store.ts` / `blob-store-s3.ts` /
`restore.md` runbook; "backups never become a secret store" in acceptance) →
96-U2 (nightly encrypted job; nothing runs until HITL destination/key/retention
answers land in PLAN.md). VERIFICATION greps the archive + receipts for
secret shapes (shared `redact`, never a second detector per the lock).

**Required failure-mode proof — sabotage-backup red.** Truncated/corrupted
artifact copy (96-U3 sabotage variant) is detected and reported, never greened;
failure files a Linear issue via the dispatcher path automatically. First
drill supervised in-phase; runbook matches the real drill with measured
timings. Phase never closes on an unrestored backup.

---

## R6 — Destructive overreach: teardown / demote / drill / expiry (HIGH)

**Risk.** Four different units can destroy data if their safety switch is
wrong: ephemeral-stack teardown (`down -v` equivalent) pruning prod volumes;
storage-consolidation demote deleting the losing store; restore drill writing
into prod instead of the ephemeral stack; retention sweep expiring
unabstracted or held sessions (including the 7d-vs-30d default mismatch,
N5-A7).

**Mitigation.** Teardown label-filtered strictly to harness containers; the
harness never prunes (N4-d, `rehearsal.ts` precedent); demote = stopped, data
retained, proven restart for one full milestone — no delete until the
milestone closes (N4-a/b, 94-U3); restore to scratch only, old snapshots are
the operator's to prune — code deletes no archive (N4-g,
`index-archive.md`); expiry gated on verified abstraction (lessons extracted
+ skill updates written + recall-verified) with unabstracted sessions queued
to the backlog metric, never expired; holds keyed off FSM/collector live
state (open HITL / open Linear / active loops), never raw age; unparseable
dates and unknown classes never expire; sweep needs two switches
(`SUBSTRATE_INDEX_SWEEP=apply` plus `--apply`) before a TTL row goes (N4-h);
expiry runs only after backup (depends 96) and only after one full
accelerated-clock cycle (N2 97-U3).

**Phase gate that enforces it.** 95-U1 (volumes removed, idle `docker ps`
shows prod only) + 94-U3 (standby-not-delete ADR) + 96-U3 (drill into the
Phase-95 ephemeral stack only) + 97-U2/U3 (holds survive birthday, expire
after hold clears; abstraction-disabled fixture NOT expired and present in
backlog metric). Settled 30-day default governs; 7-day text treated as stale
(N5-A7 fallback).

**Required failure-mode proof — standby restart bound.** The demoted store
restarts from retained data within the ADR-published bound after one
milestone stopped; the drill restores into ephemeral and passes fixed
known-answer recall smokes with ledger continuity; the held fixture survives
its birthday and expires only after the hold clears (all in VERIFICATION.md
with command + exit-code evidence).

---

## R7 — Disk pressure during evals (MEDIUM)

**Risk.** The storage-consolidation eval itself fills the disk: dual-store
baseline + candidate + corpus growth + retained demote-volumes + nightly
backups + test volumes co-resident, tripping the 2 GiB floor or OOMing the
host mid-measurement — invalidating the footprint leg it exists to measure.

**Mitigation.** Corpus extended only by addition, never rewritten mid-run
(94-U1); ephemeral-stack lifecycle owned by test entrypoints with
label-filtered teardown incl. volumes (N4-d); 2 GiB free-disk floor on
Docker's data root enforced before runs (`rehearsal.ts` precedent); demote
volumes kept but budgeted with cap + alert, not silent growth (N4-a/b);
cold-start accounting measured both ways (image-present vs cold pull) and
stated per run (N4-d, N5-A5).

**Phase gate that enforces it.** 94-U1 (corpus freeze + decision rule written
in PLAN.md before measuring) + 95-U1 (teardown incl. volumes verified; SUMMARY
reports reclaimed RAM/disk + cold-start seconds). Measuring first and
registering after = eval failure.

**Required failure-mode proof — double cold-run.** Cold-host full suite green
twice in a row (95-U1 acceptance) with disk-before/after published in SUMMARY;
any run started under the 2 GiB floor refuses with a named reason instead of
measuring on a full disk.

---

## R8 — Non-reproducible evals (MEDIUM)

**Risk.** The H1/H2 verdict (keep vs demote a store for a milestone) rests on
an unrepeatable measurement: unregistered X/Y, drifting k, unblinded topology
labels, or same-corpus-same-seed giving different verdicts — so a coin-flip
demote stands for a milestone, or an inconclusive is rounded up to a pass.

**Mitigation.** Pre-registration before measuring (94-U1): H1/H2 hypotheses,
metrics (recall@k, precision, p95 latency, RSS, disk), corpus, and the
decision rule (demote / keep / inconclusive-and-rerun) written in PLAN.md
first; X = 5% settled (H1), Y = 5% on p95 mirrored (H2) with absolute ms
reported alongside; k = 5 (matches CI guard) + k = 1/10 as context (N5-A3
fallback); blinded runs where the harness supports it with every unblinded
leg listed (94-U2); inconclusive triggers a bounded, pre-registered rerun —
never rounding up to a pass (N4-a/b); same corpus + seed → same verdicts
within tolerance (94-U2 acceptance).

**Phase gate that enforces it.** 94-U1 (PLAN.md pre-registration; corpus
addition-only; Dragonfly/Solana out-of-removal-scope reasons stated) → 94-U2
(blinded runs, tolerance check) → 94-U3 (decision follows the pre-registered
rule; ADR merged with full numbers table; architecture docs match the running
topology whatever the outcome).

**Required failure-mode proof.** Bounded rerun on the same corpus + seed
reproduces the verdict within tolerance; the ADR numbers table shows recall@k,
precision, p95, RSS, and disk side by side with the pre-registered rule
applied mechanically. Any wider-k rerun is itself pre-registered.

---

## R9 — Redaction leaks (MEDIUM, continuous)

**Risk.** Provenance/drift/freshness work adds new emitters (sidecar tags,
`[prov …]` recall suffixes, drift sections, brief headers, SLO rows, drill
receipts, SUMMARY censuses) and each is a new chance to emit content, a
subject, a body, a full path, or a credential — forking the single redaction
table that `docs/redaction.md` and `redact-lock.test.ts` exist to protect.
Also: truncating before redacting can cut a shape so its pattern no longer
matches and the fragment is stored (documented `redact()` ordering rule).

**Mitigation.** New code imports shared `redact`, never defines patterns
(N3 invariant 1; lock rules 1–5: no second redactor, no second marker, no
hand-rolled shape detector, injected seams stay injected); emitted values by
construction limited to ids / counts / checksums / enums / ISO instants, path
detail capped at 1–2-segment prefixes (N3-c); reason fields use the closed
reason-code enum, never free text (N3-b); redact before any cap (N3/N4-g
discipline); stored rows keep the table they were written under
(append-only, no re-redaction — `docs/redaction.md` § Before the restart).

**Phase gate that enforces it.** Every phase's L0 + unit acceptance "redaction
rules hold (no content in findings)" (92-U3), SUMMARY "counts only, no
content/secrets" (92-U4, L0-4), receipts "names tables/counts/digests only"
(96-U3, N4-g); the `redact-lock.test.ts` suite (five `[]`-offender rules) runs
on the CI gate leg and fails `bun test` on any second source. A rule cannot
land half-added (RULES entry + runtime-assembled fixture + skill entry +
detector decision, per `docs/redaction.md` § How to add a rule).

**Required failure-mode proof.** `bun test` lock suite green on the shipped
tree (offender lists `[]`), plus the planted-offender/planted-non-offender
detector proof the lock demands — a detector that silently matches nothing
fails the suite. Any new emitter ships only with its redaction fixture entry.

---

## Proof-to-risk index

| Proof | Risks covered | Owning gate |
|---|---|---|
| MCP-down fail-open (brief serves, headers `unknown`, section `not yet checked`) | R1 | 99-U2 |
| Kill-during-write fail-closed (no partial state) | R4 (protects R1) | 99-U2 |
| Sabotage-backup red (truncated copy detected, never greened; auto Linear issue) | R5 (exercises R6 drill path) | 96-U3 |
| Double cold-run (cold-host suite green twice; prod-only idle) | R3, R7 | 95-U1 |
| Standby restart bound (stopped + retained + rehearsed restart, one milestone) | R3, R6 | 94-U3 |

## Residual opens (pointers, not repeats)

Full register in `N5-AMBUGUITIES.md`. Safety-relevant reminders: A1 wire format
(do not invent; N3-a table is the assumed spec, fixtures marked `spec-assumed`);
A2 correlation-id vs swarm id confusion (never dereference, never join);
A4 SLO numbers + breach-window/quiet lengths + withhold-means-tag-only
confirmation; A6 backup hostname (U2 waits by design — no placeholder execution);
A7 7d-vs-30d (settled 30-day governs); A8 new-tool justification bar; A9 floor
method + baseline scope (measure now in 99-U1 so phases 93–98 cannot move the
floor unnoticed).
