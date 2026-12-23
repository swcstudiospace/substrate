# Versioned payload schemas for external events (G11)

"Guaranteeing the telling", item 11. `SUBSTRATE_EVENT_SCHEMA=off|shadow|enforce` (default off). No migration. `events_schemas` (a read) lists the registry whatever the mode.

A consumer that reads a `desktop.action` or `docs.sync` event relies on its payload's shape. The registry (`event-schema.ts`) turns that shape from a paragraph in `docs/event-vocabulary.md` into a contract: one zod schema and one `version` per registered `(kind, action)` pair.

| Pair | Version | Shape |
| --- | --- | --- |
| `tool.call` + `click` / `type` / `key` / `screenshot` | 1 | the desktop run event: `tool`, `run_id`, `i`, `ok`, `ms`, optional `error`, plus the action's own fields (hashes and lengths, never typed text) |
| `note` + `docs.sync` | 1 | the corpus-sync note: `runtime`, `repo`, `trigger`, `outcome`, `lag_s` and the counts |

- **Pinned.** Each schema's digest (SHA-256 of its JSON Schema and any rule a JSON Schema cannot say) is pinned to its version in `event-schema.test.ts`. Changing a shape fails the lock until the entry's `version` is bumped and the pin updated: a consumer learns of a shape change from a version, not from a parse error.
- **Only registered pairs are checked.** An event whose kind or action is not in the registry is stored as before. Adding the registry refuses nothing that was accepted.
- **Modes.** `shadow`: a mismatch writes an `event.schema.refused` warning note (outcome `stored`) and the event is stored. `enforce`: the note is written and the emit is refused (`stored: false`, error `event-schema.mismatch: <id> v<n>: <path: code>…`); in a batch the whole batch is refused. The note and the refusal carry field paths and rule codes, never a value.
- **Unregistered pairs are counted and named (Phase 1 exit gate).** Under `shadow` or `enforce` (never under `off`, which counts and notes nothing), the first emit of each unregistered `(surface, kind, action)` writes one `event.schema.unregistered` warning note (outcome `stored`); repeats only increment the in-process counter, listed top-50 by count in `events_schemas().unregistered`. An emit that cannot be named (no string `action`, an empty or over-128-char discriminant, a non-object payload) counts in a single `(unnamed)` bucket in the same list instead of vanishing. The keys are client-controlled, so at most 512 distinct named pairs are retained; emits past that count in `events_schemas().unregistered_overflow` rather than growing memory without bound. Discovery never refuses an event.
- **Where.** The same door as the secret gate (G13): external emits (`events_emit`, `events_emit_batch`, `POST /events`). The substrate's own writers are not checked.
- **Not registered on purpose.** `loop.transition` already has its own contract and refusal on the one ingest path; a second validator there could only disagree.

Start in `shadow`, read the notes, then `enforce`. Adding a pair is one entry with an `example` (the lock proves the schema accepts it) plus its pin.
