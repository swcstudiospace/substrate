# Deterministic loop replay (J3: F29)

Substrate 40 Phase 6. A loop's life replayed step for step from its event ledger and checkpoints, for forensic debugging. `SUBSTRATE_LOOP_REPLAY=on` registers `loop_replay`. Off by default; no migration.

`loop-replay.ts` already folded transitions into a final state; this adds the forensic view of the same stream.

- **`loop_replay {graph_id, from_seq?, to_seq?, limit?}`** replays the loop's `loop.transition` events in seq order, in pages (`limit` up to 200, `next_seq` to continue). Each step: seq, event id, node, phase, from and to state, actor, time, evidence refs, `continuity` (`first-seen`, `ok`, or `from-mismatch` when the step's from-state is not where the node was), `legal` (whether the phase state machine allows it; null outside its vocabulary) and the digest of the whole loop's state after it. `to_seq` replays the loop as of that step.
- **The determinism claim.** The digest is the SHA-256 of canonical JSON of the state (nodes sorted), so it is a function of the events alone: the same events in any order, replayed any number of times on any substrate, give the same steps and the same digest. A second replay that disagrees means the ledger changed. Core's consumer compares digests to prove a re-run.
- **Findings.** A seq gap (a mid-transition kill), a duplicate seq (the first is applied), a from-state mismatch and a forbidden transition are listed with their seq; `clean` is true only with none. Steps after a gap are still shown, so a forensic reader sees what followed it, and the gap says the state past it is not a faithful chain.
- **Checkpoints.** When an F21 phase snapshot exists for the graph, the reply says whether it agrees with the replay at the snapshot's own position, and names the nodes where it does not: a checkpoint that disagrees with the ledger is the finding.
- Under repository scope the graph's repository must be granted. A graph with more than 2,500 events is refused (`loop-replay.too-large`), never replayed from a prefix.

Not covered: it replays transitions, not the work an agent did between them (that is the event stream under the same graph id); no side-effect re-execution; the first seq of a window is taken as the stream's start, so a ledger that lost its earliest events replays from where it begins; not exercised against a live ledger.
