# The verdict provenance graph (J4: F26)

Substrate 40 Phase 6. Findings, fixes and re-reviews linked as one traversable graph across every loop and PR. `SUBSTRATE_VERDICTS=on` registers `verdict_record` and `verdict_trace`. Off by default; no migration.

- **Nodes and edges.** A review's *finding* (ref, severity, summary), a *fix* that answers findings (`fixes`, optional commit sha or url) and a *re-review* that judges them (`of`, outcome `resolved`, `unresolved` or `dismissed`). A fix has a `fixes` edge to each finding it answers; a re-review a `reviews` edge to each it judges. Any node may carry a `graph_id` and a `pr_url`, which is how the graph crosses loops and PRs.
- **One chain.** Each record is one reserved `verdict.record` note on the single chain `verdict-provenance`, attributed to the surface that recorded it; the graph is the fold of the chain in chain order (chained, kept with the ledger, one bounded read of at most 2,500 records).
- **Derived status, never stored.** A finding is `open` (no fix), `fixed` (a fix and no verdict on it), `verified` (re-reviewed and resolved), `reopened` (re-reviewed unresolved, until the next fix) or `dismissed`.
- **Integrity.** A fix and a re-review must name findings that exist; `resolved` and `unresolved` need a fix awaiting a verdict; a ref cannot be two kinds; recording the same ref again is a no-op. The fold re-checks every rule in the order the notes arrived, so a forged or racing note cannot corrupt the graph.
- **`verdict_trace {ref | graph_id | pr_url}`** returns the connected component (capped at 200 nodes, `truncated` says so): nodes, edges, each finding's status and a summary (counts by status, the loops and PRs it crosses, the open critical or high blockers).
- **Scope.** A node naming a graph or a PR needs that repository granted to record it; a trace leaves out nodes of a repository the caller is not granted (counted in `hidden`) and does not bridge through them. A node naming neither is visible to any authenticated surface.

Not covered: nothing detects a finding on its own (the review gate records it); no automatic link from a commit to a fix; a ledger of more than 2,500 verdict records is refused, not truncated; not exercised against a live ledger.
