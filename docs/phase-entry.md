# Memory-conditioned phase entry (J8: F31)

Substrate 40 Phase 6. At a phase seam, the brief for the node about to run, assembled from recall of similar past phases: what worked, what failed, what it cost. `SUBSTRATE_PHASE_ENTRY=on` registers `phase_entry`; off by default; no migration; needs the index.

- **`phase_entry {graph_id, node_id, limit?}`**: a similar phase is the same node in an earlier loop of the same repository, or (failing that) a node with the same step name (the part of the node id after the last `/`). The newest 100 graphs updated in the last 180 days are scanned, newest first; at most `limit` matches (default 5, max 20) come back.
- **Each match** carries its outcome (the node's state), how it matched (`same-node` or `same-step`), and the node's spend from the loop-health fold when the ledger has usage for it (`cost_usd`, `tokens`, `executions`, `reworks`, the loop's convergence). A match whose ledger cannot be read carries no spend.
- **The summary** splits `worked` (completed) from `failed` (canceled or duplicate) and gives `cost`: samples, median, mean and range over the matches that carry a spend, plus the median tokens. No spend anywhere: `cost` is null.
- **Failures**: when the failure-mode library is on (`SUBSTRATE_FAILURE_MODES`), the section is the J7 pre-flight for the node's step name: the known patterns with their counts, loops, remedies and why they matched. When it is off, `failures` is null.
- Candidates the caller is not granted (repository scope) are left out entirely, not counted. The target graph itself must be granted.

Not covered: similarity is the node id or its step name only, not the work described; spend exists only where the ledger carries usage events; the scan window is 100 graphs over 180 days; a match's state is its current index state; not exercised against a live index or ledger. The Core consumer that seeds a phase brief from this is a separate gsd-pstack PR.
