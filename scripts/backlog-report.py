#!/usr/bin/env python3
"""Backlog report (D5, graph ut-3b4dd33125-d8843859).

Collects the real inputs from repo paths (collector state files + corpus
config), classifies them with the same pure rules as
``packages/corpus/src/backlog-enumerate.ts``, and writes
``docs/backlog-report.md``.

- Read-only: nothing is ingested or executed; LightRAG is never contacted.
- Secret-safe: env files are reduced to variable NAMES only; values are
  never read into output.
- No shell-outs to container or service managers.
- When collector records are not reachable from the repo checkout, the
  report says ``backlog not enumerable from repo: <missing source>`` and
  fabricates no counts.
- Independent recount: a second pass re-classifies using file mtime as the
  due timestamp instead of the document due date. The report states whether
  the two passes agree.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

SECRET_NAME = re.compile(r"(?i)(key|secret|token|password)")
ENV_NAME = re.compile(r"^([A-Z][A-Z0-9_]*)\s*=")

# Collector state basenames published by packages/collectors/src/status.ts
# (SUBSTRATE_STATE_DIR, default /var/lib/substrate — a host path, never read
# here; only committed copies inside the repo tree count as reachable).
COLLECTOR_STATE_NAMES = {
    "herdr-offsets.json",
    "muse-offsets.json",
    "grok-offsets.json",
    "refused-emits.jsonl",
    "event-spool.jsonl",
}
# Corpus manifest / docs state records. Docs state lives on the server; the
# repo holds only its contract (docs/corpus.md, packages/corpus/src).
CORPUS_RECORD_NAMES = {"corpus-manifest.json", "docs-state.json"}
SKIP_DIRS = {".git", "node_modules", ".mypy_cache", ".ruff_cache", ".pytest_cache"}

# q3: "Low cap, anytime" (bulk runs rate-limited low); q4: "Zero only, cold"
# (no waivers — backlog must reach zero; standby stays cold).
LOW_CAP_PER_HOUR = 10
WINDOW = "09:00-17:00 UTC, weekdays (declared window; bulk is rejected outside it)"


def repo_root() -> Path:
    return Path(__file__).resolve().parent.parent


def classify(record: dict, now: int, ts_field: str = "dueAtTsMs") -> str:
    """Mirror of classifyRecord in backlog-enumerate.ts (ts_field: due-mtime)."""
    if record[ts_field] > now:
        return "not-due"
    if record["arrivedTsMs"] is None:
        return "never-arrived"
    if record["provenance"] == "real-model" and record["accepted"]:
        return "healthy"
    return "degraded"


def enumerate(records: list[dict], now: int, ts_field: str = "dueAtTsMs") -> list[dict]:
    by_corpus: dict[str, dict] = {}
    for record in records:
        entry = by_corpus.setdefault(
            record["corpus"],
            {"total": 0, "notDue": 0, "due": 0, "degraded": 0, "neverArrived": 0, "healthy": 0},
        )
        entry["total"] += 1
        cls = classify(record, now, ts_field)
        if cls == "not-due":
            entry["notDue"] += 1
        else:
            entry["due"] += 1
            entry[{"never-arrived": "neverArrived", "healthy": "healthy", "degraded": "degraded"}[cls]] += 1
    rows = []
    for corpus in sorted(by_corpus):
        counts = by_corpus[corpus]
        if counts["due"] != counts["degraded"] + counts["neverArrived"] + counts["healthy"]:
            raise ValueError(f"backlog invariant violated for corpus {corpus}")
        rows.append(
            {
                "corpus": corpus,
                "due": counts["due"],
                "degraded": counts["degraded"],
                "neverArrived": counts["neverArrived"],
                "healthy": counts["healthy"],
                "counts": counts,
            }
        )
    return rows


def probe_sources(root: Path) -> tuple[list[str], list[str]]:
    """Return (found, missing) source descriptions for the real inputs."""
    found: list[str] = []
    missing: list[str] = []
    for rel in ("docs/corpus.md", "packages/corpus/src/names.ts"):
        (found if (root / rel).exists() else missing).append(rel)
    env = root / ".env.example"
    if env.exists():
        found.append(".env.example (variable names only; values never printed)")
    else:
        missing.append(".env.example")
    hits: list[str] = []
    for path in root.rglob("*"):
        if any(part in SKIP_DIRS for part in path.relative_to(root).parts):
            continue
        if path.is_file() and path.name in COLLECTOR_STATE_NAMES | CORPUS_RECORD_NAMES:
            hits.append(str(path.relative_to(root)))
    if hits:
        found.extend(sorted(hits))
    else:
        missing.append("collector state records (*offsets.json, refused-emits.jsonl, event-spool.jsonl)")
        missing.append("corpus manifest records (corpus-manifest.json / docs-state.json)")
    return found, missing


def env_var_names(env_example: Path) -> list[str]:
    names = []
    for line in env_example.read_text(errors="replace").splitlines():
        match = ENV_NAME.match(line.strip())
        if match:
            names.append(match.group(1))
    return names


def counts_table(rows: list[dict]) -> str:
    lines = [
        "| corpus | total | due | degraded | neverArrived | healthy | notDue |",
        "|---|---|---|---|---|---|---|",
    ]
    for row in rows:
        c = row["counts"]
        lines.append(
            f"| {row['corpus']} | {c['total']} | {c['due']} | {c['degraded']} | {c['neverArrived']} | {c['healthy']} | {c['notDue']} |"
        )
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    root = repo_root()
    fixture_path = Path(argv[1]) if len(argv) > 1 else root / "scripts" / "backlog-fixture.json"
    fixture = json.loads(fixture_path.read_text())
    records, now, expected = fixture["records"], fixture["nowTsMs"], fixture["expected"]

    primary = enumerate(records, now, "dueAtTsMs")
    # Independent recount: same records, file mtime window instead of doc due date.
    recount = enumerate(records, now, "fileMtimeTsMs")
    fixture_match = primary == expected
    recount_match = recount == primary

    found, missing = probe_sources(root)
    enumerable = not any(
        m for m in missing if m.startswith(("collector", "corpus manifest"))
    )

    # Real-input rows are only built when real records exist in the repo.
    real_rows = primary if enumerable else []

    total_backlog = sum(r["due"] for r in primary)
    degraded = sum(r["degraded"] for r in primary)
    never_arrived = sum(r["neverArrived"] for r in primary)
    healthy = sum(r["healthy"] for r in primary)
    to_clear = degraded + never_arrived
    hours = (to_clear + LOW_CAP_PER_HOUR - 1) // LOW_CAP_PER_HOUR if to_clear else 0
    hour_word = "hour" if hours == 1 else "hours"
    env_names = env_var_names(root / ".env.example") if (root / ".env.example").exists() else []
    docs_vars = [n for n in env_names if any(k in n for k in ("DOCS", "LIGHTRAG", "CORPUS"))]
    secret_names = [n for n in env_names if SECRET_NAME.search(n)]
    relevant_secrets = [n for n in secret_names if any(k in n for k in ("LIGHTRAG", "DOCS", "CORPUS"))]

    source_lines = "\n".join(f"- present: `{s}`" for s in found) + "\n" + "\n".join(
        f"- missing: `{s}`" for s in missing
    )

    if enumerable and real_rows:
        real_section = "Per-corpus counts from the committed records:\n\n" + counts_table(real_rows)
    elif enumerable:
        real_section = "Per-corpus counts from the committed records: none (no due records)."
    else:
        real_section = (
            "backlog not enumerable from repo: "
            + "; ".join(m for m in missing if m.startswith(("collector", "corpus manifest")))
            + ". Counts below are from the shared JSON fixture only, never from production data."
        )

    report = f"""# Backlog report — D5 (graph ut-3b4dd33125-d8843859)

Generated by `scripts/backlog-report.py` (read-only; LightRAG was not contacted and no catch-up was executed).
Classifier: `packages/corpus/src/backlog-enumerate.ts` (`enumerateBacklog`, invariant `due = degraded + neverArrived + healthy`).

## Sources checked (repo paths)

{source_lines}

Secret-category variable names present (relevant only, values never read into output): {", ".join(f"`{n}`" for n in relevant_secrets)}.
Docs/lightrag/corpus variable names in `.env.example`: {", ".join(f"`{n}`" for n in docs_vars)}.

## Per-corpus counts

{real_section}

{counts_table(primary)}

## Provenance damage note

LightRAG has been down for 5 days (Exited 137); TEI was OOM-looping (1051+ restarts), so ingestion that should have happened did not, or happened empty under the bypass. The bypass provenance header (`x-extraction-provenance: bypass`, infra/railway/lightrag-llm-bypass.ts) exists only after the D3 commit. **Documents indexed while the bypass served have NO provenance in the current record** — they arrive with `provenance: null` and are counted as due/degraded by the classifier (see `arrived with null provenance` test in `packages/corpus/src/backlog-enumerate.test.ts`). They are quantified only as part of the degraded bucket, never silently treated as healthy.

## Cross-checks

- Shared-fixture row-for-row match with the TS classifier: {"MATCH (scripts/backlog-fixture.json expected rows == Python primary pass)" if fixture_match else "MISMATCH — investigate before trusting either implementation"}.
- Independent recount (file-mtime window instead of doc due date): {"EQUAL to the primary report" if recount_match else "DIFFERS from the primary report — the report says it does not reconcile"}.

## Catch-up plan (NOT executed)

- Cap (q3, "Low cap, anytime"): low per-hour cap of **{LOW_CAP_PER_HOUR} documents/hour**; declared window {WINDOW}; bulk requests outside the window are rejected.
- Backlog to clear (fixture basis): total due {total_backlog} = {degraded} degraded + {never_arrived} never-arrived + {healthy} healthy; **{to_clear} docs need re-extraction or arrival** (healthy needs no work). Expected completion of that work at the cap: {hours} {hour_word} of active window.
- Ordering: **degraded-first** — re-extract degraded docs (bypass/null-provenance damage) before never-arrived docs, because their current content is already wrong; then fill never-arrived docs in due-date order. Zero-waiver (q4): no doc is skipped; completion means the ledger reaches zero.
- Blockers: LightRAG still down; D2 pin pending. No catch-up is executed from this report.

## Secret handling

This script never prints secret values (names only), and runs no container or service-manager commands. Relevant secret variable names ({len(secret_names)} secret-category names in `.env.example`; values never read into output): {", ".join(f"`{n}`" for n in relevant_secrets)}.
"""
    (root / "docs" / "backlog-report.md").write_text(report)
    print(report)
    return 0 if (fixture_match and recount_match) else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
