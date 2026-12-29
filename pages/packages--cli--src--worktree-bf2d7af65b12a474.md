<!-- openwiki:v1 {"module":"packages/cli/src/worktree","sourcesHash":"3e8b522e2d6172b8b3d92a8439ed1bd2681421e80ada341a95096cf7b54baa35","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/cli/src/worktree/args.ts","packages/cli/src/worktree/command.ts","packages/cli/src/worktree/deps.ts","packages/cli/src/worktree/merge-back.ts","packages/cli/src/worktree/scope.ts"]} -->
# packages/cli/src/worktree

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/cli/src/worktree` implements the `substrate worktree` command, including argument parsing, repository-scope checks, fleet inspection, reporting, pruning, provisioning, guarding, and merge-back recording.

## Interface

`packages/cli/src/worktree/args.ts` exports `SUBCOMMANDS`, `Subcommand`, `WorktreeArgs`, `ParseResult`, and `parseWorktreeArgs(argv)`. `parseWorktreeArgs` is called by `runWorktree` before dispatch.

`packages/cli/src/worktree/command.ts` exports `runWorktree(argv, deps)`, `WORKTREE_USAGE`, the `WorktreeDeps` dependency interface, and HTTP adapters `httpReportPoster`, `httpRegistryLister`, `httpClaimsLookup`, and `httpMergeBackNoted`, plus `parseRegistryBody`. `runWorktree` checks for `--help`/`-h`, parses arguments, calls `scopeRefusal`, then dispatches to internal handlers for `list`, `status`, `scan`, `prune`, `conflicts`, `provision`, `disk`, and `guard`; `merge-back` delegates to `commandMergeBack`.

`packages/cli/src/worktree/merge-back.ts` exports `commandMergeBack(args, deps, rootList)`, called only from `runWorktree` after roots are confirmed non-empty.

`packages/cli/src/worktree/scope.ts` exports `LOCAL_SURFACE`, `provisionTarget`, and `scopeRefusal`. `provisionTarget` is used by both the scope check and `provision` in `packages/cli/src/worktree/command.ts`.

`packages/cli/src/worktree/deps.ts` exports `worktreeDeps`, `substrateUrl`, `requestTimeoutMs`, `DEFAULT_URL`, and `DEFAULT_TIMEOUT_MS`. `worktreeDeps` constructs the concrete `WorktreeDeps` used by `runWorktree`, wiring the HTTP adapters above.

## Contracts

`parseWorktreeArgs` rejects a missing or unknown subcommand, any flag outside the per-subcommand allowlist in `ALLOWED`, a boolean flag given `=value`, and a value flag with a missing, empty, or `--`-prefixed separate value. Repeated `--root` values accumulate into `roots`; other repeated value flags overwrite. Only `guard` and `merge-back` collect positionals.

`runWorktree` returns `2` for parse errors and scope refusals, `0` on success, and `1` where a handler reports failure. Most handlers return `2` via `usageError` when no root is configured, resolving roots from deduplicated resolved `--root` values or `worktreeRootsFromEnv`.

`scopeRefusal` returns a refusal when `repoScopeFromEnv` fails to parse; when scope is not enforced it returns `null`. When enforced, `firstRefusal` checks the `--repo` value, each root, `provision`'s checkout and target, `guard` directories, and each `merge-back` path before the command runs, and emits a warning event for a refusal.

In `packages/cli/src/worktree/command.ts`, `prune` without `--execute` only reports. With `--execute`, each initially `safe` worktree is reloaded and re-inspected, checked for nested linked worktrees, rechecked against claims, and passed through `workspaceGuard` unless its real path is in the parsed `SUBSTRATE_WORKTREE_GUARD_ALLOW` set, before `git worktree remove` runs without `--force`; the first removal or guard failure stops the loop. A ledger emit result other than `stored` is reported on stderr after removal. `scan --report` rejects `--session`/`--keep-sessions` without `--report`, validates session labels with `isWorktreeLabel`, fails the report when registry keeping fails or the listing is truncated, and stops posting at the first failed `postReport`. `provision` requires `--repo` and `--branch`, rejects branch names starting with `-` or failing `git check-ref-format`, requires a git repository and a disk-floor pass, then runs `git worktree add -b`.

In `packages/cli/src/worktree/merge-back.ts`, `decide` refuses the primary checkout, a missing directory, a dirty worktree, an unpushed head not in `pr_merged_heads`, a head not proven merged via the default branch or a matching merged pull request, any ignored work, a live claim, or an unverified claim; a head/branch change before emission also refuses. With `--execute`, an already-noted head is counted as recorded without emitting, and an unanswerable `mergeBackNoted` lookup refuses that path. Each path is processed under a per-worktree lock file.

`httpMergeBackNoted` in `packages/cli/src/worktree/command.ts` first queries by the head key, then pages `/events/query` backwards up to 50 pages of 200, returning `{ ok: false }` when paging cannot settle the answer, subject to the post-cutover keyed-read case in the code.

## Connections

The module depends on `packages/fleet/src/index.ts` for inventory, inspection, classification, claims, disk, and guard operations; `packages/collectors/src/worktree-graph.ts` and `packages/collectors/src/emit.ts` for graph identity and event emission types; `packages/mcp-server/src/worktree-registry.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts` for limits, scope authorization, and event shapes; `packages/worktree-snapshot/src/index.ts` for the merge-back lock; `packages/cli/src/token.ts` via `packages/cli/src/worktree/deps.ts` for the bearer token; and Node `node:fs`/`node:path` for real-path and path resolution.

## Review notes

Check that any new flag is added to `VALUE_FLAGS` or `BOOLEAN_FLAGS` and to every intended subcommand in `ALLOWED`, and that repeated-flag behaviour is intended. Check exit-code changes against the `0`/`1`/`2` split, especially failures currently mapped to `usageError`. When touching claims, registry, or ledger lookups, verify failures still become refusals or `review`/`unverified` outcomes rather than empty results. When touching `prune --execute`, confirm the reload, nested-worktree, claim, and guard checks still run in that order before removal and that the first failure still stops the run. When touching `merge-back`, confirm the lock is held across the decision, recheck, noted-lookup, and emit.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/index.ts`
- `packages/mcp-server/src/delta-resident.ts`
- `scripts/worktree-report.ts`

## Files

- `packages/cli/src/worktree/args.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/deps.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`
