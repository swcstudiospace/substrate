# The contradiction court (F5, with F39 folded in)

Substrate 40, SPE-51533. Two claims that cannot both be true are filed as a case, ruled once by an operator, and the ruling is kept as precedent that later agents read before asking again. Off by default; no Postgres migration.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_MEMORY_COURT` | off | `shadow`: cases are filed, ruled and recorded; no precedent is written and search marks nothing. `enforce`: a ruling also writes the precedent decision and search marks the entries an open case names (`disputed_by`). Off: the tools answer `court-disabled`. |

## Nothing is deleted or overwritten

Filing a case does not quarantine or change anything. The standing entries stay in force; under `enforce` search results carry `disputed_by: <case id>` on an entry an open case names, so a reader knows the claim is contested. A ruling does not rewrite either claim: it is recorded as a `decision` (`court:precedent:<case id>`) at the same scope, which recall and the brief already serve.

## Cases

A case is one memory `fact` at a scope the filer may write, subject `court:case:<case id>`, versioned (compare-and-set), its text a small JSON record. The case id is derived from the scope, the claims and the question, so the same dispute filed twice is the same case. A claim is `memory:<entry id>` (an entry the filer may read: anything else is `not-found`) or `loop:<graph>#<node>=<claimed state>` (the graph's repository must be granted): loop state is a scope of the same court, so two agents' conflicting claims about one node are ruled the same way.

## Tools

- `court_file { scope, refs (2-4), question }`: any surface that may write the scope.
- `court_rule { scope, case_id, outcome, reason }`: operator-only. `outcome` is `uphold:<n>` (claim n by its position in the case's sorted claims), `merge` or `dismiss`. A second ruling is refused (`court-already-ruled`).
- `court_cases { scope, status? }`: the cases at a scope the caller may read, with claims, question, who filed and the ruling.
