---
phase: 171-v123-backlog-debt
verified: 2026-12-29T17:00:00Z
status: passed
score: "3/3 requirements met in the repository, live checks passed 2026-12-30"
verified_on: "local main 77a0ebf4 plus the uncommitted gap closure in the working tree (files read; no test, tsc or lint run here)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "2/3 requirements met in the repository"
  gaps_closed:
    - "BD-171-01 G1: Ultrathink Plane reports are held and matched to Omp's report"
    - "BD-171-01 G2: Omp's mcp__<server>_<tool> names are attributed and matched"
    - "BD-171-01 G3: shell-mounted captures match without the argument digest"
  gaps_remaining: []
  regressions: []
human_verification: []
covered_files: [".planning/phases/171-v123-backlog-debt/171-01-PLAN.md", ".planning/phases/171-v123-backlog-debt/171-01-SUMMARY.md", "packages/mcp-server/src/dataplane/contracts.test.ts", "packages/mcp-server/src/dataplane/contracts.ts", "packages/mcp-server/src/dataplane/server-receipts.test.ts", "packages/mcp-server/src/dataplane/server-receipts.ts", "packages/mcp-server/src/service.ts"]
covered_digest: "v4:sha256:94629312768342e5525afa80828cd116b9a32d916e5e982c92a14c248a1177e8"
---

# Phase 171: Backlog debt from v1.23 — Verification

**Goal:** close the code-closable items of the v1.23 audit that have production effect.

## Gates

Not run by this re-verification. The orchestrator reports 877 targeted tests passed, with the one `mutatingTool` failure fixed and
re-passed; it runs tsc and lint itself. Evidence here is source and test titles read in the working tree.

## Requirements

Paths are under `packages/mcp-server/src` unless they start with `packages/` or `.planning/`.

| ID | Status | Evidence |
|---|---|---|
| BD-171-01 stored and routed once | met | Wired: `service.ts:2348` (`ServerReceipts` when `toolReceipts`), `:4305` `hold`, `:4334` `reported` (now passes `session_id`); REST `/events` and `events_emit` pass `gate: true` and the writer (`server.ts:1429`, `mcp.ts:957`). Test `event-idempotency.test.ts:1176`; gaps G1 to G3 below |
| BD-171-02 two acceptance lines tested | met | `dataplane/receipts.test.ts:35` (200 accepted, 201 refused as `call_id`), `:40` (unknown keys dropped) |
| BD-171-03 bounded sweeps with progress | met | `dataplane/features/rotation.ts`. CF-LEDGER-08: `features/ledger/supplements.ts:16-17,84,89` (12 creations with a cursor past refused hours, 12 newest plus 12 rotating checks); test `features/ledger/anchors.test.ts:71`. CF-PLANES-05: `features/planes/repair.ts:170-172`; test `reconcile.test.ts:176`. CF-PLANES-07: `features/planes/chain.ts:10-17` (paged discovery, 100 due checks, 20 oldest verifications, first always run, 30 s budget); tests `stores.test.ts:24,47`. The three `features/…` paths are under `dataplane/` |

## Closed gaps

| Gap | Fix | Pinned by |
|---|---|---|
| G1 Ultrathink Plane stored twice | `dataplane/server-receipts.ts:61-62` treats a `<member>:` session as a member report; used by `hold` (`:151`) and `reported` (`:172`). The emitter sends `ultrathink:<id>` (claude-ultrathink `src/substrate/tool-receipts.ts`, `offerReceipt`). `dataplane/contracts.ts:88` reduces `ultrathink_plane_plane_board` to `plane_board` | `dataplane/server-receipts.test.ts:121` "Ultrathink's mount-named Plane report gives way to Omp's report of the same call" |
| G2 OMP `mcp__<server>_<tool>` not attributed | `contracts.ts:65-71` single-underscore prefixes (hyphen and underscore server forms); `:86-103` `OWN_PREFIXES` and `ownToolName`, used by `identityOf` (`server-receipts.ts:67`); `mutatingTool` `contracts.ts:139-145` | `server-receipts.test.ts:129` "Omp's single-underscore names match the member's and the server's receipts, one call each"; `contracts.test.ts:28-33`, `:44` |
| G3 shell-mounted calls stored twice | `server-receipts.ts:66` marks a harness capture with an `mcp__` tool and a `command` key as shell; `:49-55` `sameCall` then matches on surface, member and tool | `server-receipts.test.ts:140` "a shell-mounted capture matches without the digest and answers for one call only" |

## Warnings (not counted as gaps)

- Grouped shell mounts: `mcp-<server> <group> <command>` is valid (seen for `mcp-substrate memory …`), but `normalizeToolName`
  (`contracts.ts`) takes the first word as the tool, giving `mcp__substrate__memory`. It matches no server receipt, so such a
  call keeps both. The normaliser predates this fix. Whether the Swarm or Realm mounts group their commands was not checked.
- New with G3: the shell mark is "`mcp__` tool with a `command` argument", which a direct MCP call with a real `command`
  argument (for example Realm's shell tool) also meets. Such a call is matched by surface, member and tool only, so among
  concurrent calls of that tool the wrong held receipt can be dropped, or a member-only call within 10 s can be taken for
  the harness's. One harness report still cancels at most one receipt.
- The single-underscore prefixes also attribute a server whose name merely starts with a member's (`mcp__core_…`,
  `mcp__substrate_…` for a server `core-x` or `substrate-x`): OMP's form cannot tell them apart.
- The dedup matches within one surface (`server-receipts.ts:48`). An Ultrathink connector without `ULTRATHINK_HOST`
  declares `claude-code` (audit ULTRA-1), so from another harness both copies are kept. Owner step above.
- With `SUBSTRATE_TOOL_RECEIPTS` off (the default) there is no dedup, while both events are still stored and routed.
- Rotation cursors are in memory. After a restart CF-LEDGER-08 begins at the oldest record again; frequent restarts
  delay the check of late events in older hours (the newest 12 are checked every run).

## Follow-up fixes (after this report)

- Omp's grouped shell form (`mcp-substrate memory write`) now names the served tool, so its receipt matches the
  server's and a read-only `memory recall` passes a steering pause (`contracts.ts` `normalizeToolName`,
  `contracts.test.ts`). Grouped forms of other servers are still left as written.
- Gates on the fixed tree: 614 targeted tests pass, `tsc --noEmit` exit 0, Biome exit 0.

## Live checks (2026-12-29)

- `SUBSTRATE_TOOL_RECEIPTS=on`: migration 74's table holds one server receipt per MCP call. The per-harness check
  (one receipt per call with client capture on) and the sweep durations are still open.

## Live checks (2026-12-30, release `fbec397f`)

- Client capture is on for omp, Muse and Grok (`~/.omp/agent/extensions/substrate-capture.ts`,
  `~/.grok/hooks/substrate-capture*`, the Muse plugin hooks; backups `*.bak-20261230-toolcapture`). One fresh run per
  harness wrote exactly one `tool_call_receipts` row per substrate, Ultrathink and Realm call, and per Swarm call on omp
  (Grok and Muse have no Swarm server). The omp Realm row has no `member`: its extension registers the tool as bare
  `status`. Cursor, Codex and Claude Code were not run.
- Events parked on ledger timeouts landed in the ledger with no receipt row. Fixed in #694: buffered delivery runs
  everything a direct append does.
- CF-PLANES-05 and -07 logged no overrun. CF-LEDGER-08 ran past 60 s after the 07:57 restart: a 15,000-17,000-event
  hour took 65-81 s to read, was read twice per creation, and the run had no budget. Fixed in #694: one read per item, a
  35 s run budget, and hour reads four batches at a time (the 17,201-event hour: 65 s to 23.6 s on the live ledger).
- #694 deployed as `faf7c469` at 11:13 UTC. Of 103 events parked in the ten minutes before the restart, 97 were tool
  receipts and none had a row; of those parked after it, every receipt that had landed had its row (25 of 25). No
  overrun of the three sweeps was logged, but CF-LEDGER-08 runs failed on the open Greptime circuit. At the 5 s
  statement timeout the 05:00 hour read failed both times with the old code and once of twice with the new one.
- Outside this phase, these sweeps also overran after the 07:57 restart, under host load 150-280: CF-LEDGER-02, -03,
  -07, -09, CF-CORPUS-15, CF-OPERATIONS-10, CF-GOVERNANCE-03, CF-LAKEHOUSE-07.
- #697 (collectors send on change; no note for an unattributed call) ended the overload; #696 undid the concurrent hour
  read. #698: an hour with more than 6,000 members is refused before it is read, because its ids cannot fit the 256 KiB
  record; the nine flooded hours (11,580-17,201 events) were being read in full and then refused.
- Sweep slot, passed: after the 16:19 UTC restart on `afc0f5e2` no overrun of CF-LEDGER-08, CF-PLANES-05 or
  CF-PLANES-07 was logged in ten minutes (CF-PLANES-07 transitions show it ran; the server logs overruns, not
  durations). CF-LEDGER-02, -03 and -07, outside this phase, still overran.

_Verifier: Claude (gsd-verifier)_
