<!-- openwiki:v1 {"module":"packages/collectors/src (2/2)","sourcesHash":"9b96735e95364d359f63a797ac44209c41885b7f932c7033323c5d30d225cad6","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/spool-test-env.ts","packages/collectors/src/spool.ts","packages/collectors/src/status.ts","packages/collectors/src/transcript-ref.ts","packages/collectors/src/worktree-graph.ts"]} -->
# packages/collectors/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects events from herdr, git hooks, and the Muse brief writer, parks retryable failures in a bounded on-disk spool, and reports collector state without mutating it.

## Interface

- `packages/collectors/src/herdr.ts` exports `POLL_MS`, `DEBOUNCE_MS`, `attributePane`, `GLOBAL_SUBSCRIPTIONS`, `paneSubscription`, `resolveSocketPath`, `makeLineReader`, `HerdrCollectorOptions`, and `HerdrCollector` (constructed directly or via `HerdrCollector.fromArgs`, driven by `markDirty`, `flush`, `startWatch`, `stop`, `runPass`). `import.meta.main` runs `--once` or `--watch`.
- `packages/collectors/src/install-git-hook.ts` exports `CORPUS_HOOKS`, `CorpusHook`, `CORPUS_BLOCK_BEGIN`, `CORPUS_BLOCK_END`, `corpusHookBlock`, `HOOK_STATES`, `HookState`, `HookReport`, `installCorpusHooks`, and `uninstallCorpusHooks`; its CLI installs the post-commit hook, optionally with `--check` and `--corpus`.
- `packages/collectors/src/muse.ts` exports `POLL_MS`, `MARKER_START`, `MARKER_END`, `MuseCounters`, `RepoRecord`, `MuseState`, `emptyState`, `stateFile`, `loadState`, `saveState`, `repoList`, `pointerBlock`, `ledgerAvailable`, `FetchedBrief`, `fetchBrief`, `writeIfChanged`, `ensurePointer`, `ensureExclude`, `briefPathFor`, `pass`, and `watchRound`.
- `packages/collectors/src/spool.ts` exports caps (`DEFAULT_SPOOL_MAX`, `DEFAULT_SPOOL_MAX_BYTES`, `DEFAULT_SPOOL_TTL_H`, `DEFAULT_SPOOL_MAX_ATTEMPTS`, `MIN_SPOOL_MAX_BYTES`, `SPOOL_BODY_CAP_BYTES`, `IDEMPOTENCY_KEY_PATTERN`), `spoolConfig`, `spoolBackoffMs`, `canonicalJson`, `contentKey`, `SpoolConfig`, `SpoolEntry`, `SpoolCandidate`, `SpoolDropCause`, `SpoolDropReport`, `SpoolDelivery`, `SpoolDrainReport`, `SweepResult`, `SpoolStats`, `SpoolIo`, `EventSpoolOptions`, `AppendResult`, and `EventSpool` with `append`, `drain`, `stats`, `eligible`, `sweepSettled`, `list`.
- `packages/collectors/src/spool-test-env.ts` exports `SPOOL_TEST_ENV_KEYS`, `isolateSpoolEnv`, and `isolatedChildEnv` for tests.
- `packages/collectors/src/status.ts` exports `CollectorCounters`, `RefusedLine`, `StatusSummary`, and `summarize`.
- `packages/collectors/src/transcript-ref.ts` exports `TRANSCRIPT_REF_NULL_REASONS`, `TranscriptRefNullReason`, `TranscriptRefResult`, `cursorTranscriptRef`, `grokTranscriptRef`, and `transcriptRefFor`.
- `packages/collectors/src/worktree-graph.ts` exports `WORKTREE_ROOT`, `worktreeRoots`, and `graphIdForWorktree`.

## Contracts

- `packages/collectors/src/herdr.ts`: `runPass` returns `{emitted: 0, failed: 1}` when the snapshot fetch fails and calls `noteOutage`, which only increments `failed` when not a first run. It posts transitions in order, blocks later transitions for an identity after a non-spooled failure, treats a spooled failure as advancing, and persists via `commitReconcile`/`saveHerdrState`. Passes are single-flight through `pump`; `markDirty` is a no-op after `stop`.
- `packages/collectors/src/install-git-hook.ts`: `hooksDir` distinguishes `not-a-repo` from `unknown` (timeout or git error). A post-commit hook containing `MARKER` is refreshed, a foreign one is left alone. Corpus hooks require exactly one begin marker before one end marker (`intactBlock`); anything else is `foreign` and untouched. `uninstallCorpusHooks` deletes a file only when the remainder is shebang-only.
- `packages/collectors/src/muse.ts`: `repoList` throws on an empty value or a non-absolute entry. `pass` counts `ledger_unavailable` per repo when `ledgerAvailable` is false, skips repos with no slug as `no_slug`, sends a stored ETag only while `BRIEF.md` exists, counts `304` as `unchanged`, and writes `redact(fetched.text)` via `writeIfChanged`. `briefPathFor` returns null for a symlinked or out-of-repo `.substrate`. `ensurePointer` returns `orphan` and leaves `AGENTS.md` untouched when a start marker has no end.
- `packages/collectors/src/spool.ts`: `spoolConfig` clamps invalid environment values to defaults or ceilings with warnings and defaults unknown modes to `off`. `append` returns `{ok: false}` rather than throwing, drops oversize bodies via `onDrop`, and writes under an `O_EXCL` lock stolen only when older than `lockStaleMs`. `read` treats `ENOENT` as empty but throws `SpoolReadError` otherwise, and `compact` re-reads under the lock and merges retry deltas by id. `drain` shares one in-flight pass per instance, flushes every 25 settled entries, and stops after 3 consecutive retryable failures.
- `packages/collectors/src/status.ts`: `summarize` throws on an unparseable `since`, skips non-JSON lines and lines without a string `ts` into `skipped`, and filters refused lines by parsed `ts >= since`.
- `packages/collectors/src/transcript-ref.ts`: each builder returns `{ref: null, reason}` for missing ids, invalid fields, locator mismatch, or unsupported surfaces; candidates are validated by `parseTranscriptRef` in `finish`, and only named fields are copied from input.
- `packages/collectors/src/worktree-graph.ts`: `graphIdForWorktree` returns null for relative paths, the root itself, paths outside every root, and first segments failing `GRAPH_ID`; the first containing root decides.

## Connections

`packages/collectors/src/herdr.ts` uses `node:net`, `isRecord` from `packages/cli/src/guards.ts`, `drainEventSpool`/`postEvent`/`SPOOL_DRAIN_MS` from `packages/collectors/src/emit.ts`, `spoolConfig` from `packages/collectors/src/spool.ts`, `branchFor`/`repoSlug` from `packages/collectors/src/git-context.ts`, and state helpers from `packages/collectors/src/herdr-state.ts`. `packages/collectors/src/muse.ts` depends on `redact` from `packages/mcp-server/src/redact.ts`, `boundedGit`/`branchFor`/`repoSlug`, and `graphIdForWorktree`. `packages/collectors/src/spool.ts` imports only `node:crypto`, `node:fs`, `node:path`, and `EventInput` from `packages/mcp-server/src/types.ts`. `packages/collectors/src/transcript-ref.ts` depends on `parseTranscriptRef`/`SessionEventError` from `packages/mcp-server/src/session-events.ts` and `SURFACES` from `packages/mcp-server/src/types.ts`. `packages/collectors/src/status.ts` reads state files and the refused-emits journal under the state dir and imports `COUNTERS_KEY` from `packages/collectors/src/emit.ts`.

## Review notes

Check herdr changes against one-subscription-per-connection behaviour, debounce/pump single-flight, and that state only advances after `postEvent` outcomes are classified. Check spool changes for lock scope (never held across `deliver`), torn-line handling in `appendLocked`/`read`, and delta merging in `rewriteLocked`. Check hook changes for marker-count edge cases and that `SAFE_PATH` refusals leave placeholders. Check muse changes for ETag freshness tied to `BRIEF.md` existence and for symlink handling in `briefPathFor`.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/render-sync.ts`
- `packages/cli/src/corpus/watch-commands.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/spool.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/deps.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/fleet/src/report.ts`
- `scripts/laneb-proof.ts`

## Files

- `packages/collectors/src/herdr.ts`
- `packages/collectors/src/install-git-hook.ts`
- `packages/collectors/src/muse.ts`
- `packages/collectors/src/spool-test-env.ts`
- `packages/collectors/src/spool.ts`
- `packages/collectors/src/status.ts`
- `packages/collectors/src/transcript-ref.ts`
- `packages/collectors/src/worktree-graph.ts`
