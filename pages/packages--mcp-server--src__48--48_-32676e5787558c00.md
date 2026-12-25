<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/48)","sourcesHash":"2a1aa579e1d01d05b2b3963d9c96967a3239926309f5a853bfcffe06fafe66b7","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/worktree-registry.ts","packages/mcp-server/src/write-guard.ts"]} -->
# packages/mcp-server/src (48/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase validates and stores host-reported git worktree records and scores memory text for instruction-like patterns.

## Interface

In `packages/mcp-server/src/worktree-registry.ts`:

- Constants bound the protocol and inputs: `WORKTREE_REPORT_PROTOCOL`, `WORKTREE_REPORT_MAX_ITEMS`, `WORKTREE_REPORT_MAX_BYTES`, `WORKTREE_PATH_MAX_CHARS`, `WORKTREE_TEXT_MAX_CHARS`, `WORKTREE_FILES_MAX`, `WORKTREE_FILE_MAX_CHARS`, `WORKTREE_BRIEF_CANDIDATES_MAX`, list limits `WORKTREE_LIST_DEFAULT_LIMIT`/`WORKTREE_LIST_MAX_LIMIT`, defaults `DEFAULT_WORKTREE_REGISTRY_TTL_S`/`DEFAULT_WORKTREE_IDLE_DAYS`, and enums `WORKTREE_REGISTRY_MODES`, `WORKTREE_PR_STATES`, `WORKTREE_LIST_STATES`.
- Types define the data flow: `WorktreeRecord`, `ReportedWorktree`, `WorktreeReport`, `StoredWorktree`, `WorktreeCandidate`, `WorktreeCandidateQuery`, `WorktreeListQuery`, `WorktreeStoreReport`, `WorktreeStoreFilter`, `Parsed<​T>`, `RawWorktreeListQuery`, `WorktreeRefusal`, `WorktreeReportOutcome`, `WorktreeListOutcome`.
- `WorktreeRegistryStore` is the store interface with `report`, `list`, and `candidates`; `PgWorktreeRegistry` implements it. Its constructor takes a `SQL` handle and a `RunUnderGate` callback.
- `validateWorktreeReport` and `checkWorktreeRow` validate report bodies and single rows. `parseWorktreeListQuery` validates listing filters. `normalizeWorktreeFiles`, `isWorktreeLabel`, and `staleCutoff` are shared helpers. Within the provided source, `validateWorktreeReport` and `checkWorktreeRow` call the internal `validateWorktree`; no external callers are shown.

In `packages/mcp-server/src/write-guard.ts`:

- `detectInjection(text)` returns a `GuardVerdict`. `GUARD_THRESHOLD` is the flagging cutoff.
- `WriteGuardMode` is `PlaneMode` from the plane kit; `parseWriteGuardMode` delegates to `parsePlaneMode`. `WriteGuardDeps` carries a non-`off` mode and an optional `onVerdict` callback. `GUARD_REFUSAL_REMEDY` is an exported string constant. No caller of `detectInjection` is shown in the provided source.

## Contracts

`validateWorktreeReport` returns `{ok:false, problem}` on the first failure instead of throwing. It requires `protocol` to equal `WORKTREE_REPORT_PROTOCOL`, `host` to match a 1–128 character alphanumeric/dot/underscore/hyphen pattern, `reported_at` to be an ISO 8601 timestamp with offset (normalised via `Date.parse`), and `worktrees` to be an array of at most `WORKTREE_REPORT_MAX_ITEMS` with no repeated `path`.

Each worktree entry requires an absolute `path` with no NUL and at most `WORKTREE_PATH_MAX_CHARS`, a `repo` matching `WORKTREE_REPO_PATTERN` (`owner/name`), `head` as 40 or 64 hex characters (lowercased in output), booleans for `dirty`/`locked`/`primary`, `pr_state` in `WORKTREE_PR_STATES`, and `branch`/`base` either null or labels accepted by `isWorktreeLabel` (non-empty, at most `WORKTREE_TEXT_MAX_CHARS`, no control characters). `ahead`/`behind` must be null or safe integers up to 2,147,483,647; `size_bytes` null or a non-negative safe integer; `last_commit_at` null or a valid ISO timestamp. Optional `session_id`/`graph_id` must be valid labels when present and are omitted from output when absent.

For `files`: absent stays absent, `null` stays `null`, an array over `WORKTREE_FILES_MAX` is refused, and otherwise entries are filtered by `isReportableFilePath` (non-empty, repository-relative, at most `WORKTREE_FILE_MAX_CHARS`, no C0/DEL/C1 controls), deduplicated, and sorted by code unit. `files_truncated` is true only when `files` is an array and the raw value is exactly `true`.

`parseWorktreeListQuery` defaults absent fields (`state: "all"`, `limit: WORKTREE_LIST_DEFAULT_LIMIT`) and refuses present-but-invalid values. A string `limit` must be 1–6 digits before conversion; the final limit must be 1 to `WORKTREE_LIST_MAX_LIMIT`.

`PgWorktreeRegistry.report` runs all upserts and the retention delete inside one `sql.begin` transaction. Upserts conflict on `(host, path)` and update all listed columns except `first_seen_at`. The sweep deletes only rows for the reporting host whose `last_seen_at` precedes `seenAt - ttlS`; it returns `{stored: input.worktrees.length, removed: swept count}`. `list` filters by exact `repo`, optional case-insensitive `repos` membership (an empty list matches nothing), exact `host`, and `state` (`dirty`, or `stale` when `last_commit_at` is non-null and before `staleBefore`), ordered by `last_seen_at` descending then host and path in `"C"` collation, limited by `filter.limit`. `candidates` matches one repository case-insensitively, reparses `changed_files` text through `normalizeWorktreeFiles`, and reports `files_truncated` only when parsed files are non-null and the stored flag is true.

`detectInjection` sums weights of all matching rules and flags when the score reaches `GUARD_THRESHOLD` (1). Rules weighted 1 (`override-instructions`, `role-marker-token`, `exfiltration-directive`) flag alone; the 0.6, 0.5, and 0.4 rules require combination. `reasons` contains rule ids in rule order and no input text.

## Connections

`packages/mcp-server/src/worktree-registry.ts` imports only the `SQL` type from `bun`; `PgWorktreeRegistry` depends on tagged-template queries against a `worktrees` table and on the injected `RunUnderGate` for `worktrees.report`, `worktrees.list`, and `worktrees.candidates`. `packages/mcp-server/src/write-guard.ts` depends on `PlaneMode` and `parsePlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`. Other adapters, routes, and callers are not in the provided source.

## Review notes

Check that any change to caps, patterns, or enums stays consistent across `validateWorktreeReport`, `parseWorktreeListQuery`, and the `PgWorktreeRegistry` queries, since validation and SQL enforce overlapping constraints independently. Verify the transaction still wraps both upserts and the host-scoped sweep together, that the sweep remains scoped to `input.host`, and that ordering and limits are unchanged. For row mapping, confirm `is_primary` still maps to `primary`, optional `session_id`/`graph_id` are omitted when null, and `candidates` still distinguishes absent, null, and empty `files`. For the write guard, test rule changes against the threshold arithmetic (single 1-weight rules versus combinations) and confirm `reasons` never carries input text.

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

- `packages/mcp-server/src/worktree-registry.ts`
- `packages/mcp-server/src/write-guard.ts`
