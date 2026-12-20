# Server-side filter lists and a keyset cursor on `events_query` (G9)

"Guaranteeing the telling", item 9. No flag and no migration: both are optional arguments, and a call that sends neither is answered exactly as before.

A consumer fetches only its own water, and tails the ledger without drinking the river.

- **Filter lists.** `kind_in`, `surface_in` and `repo_in` (1 to 12 values each) are applied inside the store as `IN (...)`, alongside the existing single-value filters. A list and the single filter of the same name together are refused (`give a filter as a single value or as a list, not both`). Members are validated against the closed `EVENT_KINDS` and `SURFACES` sets; repositories are normalised like `repo`.
- **Repository scope.** Under repository scoping a list names its repositories: each member must be granted to the caller, or the whole query is refused `repo-not-granted` with the ledger unread. A scoped query that names no repository and no list is still refused as before, and rows outside the grant are still dropped from the reply.
- **Cursor.** Every reply that returns rows carries `next_cursor`, the `<ts>|<event id>` position of the last row the store returned. Pass it as `after` and the read continues strictly after it in the read's order: `(ts, id)` is a keyset (`ts > T OR (ts = T AND id > I)` for `asc`, `<` for `desc`), so events that share a millisecond are neither repeated nor skipped. With `order: "asc"` this tails the ledger: keep the last `next_cursor`, and a later call with it returns only what arrived since. A cursor that is not one of these is refused.
- **Order caveat.** `ts` is collector-supplied, so a late collector can append an event whose `ts` is behind a consumer's cursor. The cursor is a browse position in `ts` order, not an ingest position: to follow appends exactly, use the ingest stream (`/events/stream`), and use this cursor for filtered, paged reads and for catching up from a known position.
