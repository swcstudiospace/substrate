# Governed forgetting (F8)

Substrate 40, SPE-51536. An operator forgets named memory once, sees exactly what will go before it does, and gets a per-layer receipt after. Off by default; no Postgres migration.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_GOVERNED_FORGET` | off | `on` enables `memory_forget_plan` and `memory_forget_commit` (operator-only). Off answers `governed-forget-disabled` and reads and forgets nothing. |

## Tombstone only

It is a two-step wrapper around the forget primitive session rollback already uses (`memory-forget.ts`, reason `operator`). A forgotten entry keeps its row (its `superseded_by` becomes `forgotten:<forget_id>`) and the ledger keeps its events, for audit; what stops is serving (recall, briefs and searches no longer return it) and the plane's document (deleted). There is no hard delete.

## Tools

- `memory_forget_plan { entry_ids | scope + subject }`: operator-only, read-only. `entry_ids` names 1-200 entries; `scope` + `subject` names the entries in force there. Returns each entry's state (`in-force`, `already-forgotten`, `superseded`, `missing`), `will_forget`, and the `plan_digest`.
- `memory_forget_commit { entry_ids | scope + subject, plan_digest, note? }`: operator-only. Recomputes the plan; a digest that no longer matches (an entry replaced, forgotten by someone else) answers `stale-plan` (409) and forgets nothing. Otherwise it runs the primitive and returns the receipt. No entry in force answers `nothing-to-forget`.

## The receipt

Per layer: `index` (marked, already forgotten, already superseded, missing), `plane` (deleted, absent, pending, skipped) and `ledger` (the `memory.forget` note, plus a `memory.forget-governed` note carrying the plan digest and your `note`). `complete` is true only when no plane deletion is pending and the note landed; otherwise plan again by `entry_ids` and re-commit to finish exactly that (the same ids are the same forget).

The receipt also names, every time, the layers the primitive does **not** reach: derived summaries, warehouse rows, and sibling banks other than the writer's own. They are not wired to forgetting yet, so they are listed rather than implied clean.
