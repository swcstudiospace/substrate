<!-- openwiki:v1 {"module":"packages/fleet","sourcesHash":"fddb41934dadf0ec3e72a8704aabc7bff9ca67559273c8fff5bfb8094c52deb8","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/fleet/src/claims.ts","packages/fleet/src/classify.ts","packages/fleet/src/config.ts","packages/fleet/src/conflicts.ts","packages/fleet/src/disk.ts","packages/fleet/src/git.ts","packages/fleet/src/ignored.ts","packages/fleet/src/index.ts","packages/fleet/src/inventory.ts","packages/fleet/src/pool.ts","packages/fleet/src/pr.ts","packages/fleet/src/report.ts","packages/fleet/src/size.ts","packages/fleet/src/testkit.ts","packages/fleet/src/workspace-guard.ts"]} -->
# packages/fleet

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/fleet` is a TypeScript library for discovering git worktrees and deciding, reporting, and guarding against their removal based on gathered facts.

## Interface

- `packages/fleet/src/index.ts` re-exports `classify.ts`, `claims.ts`, `config.ts`, `conflicts.ts`, `disk.ts`, `git.ts`, `ignored.ts`, `inventory.ts`, `pool.ts`, `pr.ts`, `report.ts`, `size.ts`, and `workspace-guard.ts`; `testkit.ts` is not re-exported.
- `packages/fleet/src/claims.ts` exports `LiveClaim`, `ClaimsLookup`, `ClaimsFn`, `ClaimStatus`, `NOT_CHECKED`, `parseClaimsBody`, `claimStatus`, `CLAIM_CONCURRENCY`, and `sessionOfClaims`; `report.ts` calls `claimStatus` and `sessionOfClaims`, and `classify.ts` consumes `ClaimStatus`.
- `packages/fleet/src/classify.ts` exports `PruneClass`, `PruneClassification`, `PruneContext`, and `classifyForPrune`, which takes a `WorktreeInfo`, a context, and an optional `ClaimStatus` defaulting to `NOT_CHECKED`.
- `packages/fleet/src/inventory.ts` exports `parseWorktreePorcelain`, `listWorktrees`, `reloadWorktree`, `discoverRepos`, `inspectWorktree`, `collectInventory`, `localRepoLabel`, `resolveDefaultRef`, `createPrShared`, and related types; `disk.ts` and `workspace-guard.ts` call its functions internally.
- `packages/fleet/src/conflicts.ts` exports `changedFiles`, `forecastConflicts`, `suggestMergeOrder`, `parseGitVersion`, `supportsMergeTree`, and `parseStatusZ`; `inventory.ts` calls `changedFiles` when file listing is requested.
- `packages/fleet/src/report.ts` exports `buildReport`, `buildReports`, `claimedSessions`, and report-size constants; `packages/fleet/src/disk.ts` exports `DiskFloorError`, `freeBytes`, `assertDiskFloor`, and `diskPressure`; `packages/fleet/src/workspace-guard.ts` exports `validateWorkspaceRoot`, `workspaceGuard`, and refusal constants.
- `packages/fleet/src/git.ts` exports `spawnRunner`, `spawnGit`, `spawnGh`, and `gitOut`; `packages/fleet/src/pool.ts` exports `mapLimit`; `packages/fleet/src/pr.ts` exports `Gate`, `lookupPr`, and `parsePrList`; `packages/fleet/src/ignored.ts` exports `findIgnoredWork` and `sameContent`; `packages/fleet/src/size.ts` exports `measureTree` and `exclusiveBytes`; `packages/fleet/src/config.ts` exports environment readers `worktreeRootsFromEnv`, `minFreeGbFromEnv`, `idleDaysFromEnv`, and `sessionIdFromEnv`.

## Contracts

- `classifyForPrune` in `packages/fleet/src/classify.ts` returns `never` for primary, cwd-containing, locked, live-claimed, or dirty worktrees, and for unpushed heads unless the head is a merged PR head; it returns `review` for prunable-but-missing worktrees, unverified claims, ignored work, insufficient idleness, or unproven merge status, and `safe` only when no `never` or `review` reason was collected.
- `claimStatus` in `packages/fleet/src/claims.ts` maps a failed lookup to `unverified`, an empty claim list to `none`, and a non-empty list to `live`; `parseClaimsBody` returns `null` for any malformed claim or mismatched `graph_id`, and `sessionOfClaims` returns a session only for a `live` status where every claim has a holder, all holders share one session id, and that id passes `isWorktreeLabel`.
- `spawnRunner` in `packages/fleet/src/git.ts` runs an argv array without a shell, scrubs redirecting `GIT_*` variables, and returns exit code 124 on timeout, 125 on stdout overflow, and 127 on spawn failure instead of throwing.
- `findIgnoredWork` in `packages/fleet/src/ignored.ts` returns `UNKNOWN_IGNORED` when listing fails or budgets on files, visited entries, or time are exhausted, and counts files as work when the primary checkout does not hold identical bytes or link targets.
- `measureTree` in `packages/fleet/src/size.ts` returns null `bytes` and `lastActivityMs` when entry or time caps are hit, counts each hardlinked inode once, and never follows symlinks.
- `workspaceGuard` in `packages/fleet/src/workspace-guard.ts` returns `ok: false` with refusal lines for invalid roots, discovery failures, primary checkouts inside the workspace, loose entries, dirty or unpushed members, submodules, ignored work, or `.planning` changes reported by git.
- `assertDiskFloor` in `packages/fleet/src/disk.ts` throws `DiskFloorError` when free bytes are below the configured floor; `buildReports` in `packages/fleet/src/report.ts` skips rows that `checkWorktreeRow` rejects and packs remaining rows within item and byte limits.

## Connections

- `packages/fleet/src/claims.ts` and `packages/fleet/src/inventory.ts` import from `../../mcp-server/src/worktree-registry.ts`; `packages/fleet/src/report.ts` also imports `checkWorktreeRow` and limits from that file and `graphIdForWorktree` from `../../collectors/src/worktree-graph.ts`.
- Modules depend on Node APIs (`node:fs`, `node:path`, `node:crypto`) and on `Bun.spawn`/`Bun.Subprocess` in `packages/fleet/src/git.ts` and `Bun.spawnSync` in `packages/fleet/src/testkit.ts`.
- Internal wiring: `inventory.ts` uses `pool.ts`, `pr.ts`, `ignored.ts`, `size.ts`, and `conflicts.ts`; `conflicts.ts`, `report.ts`, and `workspace-guard.ts` use `pool.ts`; `disk.ts` uses `inventory.ts`.

## Review notes

- Check that any new removal path routes through `classifyForPrune` with a real `ClaimStatus` rather than the `NOT_CHECKED` default, and that `unverified` never reaches `safe`.
- Check that changes to `WorktreeInfo` fields in `packages/fleet/src/inventory.ts` update `classify.ts` and `report.ts` together, since both consume the same gathered facts.
- Check budget and cap changes in `ignored.ts` and `size.ts` for their failure direction: exhaustion must produce unknown results, not empty ones.
- Check `git.ts` changes for the scrubbed environment list, timeout and output caps, and the invented exit codes callers rely on.
- Check `workspace-guard.ts` ordering and determinism, since refusals are sorted and every member is probed even when earlier refusals exist.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/deps.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `scripts/doctor-runtime.ts`

## Files

- `packages/fleet/src/claims.ts`
- `packages/fleet/src/classify.ts`
- `packages/fleet/src/config.ts`
- `packages/fleet/src/conflicts.ts`
- `packages/fleet/src/disk.ts`
- `packages/fleet/src/git.ts`
- `packages/fleet/src/ignored.ts`
- `packages/fleet/src/index.ts`
- `packages/fleet/src/inventory.ts`
- `packages/fleet/src/pool.ts`
- `packages/fleet/src/pr.ts`
- `packages/fleet/src/report.ts`
- `packages/fleet/src/size.ts`
- `packages/fleet/src/testkit.ts`
- `packages/fleet/src/workspace-guard.ts`
