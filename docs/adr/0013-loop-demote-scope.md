# ADR 0013: Loop-workload demote scope — superseding ADR 0012 for loop workloads only

- **Status:** Proposed (PROPOSED — pending owner acceptance via HITL; never assumed)
- **Date:** 2026-12-04 (draft date; forensic snapshot as of this date)
- **Supersedes:** [ADR 0012](0012-demote-greptime-and-lightrag-to-standby.md) **for loop-workload scope only**. The non-loop (desk/substrate) scope of ADR 0012 is not rescinded by this record. A new file that says so, not an edit to ADR 0012, per `docs/adr/README.md`.
- **Tickets:** S1 1.2 + 1.3 decision package (loop demote scope + container reality). Upstream: ADR 0012 (Phase 94 H1/H2 verdicts, standby proofs). Entry gate: S1 1.1 standby-proof harness, isolated-only.
- **Deciders:** Owner (HITL acceptance gate below). This draft changes no topology.
- **Affects:** loop-firehose and loop-recall workloads only; `substrate-prod-tei`, hosted Dragonfly service (owner-choice section 3); brief/health surfacing for the store-health gate. No file is changed by this ADR.

## 0. Gate (read first)

- **No topology commit lands until the owner accepts this ADR via HITL.** Acceptance is a human decision recorded on this file (status line → Accepted); it is never assumed, never inferred from a green gate, never delegated to a lane.
- **Evidence entry gate:** the S1 1.1 standby-proof harness runs **isolated-only** — fixtures/staging stores only, never pausing the live firehose and never degrading live recall (lock q4). Its isolated measurements are the evidence this ADR's costings rest on; live proofs are HITL-required actions and are **not** performed in this lane.
- **Cost lock (q1-for-this-program — proofs then ADR):** no topology commit until owner accepts the costed ADR. The per-store options in section 1 are each costed before a single container moves.
- **Forbidden option, explicitly refused:** _code now, ADR later._ No code path, container, volume, or config changes land before acceptance; shipping implementation first and recording the decision after is refused by this record. A lane that finds itself writing the demote before this ADR is Accepted stops at this gate.

## 1. Loop scope (only)

Two workloads, and only those two:

| Workload | Today | Standby candidates |
|---|---|---|
| **loop-firehose** | sample authority is GreptimeDB `agent_events` | Greptime (ADR 0012 Stage 2, gated on a production Timescale ledger-write cutover) |
| **loop-recall** | LightRAG tandem (`SUBSTRATE_DOCS_TANDEM`: Hindsight items merged into LightRAG answers) | LightRAG (ADR 0012 Stage 1, pure topology) + tandem path |

Desk/substrate scope is out of scope here: the desk gateway's own Hindsight keys, `docs_search` production behaviour, brief-recall fan-out (already Hindsight-only), and the hourly anchor job are not rescinded or re-decided by this ADR.

### 1.1 Greptime — loop-firehose

**Option (a) — EXECUTE the demote for the loop:** firehose samples land in **bounded Timescale metric tables under ADR 0004 rules**, with **migration-contract tests** (`index-store.migrate-contract.test.ts`: idempotent steps, no drop/rename/retype/truncate, pinned digests, allowlisted tables with reason, `down`+`phase` from `FIRST_REVERSIBLE_VERSION`). Greptime stays authoritative for the ledger; the loop's sample copy becomes a queryable index over the ledger, never a second ledger authority (ADR 0004, store 1).

| | Arm (a) EXECUTE |
|---|---|
| What it costs | New bounded metric tables in Timescale; migration + contract suite (digests pinned); firehose sample writer plumbing; rehearsal per `docs/runbooks/index-migration-rehearsal.md` |
| What breaks | Nothing on day one: mirror first, then switch reads. The breakage risk is drift between sample tables and ledger (a second ledger authority would violate ADR 0004 — the contract suite is the guard) |
| What it exposes the loop to | ADR 0004 store 1 consequences: no transaction spans ledger event + Postgres row; writes must be idempotent and tolerate either side lagging; retention stays application-level (`index-sweep.ts`, dry-run unless `SUBSTRATE_INDEX_SWEEP=apply`) |
| Costed unit | One migration step + contract suite + golden read-parity re-run vs ADR 0012 H2 baseline (identical rows on all 14 sets, Timescale faster on all, pooled p95 196.1 ms vs cap) |

**Option (b) — RESCIND ADR 0012 for loop scope:** keep Greptime running for the firehose; no metric tables, no migration. Costed below against **measured standby loss**: the standby proofs measured Greptime's stop window as safe (Proof 2: no dependent failed closed; recovery ≤ ~20 s), but that safety applied to desk/substrate consumers whose read path already had a Timescale twin. The loop-firehose sample reader has no twin today — rescinding keeps the loop coupled to a standby candidate whose live container state is degraded adhoc (forensic snapshot, section 2: Greptime Up at snapshot time, but LightRAG Exited(137) for 4 days shows restart-looping is already the estate's failure mode). Rescinding does not cost a migration; it costs continued exposure to a container nobody owns a green proof for on the loop path.

| | Arm (b) RESCIND |
|---|---|
| What it costs | $0 engineering. Keeps the standby question open by indefinite deferral |
| What breaks | Nothing now; the breakage is deferred to the next restart-loop or OOM on `substrate-prod-greptime`, on the loop's critical path |
| What it exposes the loop to | The measured standby loss itself: loop firehose has no Timescale twin, so a stop/restart loses samples with no identical-row fallback proven for it |
| Costed unit | Standby-loss delta: unproven sample continuity vs arm (a)'s proven identical rows, faster on all sets |

### 1.2 LightRAG — loop-recall

**Option (a) — EXECUTE the demote for the loop:** loop-recall goes **Hindsight-only; the tandem path is removed** for the loop (`SUBSTRATE_DOCS_TANDEM` loop scope off, LightRAG primary retired). Recall parity is re-proven by **golden-set re-run vs the 93-query baseline** (ADR 0012 H1: lightrag recall@5 1.000, hindsight 1.000, dual 1.000; deltas 0.000 / 0.000, within tolerance 0.02 recall, 0.03 MRR). The re-run is the acceptance measurement, not the ADR text.

| | Arm (a) EXECUTE |
|---|---|
| What it costs | Tandem-path removal for loop scope (code + contract fixture); 93-query golden-set re-run in the isolated harness; `docs_search` degraded-shape watch (`lightrag circuit open` fail-open already proven in ADR 0012 Proof 1) |
| What breaks | LightRAG-primary answers on the loop path end; loop answers become Hindsight recall answers. Vector/graph modes (already gated on an owner LLM decision, naive mode today) are not migrated — they are forfeited on this scope |
| What it exposes the loop to | ADR 0004 store 4 consequences: Hindsight is derived memory, never the store of a claim; loop recall inherits the ceiling caveat (fixture corpus at ceiling, embedding-level differences out of the instrument's resolving power — one-milestone observation is the production backstop) |
| Costed unit | Golden-set deltas vs baseline (recall@5 ≤ 5% and MRR ≤ 0.03 remain the HOLDS rule); one milestone of `docs_search` degraded-rate observation |

**Option (b) — RESCIND ADR 0012 for loop scope:** keep LightRAG + tandem running for the loop. Costed against **measured standby loss**: ADR 0012 Proof 1 measured LightRAG's stop window as safe *for desk/substrate consumers* (Hindsight recall served, `docs_search` failed open). For the loop, the tandem path is the primary the Hindsight add-on merges into — removing it is exactly arm (a). Rescinding keeps the loop on a container that has been **Exited(137) for 4 days** at snapshot time (section 2): the standby loss is not theoretical; the tandem primary is already down on this estate, and the loop still pays its compose/wiring complexity.

| | Arm (b) RESCIND |
|---|---|
| What it costs | $0 engineering, plus ongoing compose/wiring for a container already dead 4 days |
| What breaks | Tandem answers on the loop path are already broken in the live estate; rescinding formalises dependence on a dead primary |
| What it exposes the loop to | Hindsight-only recall *de facto* (no tandem merge possible while the primary is Exited), without arm (a)'s re-run proof, golden-set deltas, or removal of the dead path |
| Costed unit | Standby-loss delta: de-facto Hindsight-only with no 93-query re-run evidence and a dead primary still wired |

## 2. Live forensic snapshot (as of 2026-12-04)

Snapshot read from the live estate at draft time. Container states are `docker ps`-observed facts on this host; volumes, configs, and tokens were not touched to produce them.

| Container | State at snapshot | Note |
|---|---|---|
| `substrate-prod-lightrag` | Exited (137), 4 days | SIGKILL-class exit (128+9); standby candidate already down — matches ADR 0012 Stage 1 intent but not by a controlled stop |
| `substrate-prod-tei` | Restarting (137) — OOM loop | Repeated OOM-killer restarts; see section 3, the number explained |
| `substrate-prod-dragonfly` | Restarting (1) | Hosted Dragonfly service; see section 3 — production does not use it |
| Hindsight | Up, 11h | Recall plane healthy |
| Greptime | Up, 11h | Ledger readable |
| pg (Timescale index) | Up, 11h | Index + memory tables healthy |

Read: the standby question is no longer "would limits hold?" — restart-looping and 4-day-dead containers are the measured estate. That is the standby loss sections 1.1(b) and 1.2(b) cite.

## 3. 1.3 container reality

**TEI OOM loop — explain-the-number, not just the code.** 137 = 128 + 9 (SIGKILL): the OOM-killer terminates the container, whose supervisor restarts it, which OOMs again — a loop. `bge-small` (BAAI/bge-small-en-v1.5, 384 dims) is a small model; corpus-vs-memory sizing says its resident set is in the hundreds-of-MB class (weights ~ a few hundred MB in fp32 — verify against the deployed image at proof time), while the request path caps at `SUBSTRATE_TEI_BATCH=32` texts and the emb cache is sized independently (loopback Redis, 256 MB `volatile-lru`, ~2 KB per 384-dim vector ≈ 100 000 entries, `docs/embedding-fabric.md`). The loop therefore means the **container memory limit sits below model residency + batch peak**, not that the corpus outgrew memory. The measured limit value and the corpus-vs-memory sizing note are to be filled from the isolated harness (S1 1.1) and the live `docker inspect` read at proof time — UNVERIFIED in this lane, deliberately not guessed here. Fix shape (owner choice): raise the TEI memory limit above peak residency, or pin a smaller runtime/batching budget; the lane records the sizing, the owner picks the number.

**Hosted Dragonfly — decommission-vs-fix is the owner's choice.** Production traffic uses **loopback Redis** on the VPS after a measured 180–310 ms tailnet RTT made the Railway hop unusable (`docs/data-planes.md`, Current wiring; the 250 ms command budgets are sized for the loopback hop). The hosted Dragonfly service is idle and unused by production; it is Restarting(1) at snapshot time. Decommission lands a docs + compose update stating "production cache is loopback Redis; hosted Dragonfly retired"; fix lands a restarted service still unused by production. Either path is owner-gated; this ADR makes no container change. If decommissioned, the compose + docs note is part of that change, not of this draft.

**Store-health gate joins the brief/health surface.** The demote/standby state of every store becomes a first-class health signal: `/healthz` plane rows (existing `lightrag`/`greptime`/`hindsight`/`index`/`cache` + fabric `tei`, `dragonfly`) surface standby-vs-active per store, and the brief degrades visibly (`degraded:true` with reason, e.g. `lightrag circuit open`) instead of silently. The gate joins the brief/health surface rather than inventing a new one: one health predicate shared by `/healthz`, `fabric_status`, and the brief's degraded banner — no separate dashboard, no separate check.

## 4. What this ADR deliberately refuses

- No container stopped, removed, reconfigured, or re-limited by this record; every container is in its snapshot state at acceptance-time draft.
- No production read/write path switched (`SUBSTRATE_LEDGER_SOURCE`, `SUBSTRATE_DOCS_BACKEND`, `SUBSTRATE_DOCS_TANDEM` unchanged for the loop until owner acceptance).
- No volume deleted, no data migrated, no token rotated.
- No live standby proof performed: proofs are HITL-required, isolated-only via S1 1.1, and are evidence for a future execution ADR, not for this draft.
- No quorum of gates substitutes for owner acceptance: a green contract check, golden-set re-run, or fitness verdict is not the HITL decision.

## 5. Cost summary for the owner decision

| Decision | First cost | Steady exposure |
|---|---|---|
| Greptime (a) EXECUTE | Bounded Timescale metric tables + migration-contract suite + read-parity re-run | Proven identical rows; capped p95; loop decoupled from standby candidate |
| Greptime (b) RESCIND | $0; deferral | Loop keeps an unproven coupling to a restart-looping estate |
| LightRAG (a) EXECUTE | Tandem removal (loop scope) + 93-query re-run + one milestone observation | Hindsight-only recall with measured deltas; dead primary removed from wiring |
| LightRAG (b) RESCIND | $0; deferral | De-facto Hindsight-only on a dead primary, without re-run evidence |
| TEI sizing | Limit raise or batch pin (owner-picked, measured at proof time) | OOM loop closed at the number, not the symptom |
| Dragonfly hosted | Owner choice: decommission or fix; docs+compose note if decommissioned | Loopback Redis already carries production; hosted service costs decision, not traffic |
| Store-health gate | One shared health predicate across `/healthz`, `fabric_status`, brief | Standby state visible everywhere a human already looks |

## References

- ADR 0012 (H1/H2 numbers, standby proofs, consumer inventory) — rescinded for loop scope by section 1, and only there
- ADR 0004 (store roles; Timescale metric tables under contract-tested migrations)
- `docs/data-planes.md` (wiring truth; loopback Redis note; health/fabric surface)
- `docs/embedding-fabric.md` (TEI client bounds, emb-cache sizing)
- `evidence/report.json`, `evidence/dual/`, `evidence/timescale/` (ADR 0012 H2 baseline)
- Isolated evidence harness: S1 1.1 (entry gate, section 0)
