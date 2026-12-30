# 171-01 summary

Commit `32997114` (phases 170-171) on local main; milestone head `77a0ebf4`; PR swcstudiospace/substrate#680.
Paths are under `packages/mcp-server/src`.

## What landed

- Receipt dedup: `dataplane/server-receipts.ts` (`hold`, `reported`, member/call-id/digest matching, 10 s hold);
  `service.ts` holds an authenticated member receipt on the gated emit path. Active only with
  `SUBSTRATE_TOOL_RECEIPTS` on (default off). No new flag, route or tool.
- Contract tests: `dataplane/receipts.test.ts` (201-character `call_id`, unknown keys).
- Bounded sweeps: new `dataplane/features/rotation.ts`; CF-LEDGER-08 (12 creations, 24 checks per run);
  CF-PLANES-05 (25 findings, 25 records); CF-PLANES-07 (500 graphs discovered, 100 due checks, 20 verifications, 30 s budget).

## After verification (uncommitted)

- A receipt from a `<member>:` session is a member report whatever it calls the tool, so `mcp__ultrathink-plane__*` is held.
- `dataplane/contracts.ts` attributes OMP's `mcp__<server>_<tool>` names and takes the member's prefix off the tool's own name
  (`ownToolName`); `mutatingTool` judges such a name by the same rule, and `memory_search` is read-only.
- A harness capture of a shell-mounted call is matched without the argument digest or call id.

## Open

No code gap in BD-171-01. Warnings (grouped shell mounts, direct calls with a `command` argument) are in `171-VERIFICATION.md`.

## Owner steps

- Deploy with `SUBSTRATE_TOOL_RECEIPTS=on`.
- Set `ULTRATHINK_HOST` on each harness host: the dedup matches within one surface.
- Watch the three sweeps on the live server against the 60 s slot.
- Land swarm#276 (its adapter was not read).
