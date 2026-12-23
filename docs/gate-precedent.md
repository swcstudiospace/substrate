# Gates as fabric objects: precedent (J5: F30)

Substrate 40 Phase 6. The HITL decisions already issued and ruled on the HTIL bus, kept as precedent that a future loop consults before it asks again. `SUBSTRATE_GATE_PRECEDENT=on` registers `gate_precedent` and `gate_precedent_record`. Off by default; no migration. Needs the index (`SUBSTRATE_PG_URL`), where the bus lives.

The bus already records every question and its ruling: an answered question is a decision with an asker, a ruling, a ruler and a time, keyed by its shape fingerprint (normalised header, question and option labels). This turns those rulings into precedent.

- **`gate_precedent {header?, question, options?}`** finds the answered questions of the same shape (`exact`) or of a similar wording (`similar`: Jaccard over five-character word stems of the content words, at least 0.6), each with its rulings (newest first, at most five: who, when, project, graph), `count`, `agreement` (the share giving the top answer), `latest_at` and `applicable` (the top answer is one of the options the new question offers).
- **Confidence is strict.** A match is `binding` only when the shape is identical, it has been ruled at least twice, every ruling agrees, the latest is within 180 days and it is applicable; anything weaker is `advisory`. `recommendation` is `answer-from-precedent` only when a binding match exists, else `ask`.
- **The substrate never answers a question.** It reports precedent; the runner decides. An open question is never precedent.
- **`gate_precedent_record {graph_id, node_id?, from[], applied, answer?}`** records that a loop applied (`applied: true`) or consulted and set aside (`false`) a precedent: one reserved `gate.precedent.applied` note on `gate-precedent:<graph>` naming the answered questions relied on, so a ruling's reach is auditable. Every cited id must be an answered question the caller may see; otherwise `not-found` and nothing is written.
- **Scope.** Under repository scope only rulings of a graph whose repository the caller is granted are considered (a graph that cannot be resolved is hidden).

Not covered: no weighting by who ruled (an operator and a routed surface count the same; `answered_by` is returned so a consumer can); stemming is crude on purpose (similar matches are advisory); the bus's table is read whole (answered questions only, in memory), fine at HITL volumes; not exercised against a live Postgres.
