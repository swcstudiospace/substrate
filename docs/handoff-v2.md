# Handoff protocol v2 (F4)

Substrate 40, SPE-51529. A handoff packet that carries what a receiver needs beyond goal, files, Definition of Done and blockers, and an acknowledgement the receiver signs. Off by default; v1 packets are unchanged; no Postgres migration.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_HANDOFF_V2` | off | `on` lets `coord_handoff` (and REST `POST /handoff`) carry `decisions` and `open_threads` and enables `coord_handoff_ack`. Off, a handoff carrying those arguments is refused (`handoff-v2-disabled`, nothing recorded); one without them writes the v1 packet exactly as before. |

## The packet

With the flag on and `decisions` or `open_threads` given, the packet gains one `v2` block, covered by the signature like every other field:

- `decisions`: decisions already taken, one line each (at most 16). Caller-supplied, redacted, capped.
- `open_threads`: threads the receiver should pick up (at most 16). Same rules.
- `receipts`: up to 8 ledger event ids the substrate read from the sender's session within the handoff's graph, newest first (a handoff without a graph carries none). Never taken from the caller: evidence the receiver can look up. A ledger that cannot answer gives none, never a guess.

A packet without a `v2` block is the v1 packet byte for byte (no `v2` field), so every signature already in the ledger stays valid. When a packet is over its size budget the v2 lines are trimmed before files, blockers and the Definition of Done, and the count is recorded in the signed `truncated` field.

## Acknowledgement

`coord_handoff_ack { graph_id, handoff_id, session_id?, note? }`: the receiver confirms it took the handoff. With the flag off it answers `handoff-v2-disabled`; an unauthenticated caller is refused (`handoff-ack-unauthenticated`) and a request without `graph_id` and `handoff_id` is invalid (`handoff-ack-invalid`). Past those checks, the graph's repository must be granted to the caller (a repository-scope refusal otherwise); then the packet must exist under the graph, verify (a forged or altered packet is not acknowledged) and name the caller as its receiver: its surface, and, when the packet names a receiving session, that `session_id`. Every other case answers the same `not-found`. An acknowledgement the ledger will not take answers `handoff-ack-unavailable`. The acknowledgement is a ledger `note` (`action: "handoff.ack"`) signed with the same key as the packet (unsigned, `signed: false`, when that key is missing), so the sender and any reader can verify it with `coord_handoff_verify`. It is idempotent: a receiver that already acknowledged the packet gets its existing acknowledgement back (`already_acked: true`) and nothing new is written; concurrent acknowledgements from one receiver run one at a time, so they write one note.
