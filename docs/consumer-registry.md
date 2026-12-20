# The subscriber registry (G6)

"Guaranteeing the telling", item 6. Off by default: `SUBSTRATE_CONSUMERS=on` registers `consumer_register`, `consumer_retire` and `consumer_list`. No migration: the registry is notes on one ledger chain, `consumer-registry`.

Every consumer of the ledger is registered to an owning programme with its purpose on record: no anonymous eaters, and the orphan class (a consumer whose owner has gone) shows up instead of hiding.

- **`consumer_register {name, programme, purpose, kinds?}`**: one `consumer.register` note (reserved: the tool is the only writer), attributed to the caller's surface. `name` is a lowercase name unique per surface; `purpose` is required (8 to 240 characters, redacted); `kinds` optionally names the event kinds it reads and is descriptive (it grants and denies nothing). The `programme` must be a registered programme board scope (`graph:<programme>`, kind `programme`, F14), and the caller its owner, a surface granted read on its board, or an operator; anyone else is refused (`consumers.not-a-participant`). Registering what is already recorded writes nothing; a change is a new note and the latest wins; a retired consumer registers again.
- **`consumer_retire {name, surface?}`**: a `consumer.retire` note. The consumer's own surface, or an operator naming `surface`; a stranger gets `not-found`. Retiring a retired consumer writes nothing. Nothing the consumer recorded is erased.
- **`consumer_list {programme?, include_retired?}`**: the registered consumers, folded in chain order (the hash chain, not the clock: two notes can share a millisecond) from the newest 500 notes (`partial: true` when that window was full). Each carries `programme_registered`; a consumer whose programme scope is no longer registered is also named under `orphans`. A ledger that cannot answer is 503, never an empty registry.

Not covered: the registry records who a consumer is and does not yet stop an unregistered surface from reading; checkpoints (G7) and lag (G17) key on the registered name, and a consumer that never registers is simply absent from them.
