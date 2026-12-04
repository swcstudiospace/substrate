# GSPL Waves 4–9 Final Report — S3–S8 on Graph State Phase Loop

| | |
| --- | --- |
| Program | GSPL enhancement S3–S8 (agent-substrate), waves 4–9 |
| Range | `b4fe9df5` (wave-4 S3) → `198721e7` (wave-9 S8) on `main` |
| Method | Every claim cites a merged PR or a local gate run (exit 0). Anything not observed is stated as not done. Greptile was skipped per the operator's explicit standing policy (recorded on each PR); CI green on every PR. |

## PRs merged

| PR | Wave | Scope (S) |
| --- | --- | --- |
| #253 | 4 | S3 hook bridge |
| #254 | 5 | S4 lanes: fencing, workbook registry, brief enrichment |
| #255 | 6 | S5 unified steering |
| #256 | 7 | S6 load harness, wave service, graph search |
| #257 | 8 | S7 hosted logs, shared guards, SLA burn |
| #258 | 9 | S8 canary, anchors, replay, loop-default briefs |

Every PR: local `bun run verify` pass (13,809 → 13,940 pass, 304 skip, 0 fail across the run), `bunx tsc --noEmit` clean, Biome 0 warnings, CI ✓.

## Verification evidence (per wave)

| Wave | Lane tests | Gate |
| --- | --- | --- |
| S3 | `loop-gsd-feed` 24/24 (emitted/inferred, UAT pass/fail, idempotency, typed refusals) + hook bundle/check exit paths verified by hand | verify pass |
| S4 | 27 admission/executor + 16 workbook/brief (stale-lease refused, in-lease lands with lease id, lane rollback refused at server, digest put/get, redaction refused, duplicate put idempotent) | verify pass |
| S5 | 55 steering/hotstate/board (position-aware delivery, expiry finding, cache-off parity, pending with ages, false/empty sections) | verify pass |
| S6 | 64 harness/wave/search (report shape, seed determinism, oracle match, labelled empty set) | verify pass |
| S7 | 71 pstack/swarm-feed/guard/clock (origins intact in one `graphHealthWithHostedTransitions`, typed unknown-origin refusals, identical guard verdicts, SLA crosses thresholds 4h/24h/72h, not-due/unknown) | verify pass |
| S8 | 80+ canary/anchor/replay/brief — units audits included (doctor-units dry-run 0 findings; systemd-analyze exposure at or under ceiling) | verify pass |

## Capability table (before → after)

| Plugin | Before | After |
| --- | --- | --- |
| Ultrathink | workbooks concept only | digest-addressed workbook registry served (`put/get/list`, redaction on put) |
| Swarm | lanes cannot checkpoint | lane checkpoint+verify under lease fencing; stale-lease and lane rollback refused typed; lane brief carries workbook digest + frontier position |
| Realm | evidence unjoined | *(S2 not built — see gaps)* |
| GSD-Core | no Substrate client | hook bridge: phase-close checkpoint with plan refs, emitted transitions, UAT verdict as verify→ship/loop-back, fail-open, SUMMARY literacy |
| pstack | host states in own books | hosted logs: run state beside FSM phase/Swarm stage in one query; shared named guards; SLA burn visible pre-breach |
| Loop itself | library, never scheduled | nightly canary (staged), hourly anchor automation (policy-bound), nightly replay, loop-default briefs |

## S8 live state (measured, not claimed)

- Canary units are **staged only**, not installed/enabled: `infra/vps/substrate-canary.service`, `.timer` (nightly 05:23 UTC, `Persistent=true`), `substrate-canary.service.d/30-sandbox.conf.example` (class A). Install/enable is an operator step.
- Anchor automation is policy-bound and testable offline (`verifyAnchorHistory`, `anchorAutomation`); **no test-window devnet submit was performed or authorized** in this run, and no timer is installed. The first week of nights therefore cannot exist yet — first timer-fired canary/anchor/replay evidence is future operator work.
- Brief latency budget: `DEFAULT_GRAPH_BRIEF_BUDGET_MS` 1200 ms exists; no production brief latency measurement was taken in this run (contract + test only).

## What was NOT done (open items)

- **S1 (demote resolution): not built.** No standby proofs, no superseding ADR. The owner ADR acceptance is a HITL gate that has not run. Loop topology still depends on Greptime firehose and LightRAG recall while ADR 0012 demote stands unexecuted — contradiction one remains open by design until the owner picks execute-vs-rescind on evidence.
- **S2 (Realm evidence join): not built.** No cross-anchor verifier, no bundle Realm section, no Realm runbook. Realm's seam-only rule is untouched.
- **Live-occurrence proofs deferred:** fixture proofs stand in for S3/S4 lanes; one-real-lane checkpoint, one real workbook served by digest, one real graph evidence bundle, three-layer real-node query, and S8 first-week record are all future operator runs.
- **S6 live load numbers:** the checked-in harness records p50/p95 offline; the 10k-node board wave-error on a real graph is not yet measured.
- **Linear/Notion row updates** for this graph (ut-4692018e3b) could not be written from this session (MCP row tools not exposed here); the PR URLs are in each PR body.

## Contradictions closed

- S5: one steering model (durable record + generation-invalidated fast path) — the doc's "join is open" can now be replaced with a pointer.
- S1: **not closed** — awaits the owner ADR (see above).
- S8: anchors/canary/replay/briefs are operationalised as staged, policy-bound code; "lands hourly" awaits operator install + first-week evidence.
