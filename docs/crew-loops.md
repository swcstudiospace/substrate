# Multi-agent loop crews (F34)

Substrate 40, SPE-51552. The phases of one loop are claimable by different agents, with the fabric enforcing the handoff contract at every seam. Off by default; no Postgres migration; nothing new is stored.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_CREW_LOOPS` | off | `shadow`: a claim on a phase node is granted and its reply carries `crew.would_refuse` with the reasons. `enforce`: such a claim is refused before the lease is taken. Off: nothing changes and the two tools answer `crew-loops-disabled`. |
| `SUBSTRATE_CREW_PHASE_REQUIRES` | none | JSON object from phase (`discuss`, `plan`, `execute`, `verify`, `ship`) to capability tokens, matched against F6's `SUBSTRATE_CAPABILITY_REGISTRY`. Operator-declared, so a node's holder cannot relax its own requirements. A malformed value refuses the boot. |

## What a crew is

A **phase** is the existing graph node `<loop>/<phase>`; it is claimed with the existing lease (heartbeat, fencing, steal, audit). A **seam** is the existing `requires` or `gated_by` edge from a later phase to an earlier phase of the same loop (`blocks`, cross-loop and backward edges are not seams). `crew_declare` registers the nodes and edges for you; a graph built with `graph_register` behaves identically.

## The two gates at `graph_claim`

A node that is not a phase node, and a renewal by the holder of a live lease, are never gated. `prerequisite-open` still fires first, so the gates run once the upstream is completed.

1. **Capability** (`crew-capability-mismatch`): the claimant's declared capabilities (F6's registry, whatever F6's own mode) must cover the phase's requirements; an undeclared or anonymous claimant lacks them all.
2. **Seam** (`crew-seam-<reason>`): for each seam the claimant must hold a handoff packet (F4) from the upstream phase that **verifies**, is **addressed to the claimant** (`to.surface`, and `to.session_id` when set), carries a **Definition of Done and an anchor** (`prev_event_hash`), was sent by a surface that **held the upstream node** (a ledger claim event by it), and, when `SUBSTRATE_HANDOFF_V2` is on, was **acknowledged by the claimant** (`coord_handoff_ack`). Reasons: `no-packet`, `packet-unverified` (an unsigned deployment verifies nothing, so enforce needs `SUBSTRATE_HANDOFF_KEY`), `wrong-receiver`, `contract-gaps`, `sender-not-holder`, `unacked`. An evidence read that fails refuses under enforce (`crew-seam-unavailable`).

## Flow

Sender: `coord_handoff(node_id=<upstream>, to=<receiver>, dod=[…])`, then `graph_complete(<upstream>)`. Receiver: `coord_handoff_ack`, then `graph_claim(<downstream>)`. Do not use `release_lease` at a seam: it frees the upstream node without completing it and leaves the prerequisite open.

## Tools

- `crew_status { graph_id, loop?, as_surface?, as_session? }`: per phase its state, holder (never a lease id), required capabilities, eligible surfaces and, for each seam into it, whether `as_surface` (default the caller) could cross it now. A read; repository-gated.
- `crew_declare { graph_id, loop, phases }`: 2-5 strictly increasing phases (a subset is allowed). Merged with the graph's existing edges; cycles are refused before anything is written; idempotent.

## Not in this unit

There is no completion-side check: the claim-side seam gate is what makes the contract bind, because the downstream phase cannot be claimed without a satisfying packet. Work orders (the Session Lane queue) are unchanged; F6 already gates their claims.
