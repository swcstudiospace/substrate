# Insights

Crossover reports that join data Substrate already holds. Off unless `SUBSTRATE_INSIGHTS=on`: off, there are no tools, no routes and the CLI gets no data.

## Surfaces

| Surface | Use |
| --- | --- |
| MCP | `insight_list`, then `insight_run {id, args}`. Two tools for every insight. |
| REST | `GET /insights` (HTML index; JSON with `Accept: application/json`) and `GET /insights/<id>?limit=…` (JSON; HTML with `Accept: text/html`). |
| CLI | `substrate insights [id] [--repo R] [--limit N] [--surface S] [--json]` |

## Answers

`state` is `ok`, `partial` (a source was missing or cut; `reason` names it) or `unavailable` (a source the rows are built from is missing). A missing plane is never an error. Rows are bounded (default 20, at most 50; an insight that reads one ledger per loop, message or finding folds at most 15 and lesson comparison 200, answering `partial` when that cut what was asked for), text is redacted, each source read has a 5 s deadline and each run 15 s.

A caller with no surface is refused (`unauthenticated`). An insight with an operator-only source refuses a non-operator (`operator-required`). Sources are read through the same service methods as the matching tools, so repository and memory-scope grants apply; a named `repo` that is not granted is refused (`repo-not-granted`).

## Batch 1

| id | Joins | Arguments | Needs |
| --- | --- | --- | --- |
| `loop-cost-per-verdict` | loop health, loop budget, verdict graph | `repo` | surface |
| `risky-diff-failure-echo` | diff risk, failure library (matched on the gate as tool or phase) | `repo` | surface |
| `gate-precedent-slo-burn` | answered HTIL questions, recall SLO burn forecast (99 % over 30 days) | | surface |
| `handoff-latency` | handoff packets, acknowledgements, presence | `repo` | surface |
| `steering-effectiveness` | steering receipts, the target session's node events afterwards | | operator |
| `court-case-recurrence` | court cases, failure library | `scope` (default `global`) | surface |
| `htil-backlog-stall` | open HTIL questions, loop health | | surface |
| `verdict-explain-trail` | verdict graph, memory search and provenance | `ref`, `graph_id`, `pr_url`, `repo` | surface |
| `lesson-skill-candidates` | the caller's lessons, approved skills | | surface |
| `skill-roi` | approved skills, lending grants, borrowers' fixes and re-reviews | | operator |

Each source needs its own feature switched on (for example `SUBSTRATE_VERDICTS`, `SUBSTRATE_DIFF_RISK`); otherwise the insight says which one is missing.

## Adding an insight

Add it to one of `packages/mcp-server/src/insights/batch2.ts` to `batch6.ts`; the registry already imports them. An `Insight` reads only through `ctx.sources` (`insights/sources.ts`); set `requires: "operator"` when any source it reads is operator-only.
