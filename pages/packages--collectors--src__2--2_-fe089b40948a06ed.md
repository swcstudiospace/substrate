<!-- openwiki:v1 {"module":"packages/collectors/src (2/2)","sourcesHash":"7d17fe0634993afe88089bd8bf3149a86a92d886f1344796963f0cb40e532a2f","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/spool-test-env.ts","packages/collectors/src/spool.ts","packages/collectors/src/status.ts","packages/collectors/src/transcript-ref.ts","packages/collectors/src/worktree-graph.ts"]} -->
# packages/collectors/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects activity from external tools and local repositories, forwards or spools events for the ledger, and writes derived files such as briefs and git hooks.

## Interface

`packages/collectors/src/herdr.ts` exports `POLL_MS`, `DEBOUNCE_MS`, `attributePane`, `GLOBAL_SUBSCRIPTIONS`, `paneSubscription`, `resolveSocketPath`, `makeLineReader`, `HerdrCollectorOptions`, and `HerdrCollector` (`fromArgs`, `markDirty`, `flush`, `startWatch`, `stop`, `runPass`); its `import.meta.main` block runs `--once` or `--watch`. `packages/collectors/src/muse.ts` exports `POLL_MS`, `MARKER_START`, `MARKER_END`, `MuseCounters`, `RepoRecord`, `MuseState`, `emptyState`, `stateFile`, `loadState`, `saveState`, `repoList`, `pointerBlock`, `ledgerAvailable`, `FetchedBrief`, `fetchBrief`, `writeIfChanged`, `ensurePointer`, `ensureExclude`, `briefPathFor`, `pass`, and `watchRound`, also with a main entry. `packages/collectors/src/spool.ts` exports spool limits, `IDEMPOTENCY_KEY_PATTERN`, `spoolConfig`, `spoolBackoffMs`, `canonicalJson`, `contentKey`, `SpoolEntry`, `SpoolCandidate`, `SpoolDelivery`, `SpoolDrainReport`, `EventSpool`, and related types. `packages/collectors/src/install-git-hook.ts` exports `CORPUS_HOOKS`, `CORPUS_BLOCK_BEGIN`, `CORPUS_BLOCK_END`, `corpusHookBlock`, `HOOK_STATES`, `HookReport`, `installCorpusHooks`, and `uninstallCorpusHooks`, with a main CLI. `packages/collectors/src/status.ts` exports `CollectorCounters`, `RefusedLine`, `StatusSummary`, and `summarize`. `packages/collectors/src/transcript-ref.ts` exports `TRANSCRIPT_REF_NULL_REASONS`, `cursorTranscriptRef`, `grokTranscriptRef`, and `transcriptRefFor`. `packages/collectors/src/worktree-graph.ts` exports `WORKTREE_ROOT`, `worktreeRoots`, and `graphIdForWorktree`. `packages/collectors/src/spool-test-env.ts` exports `SPOOL_TEST_ENV_KEYS`, `isolateSpoolEnv`, and `isolatedChildEnv` for tests.

## Contracts

`HerdrCollector.pump` coalesces dirty marks, prevents concurrent passes, and on `runPass` failure re-marks dirty for retry; `runPass` returns `{emitted:0, failed:1}` without reconciling when `session.snapshot` fails, blocks later transitions for an identity after a non-spooled failure, and treats a spooled failure as advancing. Socket errors or subscribe errors drop only that `LiveSocket`. `EventSpool.append` and `drain` do not throw to callers; unreadable spool data is reported rather than treated as empty, appends and compactions use an `O_EXCL` lock with stale-lock stealing, entries are validated by `isEntry`, caps drop oldest entries, and retry updates merge as attempt deltas with monotonic `next_at`. `packages/collectors/src/muse.ts` requires absolute `SUBSTRATE_MUSE_REPOS` entries, counts a 304 only when an etag was sent, leaves `BRIEF.md` unchanged on fetch failure or 304, returns `orphan` without writing when `AGENTS.md` markers are unpaired, and `briefPathFor` returns null for symlinked or out-of-repo `.substrate`. `packages/collectors/src/install-git-hook.ts` distinguishes `unknown` git failure from `not-a-repo`, and refuses foreign or damaged corpus blocks. `transcriptRefFor` returns explicit null reasons for unsupported surfaces and missing ids, delegating shape checks to `parseTranscriptRef`.

## Connections

`packages/collectors/src/herdr.ts` depends on `node:net`, `../../cli/src/guards.ts`, `./emit.ts`, `./spool.ts`, `./git-context.ts`, `./herdr-map.ts`, and `./herdr-state.ts`. `packages/collectors/src/muse.ts` depends on `node:fs`, `node:path`, `../../cli/src/guards.ts`, `../../mcp-server/src/redact.ts`, `./git-context.ts`, and `./worktree-graph.ts`. `packages/collectors/src/spool.ts` depends on `node:crypto`, `node:fs`, `node:path`, `../../mcp-server/src/env-flag.ts`, and `../../mcp-server/src/types.ts`. `packages/collectors/src/transcript-ref.ts` depends on `../../mcp-server/src/session-events.ts` and `../../mcp-server/src/types.ts`; the other files use Node builtins and sibling collector modules.

## Review notes

Check debounce, single-flight drain, and socket cleanup in `packages/collectors/src/herdr.ts`; lock, torn-line, cap, and write-back failure handling in `packages/collectors/src/spool.ts`; etag, marker-span, and path-containment logic in `packages/collectors/src/muse.ts`; non-clobbering behaviour in `packages/collectors/src/install-git-hook.ts`; timestamp filtering in `packages/collectors/src/status.ts`; null-reason coverage in `packages/collectors/src/transcript-ref.ts`; and first-containing-root selection in `packages/collectors/src/worktree-graph.ts`.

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
