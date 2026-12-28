<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/50)","sourcesHash":"90e28ef5c45181e38443eb5c794f28abeae5934aa0ed584a97029ffe5c87a684","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/worktree-registry.testkit.ts","packages/mcp-server/src/worktree-registry.ts","packages/mcp-server/src/write-guard.ts"]} -->
# packages/mcp-server/src (50/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` validates and stores host-reported git worktree state in a registry, provides a shared contract test suite for its storage adapters, and scores memory text for instruction-like patterns before storage.

## Interface

`packages/mcp-server/src/worktree-registry.ts` exports limits and enums (`WORKTREE_REPORT_PROTOCOL = 1`, `WORKTREE_REPORT_MAX_ITEMS`, `WORKTREE_REPORT_MAX_BYTES`, `WORKTREE_PATH_MAX_CHARS`, `WORKTREE_TEXT_MAX_CHARS`, `WORKTREE_FILES_MAX`, `WORKTREE_FILE_MAX_CHARS`, `WORKTREE_LIST_DEFAULT_LIMIT`, `WORKTREE_LIST_MAX_LIMIT`, TTL and idle defaults, `WORKTREE_PR_STATES`, `WORKTREE_LIST_STATES`, `WORKTREE_REGISTRY_MODES`, `WORKTREE_REPO_PATTERN`), the types `WorktreeRecord`, `ReportedWorktree`, `WorktreeReport`, `StoredWorktree`, `WorktreeCandidate`, `WorktreeRegistryStore`, `WorktreeStoreReport`, `WorktreeStoreFilter`, `WorktreeListQuery`, `WorktreeCandidateQuery`, `Parsed<​T>`, `WorktreeRefusal`, `WorktreeReportOutcome`, and `WorktreeListOutcome`, the functions `validateWorktreeReport`, `checkWorktreeRow`, `parseWorktreeListQuery`, `normalizeWorktreeFiles`, `isWorktreeLabel`, and `staleCutoff`, and the class `PgWorktreeRegistry` implementing `WorktreeRegistryStore` with `report`, `list`, and `candidates`. `packages/mcp-server/src/worktree-registry.testkit.ts` exports `ContractHarness` and `worktreeStoreContract`, which registers `bun:test` cases against any supplied harness. `packages/mcp-server/src/write-guard.ts` exports `GUARD_THRESHOLD = 1`, `detectInjection`, `parseWriteGuardMode`, `GUARD_REFUSAL_REMEDY`, and the types `GuardVerdict`, `WriteGuardMode`, and `WriteGuardDeps`.

## Contracts

`validateWorktreeReport` returns `{ ok: false, problem }` on the first failure: body must be a non-array object, `protocol` must equal `1`, `host` must match the host pattern, `reported_at` must match and parse as ISO 8601 with an offset (normalised via `toISOString`), and `worktrees` must be an array of at most 500 entries with no repeated `path`. Each entry requires an absolute `path` of at most 1024 characters without NUL, `repo` matching `owner/name`, `head` of 40 or 64 hex characters (lowercased in the result), boolean `dirty`/`locked`/`primary`, a `pr_state` in `WORKTREE_PR_STATES`, and `branch`/`base`/`last_commit_at`/`ahead`/`behind`/`size_bytes` each either null or within their checked shapes; `session_id` and `graph_id`, when present, must be non-empty single-line strings of at most 255 characters. Optional `session_id`/`graph_id` are omitted from the parsed value when absent, not set to null. `files` may be absent, null, or an array of at most 200 entries; `normalizeWorktreeFiles` drops non-strings, empty, absolute, over-400-character, and control-containing entries, deduplicates, and sorts by code unit, and `files_truncated` is kept only when `files` is an array and the flag is exactly `true`. `parseWorktreeListQuery` defaults absent fields to `repo: null`, `host: null`, `state: "all"`, `limit: 100` and refuses any present-but-invalid field, with `limit` accepted as a 1–6 digit string or number in 1..500.

`PgWorktreeRegistry.report` runs under the gate as `worktrees.report`, inside one `sql.begin` transaction upserts each worktree on conflict `(host, path)` (preserving `first_seen_at`, refreshing `last_seen_at` to `seenAt`), stores `files` as JSON text or null when absent or null, then deletes only the reporting host's rows with `last_seen_at` earlier than `seenAt - ttlS * 1000`, returning `{ stored, removed }`. `list` filters by exact `repo`, case-insensitive membership in `repos` (null meaning unfiltered), exact `host`, and `state`, where `stale` requires a non-null `last_commit_at` before `staleBefore`; it orders by `last_seen_at` descending, then host and path with `C` collation, applies `limit`, and returns rows without `files`. `candidates` matches one repository case-insensitively with the same ordering and limit, parses `changed_files` text back through `normalizeWorktreeFiles` (null when missing, unparseable, or not an array), and sets `files_truncated` only when files are non-null and the stored flag is true. `worktreeStoreContract` encodes these behaviours as executable cases: field-for-field round-trip, in-place update dropping omitted attribution, retention sweep only after the window and only for the reporting host, refreshed rows surviving the sweep, empty reports still sweeping, dirty/stale filtering, `[]` versus `null` versus absent `files` staying distinct, and newer reports clearing earlier `files`.

`detectInjection` in `packages/mcp-server/src/write-guard.ts` sums the weights of all matching rules and returns `flagged` when the score reaches `GUARD_THRESHOLD`, with `reasons` holding rule ids in rule order; the three weight-1 rules flag alone, while weaker rules (0.6, 0.5, 0.4) flag only in combination.

## Connections

`packages/mcp-server/src/worktree-registry.ts` depends only on the `SQL` type from `bun` at runtime through the injected `sql` object and the injected `RunUnderGate`, and reads and writes the `worktrees` table. `packages/mcp-server/src/worktree-registry.testkit.ts` depends on `bun:test`, `defined` from `packages/mcp-server/src/test-support.ts`, and the store types from `packages/mcp-server/src/worktree-registry.ts`. `packages/mcp-server/src/write-guard.ts` depends on `PlaneMode` and `parsePlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`, which `parseWriteGuardMode` calls with the name `SUBSTRATE_WRITE_GUARD`.

## Review notes

Check any change to the patterns, caps, or `normalizeWorktreeFiles` against both validation and the Postgres read-back path, since `filesFromText` re-normalises stored JSON. Check that `report` still upserts before sweeping inside the single transaction, that the sweep stays scoped to the reporting host, and that `list` repo matching (case-sensitive) versus `candidates` and `repos` matching (case-insensitive) is intentional. Check that absent, null, and empty `files` remain distinguishable end to end, and that omitted `session_id`/`graph_id` stay absent rather than null. For `packages/mcp-server/src/write-guard.ts`, check rule weights against `GUARD_THRESHOLD` so no combination silently crosses or stops crossing the flag boundary, and that `reasons` still carries ids only.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/worktree-registry.testkit.ts`
- `packages/mcp-server/src/worktree-registry.ts`
- `packages/mcp-server/src/write-guard.ts`
