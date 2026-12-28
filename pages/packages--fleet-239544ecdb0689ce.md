<!-- openwiki:v1 {"module":"packages/fleet","sourcesHash":"5a9bcbf786bb206f7a62564ed8e6d6116cd07d7dc1c3ce5edf9f60b7d37f1ef9","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/fleet/src/claims.ts","packages/fleet/src/classify.ts","packages/fleet/src/config.ts","packages/fleet/src/conflicts.ts","packages/fleet/src/disk.ts","packages/fleet/src/git.ts","packages/fleet/src/ignored.ts","packages/fleet/src/index.ts","packages/fleet/src/inventory.ts","packages/fleet/src/pool.ts","packages/fleet/src/pr.ts","packages/fleet/src/report.ts","packages/fleet/src/size.ts","packages/fleet/src/testkit.ts","packages/fleet/src/workspace-guard.ts"]} -->
# packages/fleet

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This library inventories git worktrees under configured roots and gathers facts to classify them for pruning, forecast merge conflicts, report them to a registry, and guard workspace removal.

## Interface

- `packages/fleet/src/index.ts` re-exports all public modules except `packages/fleet/src/testkit.ts`.
- `packages/fleet/src/inventory.ts`: `discoverRepos`, `listWorktrees`, `reloadWorktree`, `inspectWorktree`, `collectInventory`, and `localRepoLabel` produce `WorktreeInfo`; `collectInventory` calls the other inventory functions, and `diskPressure` and report builders consume its output.
- `packages/fleet/src/classify.ts`: `classifyForPrune(info, ctx, claim)` returns `PruneClassification` with class `safe`, `review`, or `never`.
- `packages/fleet/src/claims.ts`: `parseClaimsBody`, `claimStatus`, and `sessionOfClaims` interpret an injected `ClaimsFn`; `claimedSessions` in `packages/fleet/src/report.ts` calls the latter two.
- `packages/fleet/src/conflicts.ts`: `changedFiles`, `forecastConflicts`, `suggestMergeOrder`, `parseGitVersion`, `supportsMergeTree`, `parseStatusZ`, and `parseMergeTree`; `inspectWorktree` reuses `changedFiles` when `files` is requested.
- `packages/fleet/src/report.ts`: `buildReport`, `buildReports`, and `claimedSessions` build `WorktreeReport` bodies bounded by `MAX_REPORT_WORKTREES` and `MAX_REPORT_BYTES`.
- `packages/fleet/src/disk.ts`: `assertDiskFloor` throws `DiskFloorError`; `diskPressure` returns free space and sized worktrees.
- `packages/fleet/src/workspace-guard.ts`: `validateWorkspaceRoot` and `workspaceGuard` return ordered refusal strings.
- `packages/fleet/src/config.ts`: `worktreeRootsFromEnv`, `minFreeGbFromEnv`, `idleDaysFromEnv`, and `sessionIdFromEnv` read an injected environment object.
- `packages/fleet/src/git.ts`: `spawnRunner`, `spawnGit`, `spawnGh`, and `gitOut` provide the injected `GitRunner`/`CommandRunner` used throughout. `packages/fleet/src/pr.ts` provides `lookupPr`, `parsePrList`, and `Gate`. `packages/fleet/src/pool.ts` provides order-preserving `mapLimit`. `packages/fleet/src/size.ts` provides `measureTree` and `exclusiveBytes`. `packages/fleet/src/ignored.ts` provides `findIgnoredWork` and `sameContent`.

## Contracts

- `packages/fleet/src/classify.ts` returns `never` for primary, cwd-containing, locked, dirty, live-claimed, or unpushed worktrees; a missing prunable directory returns `review`; `safe` requires no `never` or `review` reasons, including idle thresholds and merged proof by default-branch ancestry or merged PR head.
- `packages/fleet/src/claims.ts` maps a failed lookup to `unverified`, an empty list to `none`, and any claim to `live`; `sessionOfClaims` returns a session only when every claim has the same holder and `isWorktreeLabel` accepts it.
- `packages/fleet/src/git.ts` never throws for spawn failure, timeout, or output overflow; it returns codes `127`, `124`, or `125` with empty stdout.
- `packages/fleet/src/inventory.ts` sets `dirty: true` when `git status` fails, and leaves unreadable facts as `null` or empty rather than assuming values.
- `packages/fleet/src/ignored.ts` and `packages/fleet/src/size.ts` return sentinel or `null` results when file, entry, or time budgets are exhausted.
- `packages/fleet/src/workspace-guard.ts` returns `ok: true` only when `refusals` is empty; failed probes each add a refusal.
- `packages/fleet/src/report.ts` skips individual rows failing `checkWorktreeRow` and splits bodies by item count and UTF-8 byte length.

## Connections

- `packages/fleet/src/claims.ts`, `packages/fleet/src/inventory.ts`, and `packages/fleet/src/report.ts` import from `../../mcp-server/src/worktree-registry.ts`; `packages/fleet/src/report.ts` also imports `graphIdForWorktree` from `../../collectors/src/worktree-graph.ts`.
- Modules depend on Node builtins (`node:fs`, `node:path`, `node:crypto`), `Bun.spawn`/`Bun.Subprocess` in `packages/fleet/src/git.ts` and `packages/fleet/src/testkit.ts`, and external `git` and `gh` processes via injected runners.

## Review notes

- Check NUL-delimited parsing in `parseWorktreePorcelain`, `parseStatusZ`, and porcelain handling when paths contain newlines.
- Check that `null`, empty, and sentinel values keep their distinct meanings in `WorktreeInfo.files`, `Measurement`, and `UNKNOWN_IGNORED`.
- Check realpath-based containment in `classifyForPrune` and `workspaceGuard` when symlinks cross roots.
- Check `Gate` slot handover and `mapLimit` ordering under concurrency changes.
- Check report byte accounting, including the envelope and comma bytes, against route limits.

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
