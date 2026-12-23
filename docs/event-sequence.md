# Per-aggregate sequence numbers (G5)

"Guaranteeing the telling", item 5. Off by default: `SUBSTRATE_EVENT_SEQ=on`. No migration: the number rides in the event payload.

The session hash chain already proves that no event was removed from the middle of a session (the next event's `prev` would not match). It cannot show a consumer how far the head is, or that the last event it saw is the last one: a truncated tail still verifies. With the flag on, every event of a session carries `payload._seq`, its position in that session's chain counted from 0. A consumer that remembers the last number it consumed knows its lag as `head - checkpoint`, and proves a gap by subtraction, without reading the chain.

- **Reserved key.** `_seq` is overwritten on write, so a caller can never set it, and the event hash covers it: a stored number cannot change without breaking the chain. With the flag off, a caller-supplied `_seq` is left as it was.
- **Numbering.** One more than the chain tip's number; 0 for an empty session. A tip written before the flag (or while it was off) has no number, so the next numbered event is 0 and begins a new run. A number is never guessed: if the tip's number cannot be read from the ledger the emit is refused (`sequence unreadable`) and the client retries, as it does when the chain tip is unreadable.
- **Where it is read.** The process remembers the last number it gave each session (bounded to 5,000 sessions) and trusts it only while that event is still the chain tip; otherwise it reads the tip's own row, or the parked event. A failed or dead-lettered write leaves the tip unchanged, so the next event reuses the number.
- **Proof.** `events_verify` adds `chain.seq` for the graph's sessions that carry numbers (the first 20): `numbered`, `first`, `last` (the head), `runs` and `gaps`. A gap (a number that is neither a run's 0 nor the expected next one) fails the chain with `sequence gap: expected N, got M` naming the event that proves it. A session with no numbered event adds nothing.

Not covered: a session's events are read by graph id, so sessions that mix graph-bound and graph-less events are judged by the same rule the hash chain already uses.
