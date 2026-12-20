# Deterministic event ids (G4)

"Guaranteeing the telling", item 4. Off by default: `SUBSTRATE_EVENT_ID=deterministic` (anything else keeps the random `evt_` ids). No migration: ids keep the `evt_` + 32 hex shape.

With the flag on, `normalizeEvent` derives each id from the event instead of drawing it at random:

- **Keyed event** (an `idempotency_key` is present): the id comes from the surface, the session and the key alone. A replay of it, at any chain position and any time, names the row that already holds it. Under `SUBSTRATE_EVENT_IDEMPOTENCY` accept or enforce the replay lookup is therefore one point read by id (`eventsByIds`) instead of a scan of the payload's `_ik`. A row written before the flag has a random id, so a miss by id falls through to the key scan: a key is never taken for new just because its row is older than the flag. A lookup that fails is a refusal to store (`lookupFailed`), never a miss.
- **Unkeyed event**: the id comes from the digest of the rest of the envelope (`prev` and `ts` included, and `payload._seq` when G5 is on), the same fields the chain hashes. The same event object at the same chain position is the same id and the same hash: a parked retry, or a collector replaying with its own `ts`. A consumer can drop a redelivery by id.

What this does not do: an unkeyed event re-emitted without its original `ts` is a different event (a new time, usually a new chain position) and gets a different id. Recognising that as a duplicate needs the idempotency key, which is what keyed emits are for.

The id is inside the event hash, so ids already stored are untouched and the two forms verify side by side.
