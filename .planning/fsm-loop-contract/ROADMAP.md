# Roadmap — FSM Program: the fabric hosts the Loop Contract (agent-substrate)

Milestone: **FSM Program — Loop Contract (SB-1..SB-10)**
Linear: project P-SPE-11 · milestone `d5e0b875-c4ab-4868-b3ef-a9a856430897`
Worktree: `/root/wt/fsm-substrate` · phase branches: `fsm/`
Spec: `.runs/fsm-program/UPLIFT.xml` · Graph: `.runs/fsm-program/GRAPH.md`

## Waves (dependency truth; execution follows phase order)

- Wave 1: SB-1 Contract Registry (G1) · SB-2 Dual Embedding Plane (G2)
- Wave 2: SB-4 HTIL Bus (G3) · SB-3 Federated Conformance (G4)
- Wave 3: SB-5 Trace Assembly · SB-7 Cross-Project Corpus · SB-8 Uniform Replay (G5)
- Wave 4: SB-6 Joint Anchor (G6) · SB-9 Embedding Economics · SB-10 Gate-Keeper's Ledger (G7)

## Phases

| # | Phase | Linear | Depends on | Gate |
|---|---|---|---|---|
| SB-1 | The Contract Registry (F1) | SPE-45202 | — | — |
| SB-2 | The Dual Embedding Plane (F2) | SPE-45215 | discovery done | live-Mac proof waits on Q2 token |
| SB-3 | Federated Conformance, Hosted (F3) | SPE-45219 | SB-1 | — |
| SB-4 | The HTIL Bus (F6) | SPE-45222 | SB-1 | — |
| SB-5 | Trace Assembly (F4) | (see TRACKING.md) | SB-1 | — |
| SB-6 | The Joint Anchor (F5) | SPE-45225 | SB-1 | first submit: owner authorization (Q5) |
| SB-7 | The Cross-Project Graph Corpus | SPE-45227 | SB-1 | — |
| SB-8 | Uniform Replay | SPE-45229 | SB-1 | — |
| SB-9 | Embedding Economics Across Planes | (see TRACKING.md) | SB-2 | — |
| SB-10 | The Gate-Keeper's Ledger | SPE-45233 | SB-4 | files owner gates; never decides them |

## Per-phase ship rule

Branch `fsm/sb-<n>-<slug>` off the program branch → PR to `main` via `gh`
on the VPS → merge only with all CI green → Greptile skipped and recorded
on the PR → VERIFICATION.md + SUMMARY.md in the phase folder → RUNLOG entry
with receipts (command + exit code).
