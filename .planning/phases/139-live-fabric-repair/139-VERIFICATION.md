# Phase 139 verification: live fabric repair and deployment

Verified 2026-12-28 by the SI Waves W4.1 lane against `origin/main` at
`10f9dc1a9a778a3685387548804ca8446eb5c85e`, in a clone under
`/data/administrator/si-waves-work/substrate-w41`. Method: each sub-issue's
"done when" criterion from `milestones/v1.20-huddle-continuum.md`, checked
against the code and the phase's own tests. The canonical folder and
production were not touched. Criteria that are live observations or operator
acts cannot be proven from a clone and are recorded as such, not passed.

Merged by PR #536 (`01b660f0`, ancestor of `origin/main`): index by default
without LightRAG, retry busy reflection, attribute error burn.

| ID | Criterion | Verdict | Evidence |
|---|---|---|---|
| HC-01 | Find why `docs_search` fails and fix it; the probe passes and the breaker stays closed for 24 h | PARTIAL — fix verified, 24 h soak not verified | The fix (serve from the Postgres document index by default; a failure is counted only when the configured backend did not serve) is on `origin/main`; `docs-search.test.ts`, `docs-search.reflect.test.ts`, `docs-ingest.test.ts` and `docs-index/docs-index.service.test.ts` pass (195 + 20 tests, 0 fail). The 24-hour breaker-closed soak is a live observation: no 24 h probe record exists in this repository, so it is **not verified** here. Later releases do run the index backend in production, but that is not a 24 h probe record and this verification does not claim it as one. |
| HC-02 | Retry STATE ingest when the index is busy instead of dropping the file; a busy index delays ingest and loses nothing; test covers the 409 | PASS | `state-ingest.ts` retries a busy pipeline on a bounded back-off and keeps the last-good state on every failure path. `state-ingest.fake.test.ts` **10 pass, 0 fail**, including "409 while the pipeline stays busy gives up after bounded waits, marked busy, and keeps last-good" and "a 409 with nothing listed is a busy pipeline: the same document is uploaded again after a wait". |
| HC-03 | Attribute the plane error burn by plane and fix the largest source; the burn report names planes; the largest is fixed or recorded | PASS | `packages/observability/src/error-burn.ts` attributes burn per plane ("name the burning plane"); `error-burn.test.ts` passes. The largest source at the time (the docs plane failing on its LightRAG leg) was fixed by this phase's own PR #536 and the removal of LightRAG as the default docs backend (ADR 0029), which is the recording. |
| HC-04 | `owner` Deploy a release from current `main`; `/healthz` answers on the new release | NOT VERIFIED HERE — operator step | A deploy is an operator act and is outside a clone verification. Later releases from `main` were deployed by other lanes (recorded in phases 142 and 145), but no deploy was performed or claimed by this verification. |
| HC-05 | `owner` Sign in each agent surface; each surface shows as a live session | NOT VERIFIED HERE — operator step | Sign-ins are operator acts; nothing in a clone can prove them. |
| HC-06 | `owner` Sign the service user in to Delta and set `SUBSTRATE_DELTA_*`; `room_open` answers for two surfaces | NOT VERIFIED HERE — operator step | As HC-05. The room behaviour the sign-in enables is verified in code under phases 140 and 141. |

Phase verdict: **PARTIAL** — every criterion that code and tests can prove is
proven (HC-02, HC-03, and the fix half of HC-01). The 24 h soak in HC-01 and
the three owner steps HC-04 to HC-06 remain open as live/operator items;
nothing in this record closes them.
