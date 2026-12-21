# Phases 4, 5 and 6 — Substrate 40 (P-SPE-34): .planning record

(Updated after F34, F22 and the SPE-51559 fix landed.)

Landed 2026-12-19 by the orchestrated /gsd-poteto run, continuing `.planning/phases/127-presence-comms/PHASE3-RECORD.md`. Every merge was a squash into main with CI job
`Typecheck, lint, tests and repo locks` green on the merged head. The Muse Code Review check (`Ultrathink Muse Review`) did not produce a passing score on these PRs and was
not waited for: Ove ruled on 2026-12-19, in the main chat, to merge to main on green CI and skip Muse Code Review. That ruling is not recorded as a waiver in this repository
or on the PRs; until one is recorded there or the review runs, the merges below are open review-gate debt. This is not a waiver and does not apply to other PRs. No 5/5 is claimed.
Muse's review bot pushed fix commits onto some branches (adopted before merging); those commits are in the squashes. PR #392 (F7) was squash-merged by the Muse ship flow itself (`muse-code-review[bot]`) after its own fix rounds, on a head whose CI job was green; its merged code therefore includes bot changes to `greptime.ts`, `service.ts`, `mcp.ts` and the F7 module and tests beyond what the author verified locally. Design questions for every feature were ruled by Ove through HITL
on 2026-12-19: the scout-recommended defaults, accepted as a whole for Phases 3 to 6, and "Phase 6: build the Substrate-only extension items, leave the joint-with-Core items for a joint
design session".

Every feature ships **dark**: behind an env flag whose default is off, no Postgres migration, one PR per feature, wiring edits wrapped in `// phase-F<N>:begin/end` markers.

## Phase 4 — Agent Team Fabric (SPE-51513): complete

| Feature | Linear | PR | Merge | Flag(s), default off |
| --- | --- | --- | --- | --- |
| F16 Cross-agent skill lending | SPE-51531 | #393 | `d2b74d44` | `SUBSTRATE_SKILL_LENDING`, `SUBSTRATE_SKILL_LENDING_GRANTS` |
| F12 Shared artefact memory | SPE-51530 | #394 | `41084683` | `SUBSTRATE_ARTEFACTS`, `SUBSTRATE_ARTEFACT_DIR`, `SUBSTRATE_ARTEFACT_MAX_BYTES`, `SUBSTRATE_ARTEFACT_QUOTA_BYTES` |
| F18 Conflict-free co-editing | SPE-51532 | #396 | `eba7d7dd` | `SUBSTRATE_PLANNING_COEDIT` |
| F4 Handoff protocol v2 | SPE-51529 | #397 | `fb63dcf5` | `SUBSTRATE_HANDOFF_V2` |
| F2 Programme blackboards | SPE-51528 | #398 | `8f27a47f` | `SUBSTRATE_BLACKBOARD` (off\|shadow\|enforce) |

## Phase 5 — Memory Governance (SPE-51514): complete

| Feature | Linear | PR | Merge | Flag(s), default off |
| --- | --- | --- | --- | --- |
| F9 Trust-weighted recall | SPE-51537 | #391 | `591c002c` | `SUBSTRATE_RECALL_TRUST_WEIGHT` |
| F7 Time-travel recall (F36 folded in) | SPE-51535 | #392 | `117b9452` | reuses `SUBSTRATE_RECALL_AS_OF` |
| F6 Capability-aware routing | SPE-51534 | #395 | `f42d9532` | `SUBSTRATE_CAPABILITY_ROUTING` (off\|advisory\|enforce), `SUBSTRATE_CAPABILITY_REGISTRY` |
| F8 Governed forgetting | SPE-51536 | #399 | `f0f3922e` | `SUBSTRATE_GOVERNED_FORGET` |
| F5 Contradiction court (F39 folded in) | SPE-51533 | #400 | `a3e30ce9` | `SUBSTRATE_MEMORY_COURT` (off\|shadow\|enforce) |

## Phase 6 — Loop Fabric (SPE-51515): partial

| Feature | Linear | PR | Merge | Flag(s), default off |
| --- | --- | --- | --- | --- |
| F23 Loop leases with fencing (delta: fence non-lease writes) | SPE-51541 | #401 | `aee83015` | `SUBSTRATE_LEASE_FENCE` (off\|shadow\|enforce) |
| F37 Semantic phase retrieval (memory legs) | SPE-51555 | #402 | `f9c0c6a9` | `SUBSTRATE_PHASE_RETRIEVAL` |
| F34 Multi-agent loop crews (delta: phase gates at claim) | SPE-51552 | #405 | `04a94dfd` | `SUBSTRATE_CREW_LOOPS` (off\|shadow\|enforce), `SUBSTRATE_CREW_PHASE_REQUIRES` |
| F22 FSM contract registry (publish pipeline, status, claim run gate) | SPE-51540 | #406 | `6e12059d` | `SUBSTRATE_FSM_CONTRACT` (off\|shadow\|enforce), `SUBSTRATE_FSM_CONTRACT_BINDINGS` |
| F21 Phase-state checkpointing (delta: snapshot notes + `graph_resume`) | SPE-51539 | #408 | `4a114d4e` | `SUBSTRATE_LOOP_CHECKPOINT` (off\|shadow\|enforce) |

Also landed: **#404** (`38fb2f49`) fixes SPE-51559, `events_verify` failing on session-less htil-bus emissions (checked by content, reported as `chain.unchained`; no flag, weakens no check).

Not built:

- **Substrate-only extension item, scouted and not built** (design kept verbatim in `design-backlog/`): F24 phase-aware steering (SPE-51542, `F24.md`: phase-addressed directives staged out of the inbox until a seam; four tools, four reserved note actions, an in-process board hydrated from the ledger). F21, F22 and F34 were built from their designs (see the table); the other `design-backlog/` files remain as the scouts' reasoning. F21 omits the design's `session_checkpoint` join (`ckpt_id`). F34 omits the design's completion-side check (`graph_complete` requiring the sender's packet): the claim-side seam gate is what binds the contract.
- **Joint with Core (built in the J-wave, 2026-12-20/21):** F10, F25, F26, F27, F28, F29, F30, F31, F32, F33, F35, F38, F40 — see `J-WAVE-RECORD.md` in this directory (Substrate PRs #430–#440, Core PRs #116–#123). Remaining pieces: F26 fix/re-review recording, F33 strictness routing, F35 node-budget consultation in Core, and the F30 Core consult (blocked: Core HITL questions are not mirrored to the HTIL bus; owner decision needed).
- **Folded** into other issues: F36 into F7, F39 into F5.
- **F37 corpus leg**: `.planning/phases/*` through the corpus/LightRAG plane needs a per-citation repository filter that does not exist; stated in `docs/phase-retrieval.md`.
- **Phase 1 audit dispositions and incidents:** SPE-51516 closed as complete; SPE-51517 left open (handoff signing key and the missing `graph_transition` tool not worked); SPE-51518 (closing proof) not started, as it needs a deployed build; SPE-51559 fixed (#404); SPE-51560 (LightRAG plane, infra) and SPE-51561 (db-endpoint-policy-enforce, an operator restart sequence) deliberately got no code.

## Notes for the next reader

- Production enablement of every flag (env seed and restart) is a separate operator act; nothing here is deployed or enabled.
- F2: Core's programme/graph finish must call `blackboard_close` before the graph goes terminal; afterwards the `ttl: graph` entries are hidden and there is nothing to promote. F37 finds nothing durable until that happens.
- F5's `disputed_by` mark and F2's board scope depend on F14 registration (`SUBSTRATE_MEMORY_SCOPE_REGISTRY`); a board is a `graph:<programme>` scope registered with kind `programme`, and its graph must be registered for reads (`ttl: graph`).
- F8 is tombstone-only and its receipt names the layers it does not reach (derived summaries, warehouse rows, sibling banks).
- F18, F2, F5, F8 and F9's service tests run against a live Postgres (`SUBSTRATE_TEST_PG_URL`) and skip without one, as the repository's other index tests do; CI provides one.
- A flaky 5 s `lightrag-llm-bridge` test failed a CI run once and passed on re-run; two `brief-profile` cases time out on a loaded host and pass in CI.
- Local `tsc` on a loaded host can exceed a `timeout` wrapper and print nothing; check the exit code. CI is the gate.
