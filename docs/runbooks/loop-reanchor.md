# Runbook — loop re-anchor: a devnet reset is a dry run, an unreachable chain is a backlog

| | |
| --- | --- |
| Question | Anchoring stopped after a devnet reset, or the chain cannot be reached. What do we plan, what do we never do, and when does the backlog become an alarm? |
| Trigger | Chain evidence answers `reset-suspected` (a different genesis hash answered) or `chain-unreachable` (the cluster could not be read), for the loop's open batches |
| Who | Automation prepares the dry-run plan only. **EXECUTING after a real reset is HITL-approved (automation prepares dry-run only).** No agent executes a re-anchor on its own. |
| Scope | The loop batches pending anchoring on Solana **devnet**. Mainnet and testnet are out of scope. |
| Blast radius | The dry-run steps only read. Executing a re-anchor is the only step that can change anything, and it is human-approved. |

## The stance (read this first)

- The verdict names come from `classifyChainEvidence`
  (`packages/ledger/src/devnet-reset.ts`): `reset-suspected` means a
  different cluster answered; `chain-unreachable` means the question could
  not be asked at all. Neither is tampering and neither is a mismatch.
- A reset loses the witness, not the batches: the batch roots live in the
  ledger. Until they are witnessed again on the new cluster they are
  unwitnessed, not wrong.
- An unreachable chain is treated as a backlog, never as an error. Batch
  verification answers unverified, the batches keep waiting, and nothing is
  failed on their account. See `docs/runbooks/anchor-chain-outage.md` for
  the outage case.
- The economics are pure functions in
  `packages/mcp-server/src/loop-anchor-economics.ts`: `anchorLag` measures
  how long anchoring took, `anchorBacklogAlarm` decides whether waiting
  batches have become an alarm (lag SLO 1 hour, alarm over 10 unanchored
  batches), and `anchorCost` echoes the devnet cost (latency plus rate
  limits).

## 1. Confirm the verdict (read-only)

1. Read the chain evidence for the open batches. Confirm which verdict
   each batch carries: `reset-suspected` or `chain-unreachable`.
2. Measure where the backlog stands, with the pure functions:
   `anchorLag({ gateAtMs, anchoredAtMs })` per anchored batch, and
   `anchorBacklogAlarm(pending, nowMs)` over the pending batches, where
   `pending` is `Array<{ enqueuedAtMs }>` and the defaults are
   `sloMs` 3,600,000 (1 hour) and `batchLimit` 10.
3. Note whether the alarm is firing, and why: the oldest batch older than
   the SLO, more than 10 pending batches, or both.

## 2. `reset-suspected`: dry-run re-anchor plan

When the verdict is `reset-suspected`, the plan is a dry run over the open
batches. Automation prepares the plan and stops there.

1. List the open (unanchored) batches, oldest first, with each batch's root
   and gate time.
2. Re-anchor the open batches on the new genesis: plan one anchor per open
   batch against the observed (new) genesis hash, in order, so the plan
   reads as the batches witnessed on the new cluster.
3. Mark superseded: every anchor prepared against the old genesis is marked
   superseded by the planned anchor on the new genesis. The old rows stay
   in the ledger; nothing is deleted and nothing is rewritten.
4. Check the plan against the backlog alarm: run `anchorBacklogAlarm` over
   the open batches and record whether the plan would return the backlog
   under the 1 hour SLO and the 10 batch limit.
5. Brief the owner with the plan: batch list, new genesis hash, superseded
   anchors, backlog numbers, and the exact execution command. The owner
   reads it before anything runs.

**EXECUTING after a real reset is HITL-approved (automation prepares
dry-run only).** The plan above is the end of the automation's work: it
sends nothing, signs nothing, and changes no ledger row. Execution waits
for the owner's explicit approval, and the approved execution is the owner's
action, not an agent's.

## 3. `chain-unreachable`: backlog, never error

When the verdict is `chain-unreachable`, the chain simply cannot be read
right now. This is a backlog, never an error.

1. Leave every affected batch pending. Do not fail verification, do not
   mark the batch mismatched, and do not treat the batch as tampered.
2. Keep accumulating: new batches join the pending set as the loop runs, so
   the backlog grows until the chain answers again.
3. Watch `anchorBacklogAlarm` over the pending set: it alarms when the
   oldest batch is older than the 1 hour SLO or when more than 10 batches
   are pending. An empty backlog is quiet (count 0, not alarmed).
4. Retry the chain read on the normal schedule. When the chain answers,
   each batch leaves the backlog; until then it waits, and waiting is the
   whole handling.

## 4. Owner brief checklist

- Verdicts seen (`reset-suspected` and/or `chain-unreachable`), with the
  observed genesis hash for a reset.
- The dry-run plan: open batches re-anchored on the new genesis, old
  anchors marked superseded.
- Backlog numbers from `anchorBacklogAlarm`: count, oldest age in ms, and
  whether it alarmed against the 3,600,000 ms SLO or the 10 batch limit.
- The lag numbers from `anchorLag` for the batches already anchored.
- The explicit ask: approval to execute, or a decision to keep waiting.
