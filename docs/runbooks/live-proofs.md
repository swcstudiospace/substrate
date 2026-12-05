# Live proofs runbook (T4 — five REAL receipts)

Five named proofs (4.1-4.5) must each produce ONE real receipt before
the tree may call them proved. The proofs are fixture-proved in CI
(`packages/evidence/src/live-receipts.test.ts`); the receipts are made
only in owner operator windows, on the box, against live processes —
announced first, never by a fixture dressed as live. The receipts
contract lives in `packages/evidence/src/live-receipts.ts`: each
receipt carries the verifier's own output (verifier digest + exit 0),
the artifact digest, and a nonzero wall-clock window. A receipt
missing any of those is synthetic-looking and refused.

## The five ceremonies

| id | proves | artifact | verifier | fake when |
| --- | --- | --- | --- | --- |
| 4.1 | a lane checkpoint written by a live session recovers byte-identical | checkpoint of a real lane session (`refs/substrate/checkpoints/*`) | checkpoint_verify (exit 0, recovered == committed) | checkpoint came from a fixture, or recovery only re-read without a run |
| 4.2 | a workbook addressed by digest recomputes to the same digest | digest-addressed workbook (ledger archive rows + canonical text) | digest check (recompute, sha256 == committed) | digest copied from the commit instead of recomputed |
| 4.3 | an evidence bundle over a live graph passes the cross-anchor verifier | `substrate evidence --graph` bundle over a real sandbox graph (the T2 occasion) | bundle anchor-verify (realm-join verifier, exit 0, frontiers equal) | bundle rendered from fixture anchors, or join asserted without the verifier |
| 4.4 | one question spans memory+graph+ledger and answers from node records | three-layer query reply (by id) | query-vs-node-records check (each layer matches its record) | any layer answered from a cached/fabricated row |
| 4.5 | a live wave's duration matches the prediction, within tolerance | live wave run record (real scheduler timestamps) | clock check (\|actual - predicted\| <= tolerance) | either duration was fixture-measured or the difference never computed |

## Filing a receipt

1. Announce the operator window (which proofs, which box, which
   process) before running anything.
2. Run the ceremony; capture the artifact (path/name only — never
   secret values, never the surrogate).
3. Run the verifier against the artifact; capture its output text and
   exit code. The sha256 of that output is the verifier digest that
   the receipt must carry — a receipt the verifier never produced
   cannot be validated.
4. Assemble the receipt (`LiveReceipt` shape) with the artifact
   digest, verifier digest, exit 0, and the ceremony's real
   start/end wall-clock. Validate with `validateLiveReceipt`; a
   refusal names the reason and the receipt does not file.
5. File the validated receipts (canonical JSON, `receiptJson`) beside
   the wave report. One receipt per proof; five proofs = five
   receipts. A missing receipt is a missing proof, not a passed one.

## Doctrine

- Blocked-with-owner is an accepted receipt-state: if a ceremony
  cannot run (e.g. no live sandbox graph exists yet, so 4.3 waits for
  the occasion T2 names), file the blocker with the owner and keep the
  slot open. Never substitute a fixture result for it.
- "Fixture green, live unrun" is the honest state of every proof
  until its ceremony runs. It is not failure; it is the state the five
  receipts exist to end.
