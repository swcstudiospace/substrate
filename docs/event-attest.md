# Signed envelopes (G12)

"Guaranteeing the telling", item 12. Off by default: `SUBSTRATE_EVENT_SIGN=on` registers `events_attest`; it needs the coord_handoff key (`SUBSTRATE_HANDOFF_KEY`, optional `SUBSTRATE_HANDOFF_KEY_ID`), without which it answers `event-attest.no-key`. No migration, no new key.

The coord_handoff signing discipline, generalised to published events. Before a consumer acts on an event it can ask the substrate to vouch for it.

- **`events_attest {event_ids}`** (1 to 50): for each id, a signed envelope `{v, type: "event-attestation", event_id, hash, surface, session_id, kind, ts, prev, signature}`, signed with the server's coord_handoff key (HMAC-SHA256, the same signing as handoff packets and F11 receipts). Verify it with `coord_handoff_verify` and compare its `hash` with the event you hold.
- **Integrity first.** The stored row is read with its payload and its hash recomputed; a row that no longer matches its hash is refused (`event-attest.hash-mismatch`), not vouched for.
- **Gates.** An unknown id, or an event of a repository outside the caller's grant, answers `not-found` and the whole call signs nothing.

What it proves, and what it does not: it proves the substrate accepted this event from that authenticated surface, and that the hash covers its content and its place in the chain. Surfaces hold no keys of their own, so it does not prove the surface itself signed anything. The signature is a separate envelope fetched by id rather than a field of the event: the event hash cannot cover a signature made over that hash. Per-surface keys would need a key distribution and rotation process that does not exist yet (the owner chose the single server key).
