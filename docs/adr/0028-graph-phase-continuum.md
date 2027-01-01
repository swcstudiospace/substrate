# ADR 0028: the Graph Phase Continuum folds stored loop transitions through the estate phase machine

- **Status:** Accepted (`SUBSTRATE_GPC` `shadow` and `enforce` modes). `enforce` in production rests on owner ruling FR-42 (Forensic W4), which is held outside this repository and is not reproduced or verified here; pull request #551 is the in-repo record that cites it. Deployment state is not recorded or verified here
- **Date:** 2026-12-23; amended 2026-12-27 (Forensic W4: `enforce` under FR-42, the twin-transcription consequence re-read from `phase.rs`)
- **Affects:** `packages/continuum-kernel` (vendored), `packages/mcp-server/src/gpc/**`, the `emit` and batch paths, the `graph_continuum` tool, fitness rule R4
- **Narrows:** ADR 0025. XState may also live in the vendored kernel's `src/`, `test/` and `package.json` under `packages/continuum-kernel`. `packages/mcp-server` still imports no `xstate`: it drives the kernel through `createPhaseNode`.
- **Builds on:** ADR 0016 (Databend warehouse), ADR 0021 (NATS JetStream)

## Context

The estate's Graph Phase Continuum contract gives every phase of work one lifecycle: `proposed`, `active`, `gated`,
`held`, `landed`. A landing needs a receipt, a gate never approves by default, and a hold returns to where it came
from. Substrate already stores `loop.transition` events in several state vocabularies (GSD, loop, swarm), but nothing
checked that a sequence was legal, and a node could be declared landed without evidence.

The owner asked for the estate kernel in Substrate, and for Databend to be a required record: phase work stops while
the Databend ledger is down.

## Decision

1. **A node is `(graph_id, node_id)`; its history is its stored transitions.** No second history store exists. The
   state map in `gpc/machine.ts` is the estate contract (`gpc/estate-contract.json`, checked by test).
2. **The kernel is vendored** as `@continuum/kernel` and is the only statechart. The loop contracts and F22 (ADR 0025)
   are unchanged.
3. **Folding rules.** A working move inside `active` takes no edge. Rework (review back to execution, or verification
   gaps) is a recorded scope reset, never a backward edge. A hold entered from a gate resumes only to the gate.
   `landed` is terminal. A refused transition leaves the node unchanged and is reported.
4. **Receipts.** `event:<id>` of a stored event of the same graph that is not itself a transition. Anything else does
   not resolve.
5. **Two further records.** `continuum_transitions` in Databend (one row per kernel edge, keyed by transition key and
   step; never updated; not pruned) and one JetStream subject per node on the FABRIC stream. `graph_continuum` reports
   each node's agreement: `agreed`, `lagging`, `diverged` or `unavailable`. A lagging store is written again; a
   diverged one raises a warning event and is left as it is.
6. **Modes.** `shadow` records and reports. `enforce` also refuses, before anything is stored, a transition the
   machine refuses, one that would not survive storage, or one arriving while the Databend ledger does not answer. It
   requires `GREPTIME_URL` and `DATABEND_URL`.
7. **Telemetry.** One span per attempt (a stretch in `active`) goes to Langfuse when `LANGFUSE_HOST`,
   `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are set. It is best effort and never delays or fails a record.

## Refuses

- A second state authority: the Databend and JetStream records are derived from the event ledger and are never read
  to decide a state.
- `xstate` outside `packages/ui/**` and the kernel's `packages/continuum-kernel/src/**`, `test/**` and `package.json`
  (rule R4, with a planted test).
- Rewriting a diverged store. Repair is an operator action.

## Costs and consequences

- Under `enforce`, Databend is on the write path of every loop transition: a Databend outage stops phase work. That is
  the requested behaviour.
- A fold reads the graph's whole history, in pages, up to 20,000 events; a longer graph is reported truncated and,
  under `enforce`, refuses further transitions.
- Nodes are recorded after their transition is stored. A failed record is retried on a timer. The list of failed
  graphs is process memory, so at boot every graph with a `loop.transition` in the last 7 days is synced again, one at
  a time; listing them is retried until it succeeds once. A graph whose transitions are all older than that stays
  `lagging` until its next transition. `graph_continuum` only reports and never repairs.
- A boot sync exports the ended attempts again under the same span ids, and alerts an already diverged node again.
- Fuse has no unique constraint: a ledger row is appended once through `MERGE ... WHEN NOT MATCHED` on its id, and a
  node's step count is the number of distinct ids.
- Nodes are recorded after their transition is stored. A restart between the two leaves a node `lagging` until the
  graph's next transition or the next `graph_continuum` read.
- One known context divergence from Cosmo's Elixir/Rust twin of the kernel is open: on
  `GATE_REJECT` this kernel keeps the gate question (as SPEC 1.0.0 says), while the twin's `machine.ex` clears it.
  Legality is checked only against a hand transcription of the twin's `phase.rs`, not against a run of the twin: this
  kernel matches the transcription on every (state, event) pair, nothing checks the transcription mechanically, and the
  twin itself is not run in this repository. Substrate enforces with this kernel alone, so the divergence does not change what
  enforce accepts or refuses, but anything comparing gate context across the two implementations will see it until
  the Cosmo lane corrects the twin. Gate-context parity is documented, not enforced: `twin-equivalence.test.ts` pins only
  this kernel's side and cannot catch a change in the twin.
