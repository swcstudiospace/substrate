# Programme blackboards (F2)

Substrate 40, SPE-51528. A shared, ephemeral working board for a programme's agents, distilled into durable memory when the programme closes. Off by default; no Postgres migration.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_BLACKBOARD` | off | `shadow`: posts and reads work; `blackboard_close` plans the promotion and writes nothing. `enforce`: close promotes and marks the board closed. Off: all three tools answer `blackboard-disabled`. |

## A board is a registered scope

A board is not a new store. It is the F14 memory scope `graph:<programme>`, registered by an operator with kind `programme` in `SUBSTRATE_MEMORY_SCOPE_REGISTRY` (`{"graph:prog-7": {"kind": "programme", "owner": "omp"}}`), so who may post and read is the registry's owner rule and F14 grants (`memory_scope_grant`). A scope that is not registered as a `programme` is `not-found`. The programme's graph must be registered (`graph_register`): entries are `ttl: graph`, so they live as long as that graph and are hidden when it goes terminal.

## Tools

- `blackboard_post { board, kind, text, subject?, expected_version?, idempotency_key? }`: a governed memory write at the board, forced to `ttl: graph`, attributed to the authenticated caller. Kinds: `decision`, `fact`, `warning`, `todo`. A closed board takes no more posts.
- `blackboard_read { board, limit? }`: the board's entries in force, newest first, each with writer, actor, session, source event, version and time, and whether the board is closed.
- `blackboard_close { board, destination, dry_run? }`: owner or operator only. Promotes the newest entry of each (kind, subject), and every subject-less entry, to `destination` (a `repo:` or `agent:` scope the caller may write) as `ttl: permanent`, under the subject `bb:<programme>:<subject>`, each with a footer naming its source entry and writer and an idempotency key `blackboard:<board>:<entry id>`, so a re-run writes nothing twice. No model and no summary: what was written is what is kept. Todos do not outlive the board. The board is marked closed (a `blackboard:closed` entry and a `blackboard.closed` ledger note) only when every promotion landed; a partial run leaves it open and a re-run completes it. `dry_run` and shadow mode report the plan and what would be left behind.

## Core dependency

Close-out must happen before the programme's graph goes terminal; afterwards the `ttl: graph` entries are hidden and there is nothing to promote. Core's programme/graph finish must call `blackboard_close` first.
