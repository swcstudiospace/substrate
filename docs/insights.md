# Insights

Crossover reports that join data Substrate already holds. Off unless `SUBSTRATE_INSIGHTS=on`: off, there are no tools, no routes and the CLI gets no data.

## Surfaces

| Surface | Use |
| --- | --- |
| MCP | `insight_list`, then `insight_run {id, args}`. Two tools for every insight. |
| REST | `GET /insights` (HTML index; JSON with `Accept: application/json`) and `GET /insights/<id>?limit=…` (JSON; HTML with `Accept: text/html`). |
| CLI | `substrate insights [id] [--repo R] [--limit N] [--scope S] [--ref R] [--graph-id G] [--pr-url U] [--surface S] [--json]` |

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

## Batch 2: coordination and graph

Here and below, **required** marks an argument without which the insight answers `unavailable`, and "surface" or "operator" is the authority needed to run it. `limit` is accepted by every insight.

| id | Joins | Arguments | Needs |
| --- | --- | --- | --- |
| `handoff-latency-heatmap` | handoff packets and acknowledgements on recent graphs, by sender and receiver | `repo` | surface |
| `stale-lease-cost` | graph node leases, loop health (spend, convergence) | `repo` | surface |
| `drift-dead-letter-link` | drift findings, dead letters (matched on session id) | `repo` (**required**) | operator |
| `presence-routing-gaps` | crew phases on recent graphs, presence | `repo` | surface |
| `crew-bottleneck` | crew phases and their seams on recent graphs | `repo` | surface |
| `programme-critical-path` | programme frontier, loop health | `graph_id` (**required**; the programme id) | surface |
| `cross-repo-fanout-ledger` | cross-repository operations and their steps | | surface |
| `worktree-conflict-forecast` | live sessions' changed files, worktree registry | `repo` | surface |
| `fleet-utilisation` | live sessions, presence, ledger events | `repo` | surface |

- A lease is stale when it has lapsed, or its last heartbeat is at least two default lease TTLs old. Closed nodes are left out. The cost shown is the whole loop's, not the lease holder's.
- Routing gaps are open phases that require a capability and have no eligible surface present. A bottleneck counts the open phases downstream of a node that is not completed.
- The critical path is the longest dependency chain of unlanded programme members, counted in loops rather than time.
- A worktree conflict is a file two or more live sessions report changing: `same-worktree` when they share a checkout, else `cross-worktree`.
- `fleet-utilisation` counts events of the last 24 hours. Presence is not filtered by `repo`.

## Batch 3: memory and knowledge

| id | Joins | Arguments | Needs |
| --- | --- | --- | --- |
| `memory-freshness-by-repo` | recent memory entries, grouped by repository | `repo` | surface |
| `recall-miss-docs-gap` | corpus gaps, docs freshness | | surface |
| `doc-staleness-vs-churn` | docs freshness, `commit` events | `repo` | surface |
| `phase-retrieval-hit-rate` | graph nodes, phase history | `repo`, `graph_id` | surface |
| `planning-ledger-divergence` | drift scan (`work.unclaimed`, `lease.*`, `edge.*` findings) | `repo` (**required**), `graph_id` | surface |
| `contradiction-map` | court cases, recent memory | `scope` (default `global`) | surface |
| `forget-blast-radius` | governed forget plan (changes nothing) | `scope` (**required**), `ref` (**required**; the subject) | operator |
| `receipt-freshness-audit` | memory write receipts (anchoring, recorded entry, hash), by bank | | operator |
| `brief-composition-explain` | the sections and failed sources of a composed brief | `repo` (**required**), `graph_id` | surface |

- Memory and receipt reports fold the newest 500 entries or receipts.
- `recall-miss-docs-gap` links a question to a dataset only when the question contains every word of the dataset's name; its `diagnosis` is a heuristic.
- `doc-staleness-vs-churn` counts commits since each dataset's last ingest, for at most the 15 oldest datasets. A dataset that maps to no repository gets no count.
- `phase-retrieval-hit-rate` looks up at most 30 nodes.
- `contradiction-map` relates a memory entry in the same scope to a case when their wording overlaps (0.5 or more); it is not a judgement that they conflict.
- `brief-composition-explain` composes a brief, which is recorded like any `brief` call.

## Batch 4: operations and cost

| id | Joins | Arguments | Needs |
| --- | --- | --- | --- |
| `ledger-gap-forecast` | ledger jobs (anchor lag, uncovered hours), events since the last anchored hour | `repo` | operator |
| `outbox-vs-consumer-lag` | fabric outbox backlog, consumer lag | | operator |
| `dead-letter-root-cause` | dead letters, grouped by cause and reason | | operator |
| `plane-drift-scoreboard` | plane health, outbox backlog, uncovered anchor hours | | operator |
| `warehouse-parity` | warehouse table coverage, retention-plan census | | operator |
| `scale-suggestion-slo-evidence` | Railway scale suggestion, recall SLO burn forecast | `ref` (**required**; `<environment_id>:<service_id>`) | operator |
| `incident-timeline` | `warning` events, `slo:notify` transitions, SLO burn forecast | `repo` | surface |
| `retention-what-if` | retention plan (moves nothing) | | operator |

- The gap forecast is a label from the anchor lag (over 1 hour or unknown is lagging), uncovered hours and recent activity, not a model. `repo` narrows only the events.
- A consumer is `behind_outbox` when its lag in seconds exceeds the age of the oldest pending outbox event.
- Dead-letter reasons are grouped after ids and numbers are blanked.
- `warehouse-parity` compares only `wh_events` with the ledger census, by row count.
- The SLO beside a scale suggestion is the estate recall SLO, not that service's.
- `repo` filters the timeline's warnings only: SLO transitions carry no repository. The forecast appears in the summary.

## Batch 5: governance and platform

| id | Joins | Arguments | Needs |
| --- | --- | --- | --- |
| `audit-denial-hotspots` | repository-scope and memory-scope refusal counts | | operator |
| `token-inventory-vs-usage` | token inventory, ledger events | `repo` | operator |
| `surface-adoption-map` | ledger events, by surface | `repo` | surface |
| `collector-gap-detector` | ledger events, presence | `repo` | surface |
| `canary-trend-vs-deploy` | `docs.canary` events, `railway.deploy` events | `repo` | surface |
| `config-drift-flag-registry` | flag registry against this process's environment (set or unregistered) | | operator |
| `flag-blast-radius` | flags in the same plane, that plane's health | `ref` (**required**; a flag name or plane) | operator |

- Refusals are counted since the server started. Usage and adoption cover 30 days.
- The collector check looks back 7 days; after 24 hours without an event a present surface is `present-silent` and an absent one `quiet` (`unseen-in-window` when the event window was cut too short to tell).
- The canary report covers 90 days and counts applied deploys between consecutive reports. A fall after a deploy is an order in time, not proof the deploy caused it.

## Batch 6: the rest

| id | Joins | Arguments | Needs |
| --- | --- | --- | --- |
| `docs-golden-coverage-map` | golden questions by intent and plane, docs freshness | | operator |
| `tool-usage-vs-latency` | `tool.call` events | `repo` | surface |
| `embedding-standby-parity` | primary and standby embedding planes (state, model, dimension, errors, latency) | | operator |
| `cross-repo-compensation-outcomes` | cross-repository operations and their steps | `repo` | surface |
| `steering-outcome-comparison` | steering receipts, the target session's node events, verdict graph | | operator |
| `project-health-card` | loop observatory, drift scan, failure library, recall SLO forecast | `repo` (**required**) | surface |
| `session-replay-risk-overlay` | a session's events, failure library, diff risk | `ref` (**required**; the session id), `repo` | surface |
| `loop-budget-vs-verdict-failures` | graphs, loop budget, verdict graph | `repo` | surface |

- Docs freshness columns are filled only for the `lightrag` plane.
- Embedding vector parity is not measured at run time.
- The steering comparison counts re-reviews recorded after a message on a loop its session then worked in, grouped by how the message ended. The order in time is not proof of cause.
- On the health card the failure rows cover every granted repository and the SLO rows the whole estate.
- A replayed event is marked when its tool or phase matches a failure pattern, or its summary names a change with a failed gate in the same repository. It reads at most 200 events; past `limit`, marked events are kept first, then the newest.
- A failed review here is an `unresolved` re-review.

## Sources and windows

Each source needs its own feature switched on (for example `SUBSTRATE_VERDICTS`, `SUBSTRATE_DIFF_RISK`); otherwise the insight says which one is missing. A ledger-event read returns at most the newest 500 events in its window (`partial` when cut), and with repository scoping enforced it needs `repo`, as `events_query` does.

## Not built

No data the server can read supports these:

| Candidate | Why |
| --- | --- |
| Subgraph reuse success | `subgraph_instantiate` registers a plain graph with no link to the entry it came from; matching node names would be a guess. |
| Cache efficacy by key class | The server's hit and miss counts are totals; the per-class attribute only leaves through OTLP export, and metric history keeps `result` alone. |
| Anchor cost per event class | No anchor transaction cost is recorded (only the minimum balance constant), and anchors cover hours, not event classes. |
| Cost per memory write | No price or spend is recorded for a memory write. |
| Restore-drill timing trend | Restore drills append nothing to the ledger, and their results carry no duration. |
| Ratchet trend | `scripts/code-ratchet.baseline.json` is one snapshot; no history is kept where the server can read it. |
| Fitness exception ageing | The exceptions are undated lists inside a test file. |
| Test-skip honesty board | No test run or skip count is recorded anywhere the server reads. |
| SLO breach to owner routing | No SLO or objective has a recorded owner. |

## Adding an insight

Add it to one of `packages/mcp-server/src/insights/batch2.ts` to `batch6.ts`; the registry already imports them. An `Insight` reads only through `ctx.sources` (`insights/sources.ts`); set `requires: "operator"` when any source it reads is operator-only.
