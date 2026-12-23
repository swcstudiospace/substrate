# Acknowledgement written back as events (G14)

"Guaranteeing the telling", item 14. Off by default: `SUBSTRATE_EVENT_ACK=on` registers `events_ack` and `events_acks`. No migration.

"Was it acted on?" becomes a query. A consumer that took an event says what it did with it on the ledger itself.

- **`events_ack {event_id, outcome, reason?, consumer?}`**: `outcome` is `applied`, `declined` or `failed`; `declined` and `failed` need a reason (redacted, at most 240 characters). It writes one `note` (`event.ack`, a reserved action: the tool is the only writer) on the acknowledged event's own chain `ack:<event id>`, attributed to the caller's surface and chained like any event. The acknowledged event is never touched. `consumer` names which of a surface's consumers is answering (default `default`).
- **Deduplicated.** Saying again what your latest word for that event already says (same surface, consumer, outcome and reason) writes nothing and answers `deduplicated: true`. A change of mind is a new note; the latest wins.
- **`events_acks {event_id}`**: each surface and consumer at its latest word (outcome, reason, time) and the counts; `acked: false` with empty `acks` means nobody has said. It reads the newest 200 notes of the chain. A ledger that cannot answer is 503, never an empty list.
- **Gates.** The event must exist, and under repository scoping its repository must be granted to the caller; every refusal about the event (unknown, outside the grant) answers the same `not-found` and writes nothing.

Not covered: who is allowed to acknowledge a given event is not restricted beyond the repository grant; a subscriber registry that names the expected acknowledgers (G6) is a separate item, and until then "who has not answered" is not computed.
