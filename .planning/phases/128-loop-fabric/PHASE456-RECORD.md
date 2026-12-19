# Phases 4, 5 and 6 — Substrate 40 (P-SPE-34): .planning record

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

Not built:

- **Substrate-only extension items, scouted** (designs kept verbatim in `design-backlog/`): F21 phase-state checkpointing (SPE-51539, `F21.md`), F22 FSM contract registry (SPE-51540, `F22.md`), F24 phase-aware steering (SPE-51542, `F24.md`), F34 multi-agent loop crews (SPE-51552, `F34.md`). Each design follows the same dark-flag conventions and names its files, tests and owner questions.
- **Joint with Core, deliberately not built** (a Substrate-only build was ruled out): F10, F25, F26, F27, F28, F29, F30, F31, F32, F33, F35, F38, F40. They need a joint design session with the Core repository (Substrate owns the store/fabric object, Core owns the run-side consumer).
- **Folded** into other issues: F36 into F7, F39 into F5.
- **F37 corpus leg**: `.planning/phases/*` through the corpus/LightRAG plane needs a per-citation repository filter that does not exist; stated in `docs/phase-retrieval.md`.
- **Phase 1 audit dispositions** (SPE-51516/17/18) and the incidents SPE-51559 (partly addressed by F19's `htil:<id>` sessions), SPE-51560 (LightRAG hang) and SPE-51561 (db-endpoint-policy-enforce) were not worked in this run.

## Notes for the next reader

- Production enablement of every flag (env seed and restart) is a separate operator act; nothing here is deployed or enabled.
- F2: Core's programme/graph finish must call `blackboard_close` before the graph goes terminal; afterwards the `ttl: graph` entries are hidden and there is nothing to promote. F37 finds nothing durable until that happens.
- F5's `disputed_by` mark and F2's board scope depend on F14 registration (`SUBSTRATE_MEMORY_SCOPE_REGISTRY`); a board is a `graph:<programme>` scope registered with kind `programme`, and its graph must be registered for reads (`ttl: graph`).
- F8 is tombstone-only and its receipt names the layers it does not reach (derived summaries, warehouse rows, sibling banks).
- F18, F2, F5, F8 and F9's service tests run against a live Postgres (`SUBSTRATE_TEST_PG_URL`) and skip without one, as the repository's other index tests do; CI provides one.
- A flaky 5 s `lightrag-llm-bridge` test failed a CI run once and passed on re-run; two `brief-profile` cases time out on a loaded host and pass in CI.
- Local `tsc` on a loaded host can exceed a `timeout` wrapper and print nothing; check the exit code. CI is the gate.
