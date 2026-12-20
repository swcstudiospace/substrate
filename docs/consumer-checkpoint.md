# Durable consumer checkpoints (G7)

"Guaranteeing the telling", item 7. Rides on the subscriber registry (G6): `SUBSTRATE_CONSUMERS=on` also registers `consumer_checkpoint`, `consumer_resume` and `consumer_reset`. No migration: a consumer's position is notes on its own chain, `consumer-checkpoint:<surface>:<name>`.

Each consumer's last position is a row, not a habit. Resume after death is a lookup, and replay is a governed reset that the ledger records.

- **`consumer_checkpoint {name, cursor}`**: the registered, active consumer says it has taken everything up to a cursor (a `next_cursor` from `events_query`, G9). One `consumer.checkpoint` note under the consumer's own surface. The position only moves forward on the consumer's word: the same cursor writes nothing, an earlier one is refused (`checkpoint-regression`, naming the current position). An unregistered or retired consumer is refused (`consumers.not-registered`).
- **`consumer_resume {name, surface?}`**: the cursor to continue from, as `resume_with: {after, order: "asc"}` for `events_query` (`after: null` reads from the start), whether it came from a checkpoint or a reset (with who and why), and the counts. The consumer's own surface, or an operator naming `surface`; anyone else gets `not-found`. It folds the newest 200 notes of the chain in chain order; a ledger that cannot answer is 503, never a position of null.
- **`consumer_reset {surface, name, to_cursor, reason}`** (operators only): a governed replay. `to_cursor` is a cursor or null (the start); `reason` is required (at least 8 characters, redacted). One `consumer.reset` note under the operator's surface naming the consumer, on the consumer's chain. The consumer's next resume returns the new position and its next checkpoint moves on from it.
- **Forgery.** A checkpoint counts only when the note's writer is the consumer's own surface; both actions are reserved, so `events_emit` refuses them from a non-operator.

Not covered: this records a position, it does not make the consumer's processing exactly-once. A consumer that processes events and then dies before checkpointing sees them again on resume; pair it with G4's ids (and G14's acknowledgements) to recognise them.
