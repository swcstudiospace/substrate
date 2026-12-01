# Phase 98 VERIFICATION — Trace ids and drift in every brief

Branch `gsd/v1-11-98-traceids` (stacked on 97). Commit 95ddb70 (+748/-28).

## What shipped

- Per-brief trace id (`tr_` + 26 chars): `X-Substrate-Trace` header on REST (200 + 304), `trace_id` in MCP body, `past_trace_ids` bounded to last 5 on both doors, junk-tolerant (fresh chain, never error). Explicit params, not If-None-Match (a 304 carries no text yet still mints+links — documented).
- Drift section in the brief (new `drift` section id, priority 2, omit-label "drift"): ledger-behind derived live from this compose's own ledger read (failed→behind, ok→current, no Greptime→unknown+omitted); journal/unsynced/lastSync unwired at this layer (client journal lives in worktree; follow-up wires client-reported state). All-unknown snapshot omits the section → unwired layers byte-identical.
- LightRAG: 2000-code-point cap (truncate-with-suffix, refusal only for empty) at the single choke point + SHA-256 fingerprint (hash/lengths/truncated/mode/topK) on every query outcome; in-bound behavior byte-identical (pre-existing wire assertions untouched).
- ETag/304 semantics preserved (U1's key decision: REST body carries no trace because the text is the ETag input).

## Verification

- `tsc --noEmit`: clean (after 4 fix-ups: drift spread-dup, header-possibly-undefined ×2, exactOptionalPropertyTypes fingerprint, dropped-brace truncations ×2, seq base, schema junk-tolerance, journal atomicity).
- Brief union 119/119 → post-hookup 356/356 (brief, profile, fast-path, drift, mcp.brief, sessions, cache); planes 224/224; search+recall 208/209 with the 1 failure proven pre-existing (see below).
- `docs_search` metrics test timeout (5s): SLOW not hung — 9.67s on phase-98 tree vs 9.56s on phase-97 tree. Pre-existing environmental slowness (loaded VPS), identical both sides. Not raised/touched (another team's test, out of scope).
- One lost line in review: my first profile edit clobbered `decisions: 3` — caught by tsc, restored, verified in final map read.
- Accepted wording note: partial-unknown human line says "none detected" (means: no KNOWN bad signal; machine lines show the unknowns). Revisit if operators find it overconfident.
