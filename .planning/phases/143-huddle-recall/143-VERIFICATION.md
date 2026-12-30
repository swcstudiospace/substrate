# Phase 143 verification: huddle recall (HC-40)

Verified 2026-12-28 by the SI Waves W4.1 lane against `origin/main` at
`10f9dc1a9a778a3685387548804ca8446eb5c85e`, in a clone under
`/data/administrator/si-waves-work/substrate-w41`. Method: the phase's own
"done when" criterion from `milestones/v1.20-huddle-continuum.md`, checked
against the code and the phase's own tests. The canonical folder and
production were not touched.

| ID | Criterion | Verdict | Evidence |
|---|---|---|---|
| HC-40 | Huddle summaries join memory recall with provenance: a later task finds the decision and its thread | PASS | Merged by PR #534 (`75fe71fb`, ancestor of `origin/main`). `SUBSTRATE_HUDDLE_RECALL` is registered default-off (`flag-registry.ts:369`) and read in `config.ts:2122`. The phase's service suite `huddle-recall.service.test.ts` was run against a real Postgres 16 (disposable container, `SUBSTRATE_TEST_PG_URL`): **6 pass, 0 fail** — a new task finds the decision and its thread after the huddle's graph has ended; with the flag unset the summary stays at the graph; a registered task or repository scope keeps the graph copy only; a guest that closes its huddle on a shared task keeps nothing. Without a test Postgres the suite skips itself (6 skip), which is why earlier runs showed no result. |

Phase verdict: **PASS** — the criterion is met in code and proven by the
phase's own suite on a real index.
