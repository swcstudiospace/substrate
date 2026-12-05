# ADR 0014: LightRAG working-state evidence for ADR 0013's keep/demote arm

- **Status:** Proposed (evidence note — pending owner acceptance via HITL; never assumed)
- **Date:** 2026-12-05
- **Program:** Focused Program D1–D7 on agent-substrate. Graph task: **ut-3b4dd33125-d8843859**.
- **Related:** [ADR 0012](0012-demote-greptime-and-lightrag-to-standby.md) (Accepted; Phase 94 H1/H2 verdicts, standby proofs) and [ADR 0013](0013-loop-demote-scope.md) (Proposed; loop-workload demote scope, superseding ADR 0012 for loop workloads only). This note is a new file that says so, per `docs/adr/README.md` — it is not an edit to ADR 0012 or ADR 0013.
- **Tickets:** D1 (TEI live + soak), D2 (LightRAG model-vote harness), D3 (bridge rewrite), D4 (standby parity), D5 (backlog — pending), D6 (bridge budget), D7 (this note).

> **This note does NOT decide ADR 0013.** It collects the working-state evidence ADR 0013's keep-vs-demote arms (options 1.2(a) EXECUTE and 1.2(b) RESCIND) rest on, current as of 2026-12-05. The decision itself remains the owner's HITL acceptance on ADR 0013's file. Nothing here lands a topology commit.

## 0. Live working state (as of 2026-12-05)

| Container | State | Source |
|---|---|---|
| `substrate-prod-lightrag` | Exited (137), 5 days | Host observation 2026-12-05 (extended from the 4-day ADR 0013 §2 snapshot 2026-12-04; pending a refreshed committed snapshot — see §4) |
| `substrate-prod-tei` | Running after the limit raise (§1) | `docker inspect` via operator measurement, transcribed in `docs/runbooks/embedding-plane.md` |
| `substrate-prod-greptime` | Up | `docs/adr/0013-loop-demote-scope.md` §2 (no re-snapshot in this lane) |
| Hindsight / pg (Timescale) | Up | `docs/adr/0013-loop-demote-scope.md` §2 (no re-snapshot in this lane) |

Read: LightRAG's tandem primary is already down on this estate, so the loop is de facto Hindsight-only without arm (a)'s proof. That is the standby loss ADR 0013 §1.2(b) costs.

## 1. TEI before/after (D1)

Source: `docs/runbooks/embedding-plane.md` (measurement transcript) and `infra/vps/substrate-prod-tei.service` (pinned live limits).

| Measure | Before | After | Source |
|---|---|---|---|
| Memory limit | 268435456 B (256MiB) | 671088640 B (640MiB) | `docs/runbooks/embedding-plane.md` §Before/after; `infra/vps/substrate-prod-tei.service` (`--memory 671088640`) |
| Memory-swap limit | 268435456 B (256MiB) | 1342177280 B (1280MiB) | `docs/runbooks/embedding-plane.md` §Before/after; `infra/vps/substrate-prod-tei.service` (`--memory-swap 1342177280`) |
| RestartCount | 1557 | 0 | `docs/runbooks/embedding-plane.md` §Before/after |
| OOMKilled / state | true / Restarting (137) | false / running, healthz OK | `docs/runbooks/embedding-plane.md` §Before/after |
| Probe dimension | — | 384 | `docs/runbooks/embedding-plane.md` §Before/after |
| Measured peak (8-parallel, batch-32) | — | 494784512B (472MiB) | `docs/runbooks/embedding-plane.md` §How the limits were chosen |
| Probe latency (batch-32) | — | p50 260ms, p95 500ms | `docs/runbooks/embedding-plane.md` §Probe latency |
| Load footprint (`/info`) | — | max_client_batch_size=32, max_batch_requests=8, max_concurrent_requests=512 | `docs/runbooks/embedding-plane.md` §Load footprint (upstream TEI `cpu-latest` 1.9.4 `/info`) |

Headroom rule: measured 24h soak max × 1.3, ceiling 640MiB (q1: 24h soak). 494784512 × 1.3 = 643,039,465.6, capped at the 640MiB ceiling (671088640 bytes); memory-swap is 2× memory (1342177280 bytes). The old 256MiB cap sat below the measured 472MiB peak, hence the OOM loop (137 = 128 + 9). Source: `docs/runbooks/embedding-plane.md` §How the limits were chosen; pinned in `infra/vps/substrate-prod-tei.service`.

The raised cap is committed in the repo only as the staged unit `infra/vps/substrate-prod-tei.service` (pinned so a daemon restart recreating the container cannot fall back to 256MiB). No live docker command was run from that file; the live raise was applied by the operator. Source: `infra/vps/substrate-prod-tei.service` header.

## 2. D2 model-vote harness state

Harness: `scripts/lightrag-model-eval.ts` (tests: `scripts/lightrag-model-eval.test.ts`). Frozen corpus: `scripts/lightrag-model-fixtures.md` (3 fixtures, 980 chars, hashes pinned there; gold in `scripts/eval-fixtures/gold.json`).

**Dry-run (gold-backed fake provider — deterministic, no network).** The fake provider returns gold verbatim for ember and drops the last relation per fixture for spark-1.3, so the vote measures a real quality difference deterministically. Source: `scripts/lightrag-model-eval.ts` `FakeProvider` docstring (lines 215–221).

- Ember (dry-run): entity F1 = 1, relation F1 = 1. Source: `scripts/lightrag-model-eval.ts` (fake provider returns gold verbatim for muse-ember-1.0).
- Spark 1.3 Contributor (dry-run): entity F1 = 1, relation F1 = 0.8. Source: `scripts/lightrag-model-eval.ts` (fake provider drops last relation per fixture for muse-spark-1.3; test `a dropped relation drops recall below 1` in `scripts/lightrag-model-eval.test.ts`).

**Live eval: pending.** The dry-run numbers above are labelled dry-run; they are not model-quality evidence. The live run is operator-only and budget-capped (6 real Muse CLI calls; contributor terms apply to spark-1.3). Exact command (from `scripts/lightrag-model-fixtures.md` §Live run):

```bash
bun scripts/lightrag-model-eval.ts --live --execute --daily-ceiling <OPERATOR_SET> --json
```

`--live` requires `--execute` (refused with exit 2 otherwise). Source: `scripts/lightrag-model-eval.ts` `LIVE_COMMAND` and `scripts/lightrag-model-fixtures.md`.

The recall part of the harness (`bun scripts/docs-eval.ts --live --json` vs the ADR-0012 93-query baseline 1.000 in `scripts/docs-eval.baseline.json`) is likewise live-or-baseline: dry-run reads the committed baseline; live records failure instead of hiding it. Source: `scripts/lightrag-model-eval.ts` `liveRecall()` / `baselineRecall()` and `scripts/lightrag-model-fixtures.md` §Recall part.

## 3. Standby parity (D4)

Report: `docs/embedding-standby-parity.md` (generated by `infra/vps/embed-standby/parity.py` against live servers, exit 0). Standby: fastembed ONNX behind an OpenAI-compatible surface (`infra/vps/embed-standby/standby.py`, interface in `infra/vps/embed-standby/README.md`).

- Verdict: **PASS** — min cosine **0.999998 ≥ 0.999** (tolerance cosine ≥ 0.999), comparable fixtures **14/15**, empty fixture both-reject (400 on both sides). Source: `docs/embedding-standby-parity.md` header.
- Model: `BAAI/bge-small-en-v1.5` (dim 384), primary `http://127.0.0.1:8080`, standby `http://127.0.0.1:18080`. Source: `docs/embedding-standby-parity.md` header.
- Swap drill (dry-run): all phases status 0 (primary-probe, standby-probe, forward flip + standby embed, backward flip + primary embed, recall spot-check). Source: `docs/embedding-standby-parity.md` §Swap drill; drill script `infra/vps/embed-standby/swap-drill.sh`.
- Standby stays **cold** in production (start only for a drill or real failover, then stop; staging may stay up). Source: `infra/vps/embed-standby/README.md` §Run.

Parity re-run: `python3 infra/vps/embed-standby/parity.py` (cosine ≥ 0.999, report to `docs/embedding-standby-parity.md`), per `infra/vps/embed-standby/README.md` §Parity and swap drill.

## 4. Loop-recall loss during the outage

**Not yet measurable — needs loop-recall export (pending D5).** No loop-recall export artifact is committed yet; the first budget week is recorded as TBD in `docs/bridge-budget.md` §First budget week ("TBD — D5 catch-up week (to confirm at export)"). The backlog remains pending D5. Source: `docs/bridge-budget.md` §First budget week; pending artifact: D5 loop-recall export.

What is known without the export: the tandem path is the LightRAG primary Hindsight merges into (`SUBSTRATE_DOCS_TANDEM`, `docs/adr/0012-demote-greptime-and-lightrag-to-standby.md` §Consumer inventory), and LightRAG has been Exited(137) since the ADR 0013 §2 snapshot, so loop answers are de facto Hindsight-only with no tandem merge possible while the primary is down (`docs/adr/0013-loop-demote-scope.md` §1.2(b)). ADR 0012's H1 baseline (93-query golden set: lightrag/hindsight/dual recall@5 1.000, MRR 1.000, deltas 0.000) remains the committed reference (`docs/adr/0012-demote-greptime-and-lightrag-to-standby.md` §H1 numbers). Source: as cited.

## 5. Bridge and budget posture (D3/D6)

- Bridge: `infra/vps/lightrag-llm-bridge/server.py` — bounded concurrency (queue 64, worker pool 2, semaphore 2), request timeout 120 s / CLI 110 s, failure taxonomy (`rate_limited` 429, `subscription_exhausted` 503, `cli_error` 502, `timeout` 504), persisted circuit breaker (300 s, degraded `<|COMPLETE|>` ingest path), provenance headers + JSONL degraded registry with drain. Source: `infra/vps/lightrag-llm-bridge/server.py` module docstring.
- Budget (D6, q3): **Low cap, anytime** — operator-set daily ceiling (0 = unbounded; negative/fractional/NaN refuse), bulk rejects outside declared windows, interactive always admits; when `extractions(day) >= ceiling` indexing pauses (`indexingPaused: true`) while `liveQueryAdmitted()` stays true. Source: `docs/bridge-budget.md` §Values to set daily.
- Standby posture (D6, q4): **Zero only, cold** — no waivers; the backlog must hit zero and standby stays cold. Source: `infra/vps/embed-standby/README.md` §Run (cold standby). Implementation: `packages/mcp-server/src/bridge-budget.ts` (suite: `bridge-budget.test.ts`).

## 6. Decision question for the owner (ADR 0013 keep/demote arm)

ADR 0013 §1.2 asks the owner to choose, for loop-recall only:

- **(a) EXECUTE the demote:** loop-recall goes Hindsight-only, the tandem path is removed for the loop, LightRAG primary retired — after a 93-query golden-set re-run vs the ADR 0012 H1 baseline (recall@5 ≤ 5% and MRR ≤ 0.03 HOLDS rule) and one milestone of `docs_search` degraded-rate observation. Costed in `docs/adr/0013-loop-demote-scope.md` §1.2 arm (a). Evidence this note adds: TEI no longer OOM-looping (§1), standby parity proven (§3), budget posture fixed (§5) — and still the loop-recall loss number is **pending D5** (§4) and the live model vote is **pending** (§2).
- **(b) RESCIND:** keep LightRAG + tandem running for the loop. Costed in `docs/adr/0013-loop-demote-scope.md` §1.2 arm (b): $0 engineering, formal dependence on a container Exited(137) for 5 days, de-facto Hindsight-only without the re-run proof.

Per-figure sources for this question:

| Figure | Source |
|---|---|
| TEI 268435456→671088640 B, RestartCount 1557→0, peak 472MiB, p50 260ms / p95 500ms, `/info` batch 32/8/512 | `docs/runbooks/embedding-plane.md`; pinned in `infra/vps/substrate-prod-tei.service` |
| Ember dry-run F1 1/1; spark dry-run 1/0.8; live pending with command | `scripts/lightrag-model-eval.ts`; `scripts/lightrag-model-fixtures.md`; `scripts/lightrag-model-eval.test.ts` |
| Standby parity PASS, min cosine 0.999998 ≥ 0.999, 14/15, empty both-reject | `docs/embedding-standby-parity.md` (via `infra/vps/embed-standby/parity.py`) |
| Loop-recall loss: not yet measurable — pending D5 | pending artifact (D5 loop-recall export); noted TBD in `docs/bridge-budget.md` |
| LightRAG Exited(137) 5 days; ADR 0012 H1 baseline 93-query 1.000 | Host observation 2026-12-05 over `docs/adr/0013-loop-demote-scope.md` §2; `docs/adr/0012-demote-greptime-and-lightrag-to-standby.md` §H1 |
| Low cap anytime (q3); zero waivers + cold standby (q4) | `docs/bridge-budget.md`; `infra/vps/embed-standby/README.md` |
| Bridge bounds / breaker / provenance | `infra/vps/lightrag-llm-bridge/server.py` |

**Question:** demote-to-standby (arm (a), execute after the re-run) or keep LightRAG + tandem (arm (b), rescind) for loop-recall — knowing the loop-recall loss number and live model vote are still pending? This note does not decide ADR 0013; the owner's HITL acceptance on `docs/adr/0013-loop-demote-scope.md` does.

## References

- ADR 0012 (H1/H2 numbers, standby proofs, consumer inventory) — the baseline this note measures against
- ADR 0013 (the decision this note informs, does not make)
- `docs/runbooks/embedding-plane.md`, `infra/vps/substrate-prod-tei.service` (TEI)
- `scripts/lightrag-model-eval.ts`, `scripts/lightrag-model-fixtures.md`, `scripts/lightrag-model-eval.test.ts` (model vote)
- `docs/embedding-standby-parity.md`, `infra/vps/embed-standby/` (standby)
- `docs/bridge-budget.md`, `infra/vps/lightrag-llm-bridge/server.py` (bridge/budget)
- Graph task ut-3b4dd33125-d8843859 (SPE-43986 forensic, SPE-43987 model/standby compare, SPE-43988 bridge/budget mechanisms, SPE-43992 waved plan)
