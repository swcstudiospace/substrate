# Phase 23: Claim mirror and DoD gate - Plan

**Goal:** Re-prove MIRROR-08 live on SWC-467 at current HEAD and remove dead `notion.ts updatePage` (W1) while keeping MIRROR-01..07 frozen.

**Mode:** gap-closure

**Scope:** Only `.planning/milestones/v1.8-phases/23-claim-mirror-and-dod-gate/23-VERIFICATION.md` plus stale path/wording fixes in that dir, AND gap-closure product files `packages/mcp-server/src/notion.ts` (remove dead `updatePage`) and `packages/mcp-server/src/notion.test.ts` (repoint D-07 allowlist tests at `writeShaped`); NO changes to `mirror.ts`, `dod-gate.ts`, `linear.ts`, `service.ts`, `mcp.ts`, `index.ts`, `config.ts` (verified, frozen).

**Steps:**

1. Refresh static re-verification of truths 1-4 (no writes): run `cd packages/mcp-server && bun test src/dod-gate.test.ts src/linear.test.ts src/notion.test.ts src/mirror.test.ts`, then `cd packages/mcp-server && bun test src/service.test.ts -t "D23\|mirror\|dod\|DoD\|graph_find\|issue_get"`, then `ls docs/runbooks/mirror-proof.md` to confirm the MIRROR-08 runbook exists.
2. Gap-closure W1 cleanup (files: `packages/mcp-server/src/notion.ts`, `packages/mcp-server/src/notion.test.ts` only): delete dead `updatePage` production method and repoint its D-07 allowlist tests at `writeShaped`; then run `cd packages/mcp-server && bun test src/notion.test.ts` and `cd packages/mcp-server && bunx tsc --noEmit` to confirm no behavior change.
3. Operator-window live MIRROR-08 proof (no repo writes; touches only production SWC-467, its Notion Agent Task Graph row, connector `:8792`): execute `docs/runbooks/mirror-proof.md` sequence — claim → refused second-surface claim → release → complete without dod → complete with dod — checking zero `lease_id` in any tracker field and each step within 60 s.
4. Record results (file: `.planning/milestones/v1.8-phases/23-claim-mirror-and-dod-gate/23-VERIFICATION.md` only): update `status`/`score`/criterion-5 evidence and MIRROR-08 row; keep `status: human_needed` with the live-run item carried over if the operator window did not occur.

**Acceptance:** `bun test src/dod-gate.test.ts src/linear.test.ts src/notion.test.ts src/mirror.test.ts` 84 pass + `bun test src/service.test.ts -t "D23|mirror|dod|DoD|graph_find|issue_get"` 42 pass + `bunx tsc --noEmit` clean; `23-VERIFICATION.md status` honest (`verified` only with live MIRROR-08 evidence at HEAD, else `human_needed` carry-over for criterion 5 plus W1 resolved).

**AI-SPEC verdict:** N/A — no new AI capability; this phase re-verifies deterministic claim-mirror/DoD wiring plus one dead-code cleanup.

**Research note:** Re-verification must confirm truths 1-4 still hold at HEAD (`relateEdges`/`MirrorSuccess`/`issueRelations` additive drift untouched), W1 `updatePage` has no production caller, and MIRROR-08 live evidence is at current HEAD (2026-10-12 pass not carried forward).

**Patterns note:** No new code — reuse `writeShaped` production path and the archived v1.3 MIRROR-08 runbook unchanged.
