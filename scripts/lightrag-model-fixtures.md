# LightRAG model vote — frozen fixtures (D2)

Graph task: **ut-3b4dd33125-d8843859** (SPE-43986 forensic, SPE-43987 model/standby compare, SPE-43988 bridge/budget mechanisms, SPE-43992 waved plan). This corpus backs SPE-43987's model/standby compare: Muse Ember 1.0 vs Muse Spark 1.3 Contributor over the LightRAG docs plane.

Harness: `scripts/lightrag-model-eval.ts` (tests: `scripts/lightrag-model-eval.test.ts`).
Decision note: `docs/adr/0014-lightrag-model-vote.md` is a **later lane**, not this one.

## Frozen corpus — 3 fixtures, 980 chars total (≤ 1500)

Mixed lengths, docs-plane identities, one spec card, one with a table. Frozen: do not edit without bumping hashes below and re-recording the vote.

| Fixture | Bytes | sha256 |
|---|---|---|
| `scripts/eval-fixtures/fixture-1-spec-card.txt` (spec card) | 243 | `2e80d5a63088676758a9e94ca795922ebda3a5297f5f4430e88eac40f7b6cfa4` |
| `scripts/eval-fixtures/fixture-2-table.md` (table) | 244 | `8ae6e3a17e7b708aa418769c936170f3a90306cda1fc457925e7afb05961d7cf` |
| `scripts/eval-fixtures/fixture-3-adr0012-paragraph.txt` (paragraph) | 493 | `52f4de0f8013d85ece5d7feb120d778819da78facdbc33f065fe79cb2c185136` |
| `scripts/eval-fixtures/gold.json` (operator-checked gold + aliases) | — | `032c05b11de7485ca120dfde45b649b9fd48f722d1f395cb5b3ce62afcf9d1ea` |

Verify: `sha256sum scripts/eval-fixtures/*` must match the table.

## Gold and tolerance (operator spec)

Gold lives in `scripts/eval-fixtures/gold.json`, keyed per fixture: `entities[{name,kind}]` and `relations[{from,to,kind}]` checked by operator spec. Scoring rules in the harness:

- **Normalization:** lowercase, trim, collapse internal whitespace before comparing.
- **Aliases:** `lightrag` ← "lightrag v1.5.7", "lightrag standby"; `tei` ← "substrate-prod-tei", "tei bge-small-en-v1.5", "tei-bge-small"; `dragonfly` ← "dragonfly cache"; `hindsight` ← "hindsight items"; `greptime` ← "greptime db", "greptimeDB". Aliases resolve to the canonical name before scoring.
- **Relations** score as directed triples `(from, to, kind)` under the same normalization.
- **Spurious tolerance:** up to 2 extra entities per fixture are allowed (`extra_entities_allowed: 2`); they still count against precision.
- **Pass bar:** entity and relation F1 ≥ **0.8** (`pass_f1_min`) per model, micro-averaged over all fixtures.
- **Panel law:** after /clear exactly one panel completes, its work is done. No unfinished panels may remain armed or treated as extractable. The harness calls strictly sequentially; a timed-out panel is recorded failed and nudged in `warnings`, never retried or left armed.
- **Runaway guard:** the corpus is frozen at 3 fixtures × 2 models = **6 calls maximum** (`MAX_CALLS`); the loop cannot recurse beyond it.

## Recall part

`bun scripts/docs-eval.ts --live --json` reports recall5/MRR vs the ADR-0012 baseline (**93 queries, 1.000** — `scripts/docs-eval.baseline.json`). Dry-run reads that committed baseline; live attempts the command and records failure instead of hiding it.

## Production paths (eval measures the model, not the queue)

The harness spawns the Muse CLI process itself — never through the bridge service:

- Muse Ember 1.0: `Muse exec --model muse-ember-1.0`
- Muse Spark 1.3 Contributor: `Muse exec --model muse-spark-1.3 --contributor-mode on` — both flags verified present in `muse exec --help` (installed binary `/root/.local/bin/muse`; override with `--muse-bin` / `MUSE_BIN`).

## Subscription safeguard

- `--live` requires `--execute` (refused with exit 2 otherwise).
- The TOTAL extraction ceiling is a harness flag: `--daily-ceiling N` (alias `--max-extractions`) or env `SUBSTRATE_MUSE_DAILY_CEILING`; recurring evaluations plug the ceiling in here. Cap values are operator-set.
- `packages/mcp-server/src/token-inventory.ts` registers token **names only** (docs/token-inventory.md) and carries **no numeric daily ceiling**, so the harness reads the ceiling only from the flag/env — never hardcoded bigger. When unset it caps at the 6 calls this eval needs and warns; when set low it warns and stops early. Token values are never printed; tokens are referenced by name only.
- A flag-registry row for the ceiling flag is a **follow-up for the ADR lane** (`packages/mcp-server/src/flag-registry.ts`, plane `harness`); this change adds none.
- Rate limiter: `--delay-ms` (default 5000 ms, i.e. 12 calls/min); the report carries `callsPerMinute` and real per-call latencies.

## Live run (NOT executed by D2 — operator only)

Exact command:

```bash
bun scripts/lightrag-model-eval.ts --live --execute --daily-ceiling <OPERATOR_SET> --json
```

Warning the operator must see (also emitted by the harness):

> WARNING — LIVE RUN SPENDS YOUR SUBSCRIPTION: this spawns 6 real Muse CLI calls (3 fixtures x 2 models) and bills your Muse subscription allowance/per-user usage caps.
> CONTRIBUTOR DATA-USE TERMS: Micro-Nitro / Muse-NitroContributor-tier can use prompts+completions for training — Muse Spark 1.3 Contributor includes training use. The spark-1.3 fixture prompts and completions may be used for training under those terms.
> Read the verbatim contributor terms before running --live; do not run --live on this machine unattended.

Do **not** run the live eval against Muse CLIs as part of this change — it is budget-capped and left to the orchestrator.
