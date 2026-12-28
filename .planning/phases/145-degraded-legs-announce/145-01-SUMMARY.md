# 145-01 summary: degraded legs announce themselves

Status: **DELIVERED** (2026-12-28). The live-proof tranche (F-140 split) is
landed below: both acceptance payloads were captured against the deployed
release and are quoted verbatim. This file replaces the NOT DELIVERED record
that shipped in PR #583's code tranche.

## Landed

- PR #583 (`w4/degraded-legs-announce`), merged as
  `ce04ef39de129ea524fffe4e66d2511cd31bbb80`. Merged head `bbd89e6a` had
  all-green CI (Typecheck/lint/tests: success; Bazel: pass, 5m33s).
- Deployed as release `release-20261228-ce04ef39` (tag on the merge commit).
  Deploy preflight (enforce): **pass — 6 ok / 4 warn / 0 error**
  (`preflight-receipt release=ce04ef39de129ea524fffe4e66d2511cd31bbb80 result=pass ok=6 warn=4 error=0`).
  `/opt/agent-substrate/current` → `releases/ce04ef39de129ea524fffe4e66d2511cd31bbb80`;
  production substrate-mcp on 127.0.0.1:7410 healthy after the swap.

## Review outcome, stated exactly

- The original authored head (`309e7319`) received a genuine Muse Code
  Review verdict of **5/5** (reviewer 5/5, driver 5/5, 0 findings); the PR
  did not merge on that head because CI was red at that moment (one
  http.test.ts health expectation).
- The review fix-loop then iterated for many rounds against the growing
  cumulative diff. Its last computed verdict comment read reviewer **3/5**,
  driver **0/5** (42 addressed / 57 outstanding at that reading) — the
  driver's rubric kept expanding its findings ledger faster than rounds
  closed it (the W1 rubric-lag pattern, larger). Substantive majors against
  the core contract (F-2/F-3/F-11) were verified addressed in code; F-7/F-10
  are the intended contract change (a healthy reply now carries
  `degraded: false` instead of an absent flag); F-35 (a shadow panel record
  lost in a merge resolution) was restored. Per the F-140 split the loop
  itself recorded this PR as the code tranche with delivery blocked on live
  proof.
- The merge was executed under the owner's standing ruling (2026-12-25
  21:22 AEDT: merge on all-green CI) on head `bbd89e6a`, the first head with
  both CI workflows green after the import-cycle break (cache→docs-search,
  introduced when main advanced) was fixed. The loop's one further round on
  top of that head was set aside by force-resetting the branch to the green
  head so the PR could merge; its findings remain on the PR record. **No
  5/5 is claimed for the merged head.** The genuine 5/5 above applies to the
  original authored head only.

## What changed (contract)

- `SearchReply.degraded` (`docs-search.ts`) and `RagLightragResult.degraded`
  (`types.ts`) are required `boolean`, populated at every construction and
  rehydration site; a single rehydration helper (`withInferredDegraded`)
  re-derives the flag on cache/fallback paths so a served answer can never
  carry a stale or absent flag. Fallback replies keep `fallback: "hindsight"`
  and a classified `reason`.
- `docs_lightrag_query` on both transports (stdio `mcp.ts`, HTTP `server.ts`)
  sets `degraded` from the partial-answer signal, reason spread kept.
- `/healthz` docs object (`service.ts` `DocsHealth`): `degraded` rides beside
  `backend` / `state` / `served_by` / `reason` / `at` in every state the
  object takes after a search; while `off` it is `true` (a docs plane that
  is not set up is not healthy).
- `UNTRUSTED_DOCS_NOTICE` moved to leaf `docs-notice.ts` to break the
  cache→docs-search import cycle the cumulative diff created.
- Tests: the field-population contract is covered for both cases (healthy
  index reply carries `degraded: false`; stalled index past budget serves
  the Hindsight fallback with `degraded: true` and a reason), plus the cache
  rehydration, health-object and golden-harness expectations.

## Live acceptance (release-20261228-ce04ef39, 2026-12-28)

### Healthy — primary serving, production instance (127.0.0.1:7410)

`docs_search` — "What is the document index backend for substrate docs
search?" — served by the document index, 10 chunks (first chunk
`source_url`: `file:///root/src/repos/agent-substrate/.wt/guest/docs/docs-search-ingest.md`).
The reply's field section, verbatim:

```json
{
  "backend": "index",
  "degraded": false
}
```

Production `/healthz` docs object after the deploy, verbatim:

```json
{"backend": "index", "state": "ok", "degraded": false, "served_by": "index", "at": "2026-12-28T04:53:23.489Z"}
```

### FALLBACK — controlled real timeout of the primary leg

A second instance of the deployed release build was run on port 7411 with
the production env files plus one override, `SUBSTRATE_DOCS_SEARCH_BUDGET_MS=1`
— a real 1 ms shared docs deadline the index leg cannot meet, so the index
step genuinely timed out and Hindsight served. Production (7410) was never
reconfigured and stayed `state: "ok"` throughout; the test instance was
stopped afterwards. The same `docs_search` question returned 4 chunks, all
Hindsight-served (first chunk `source_url`:
`hindsight:sub-claude-code/5650e6e1-9f97-4b37-8789-e3fe0bb3dc07`). The
reply's field section, verbatim:

```json
{
  "backend": "hindsight",
  "degraded": true,
  "reason": "deadline (1 ms docs budget)",
  "fallback": "hindsight"
}
```

The test instance's `/healthz` docs object after that search, verbatim:

```json
{"backend": "index", "state": "degraded", "degraded": true, "served_by": "hindsight", "reason": "timeout", "at": "2026-12-28T04:54:18.364Z"}
```

No silent fallback remains on the docs path: every docs answer names its
serving backend and its degraded state, and a fallback answer names the
reason the primary did not serve.
