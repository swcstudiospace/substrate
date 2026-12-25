<!-- openwiki:v1 {"module":"packages/collectors/src (2/2)","sourcesHash":"ee62dc01b5e7bf55cc8c9a06cc3c9b9a94ef738005beb51feca3f0c4088977a1","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/spool-test-env.ts","packages/collectors/src/spool.ts","packages/collectors/src/status.ts","packages/collectors/src/transcript-ref.ts","packages/collectors/src/worktree-graph.ts"]} -->
# packages/collectors/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects events and briefs from external agent surfaces, parks undeliverable events on disk, installs git hooks, and reports collector health.

## Interface

`packages/collectors/src/herdr.ts` exports `POLL_MS`, `DEBOUNCE_MS`, `attributePane`, `GLOBAL_SUBSCRIPTIONS`, `paneSubscription`, `resolveSocketPath`, `makeLineReader`, `HerdrCollectorOptions`, and `HerdrCollector` (`fromArgs`, `markDirty`, `flush`, `startWatch`, `stop`, `runPass`); its CLI entry runs `--once`, `--watch`, or `--session <​name>`. `packages/collectors/src/muse.ts` exports `POLL_MS`, `MARKER_START`/`MARKER_END`, `MuseCounters`, `RepoRecord`, `MuseState`, `emptyState`, `stateFile`, `loadState`, `saveState`, `repoList`, `pointerBlock`, `ledgerAvailable`, `FetchedBrief`, `fetchBrief`, `writeIfChanged`, `ensurePointer`, `ensureExclude`, `briefPathFor`, and `pass`, driven by `SUBSTRATE_MUSE_REPOS`. `packages/collectors/src/spool.ts` exports caps and backoff/config helpers (`spoolConfig`, `spoolBackoffMs`, `canonicalJson`, `contentKey`, `IDEMPOTENCY_KEY_PATTERN`), types (`SpoolEntry`, `SpoolCandidate`, `SpoolDelivery`, `SpoolDrainReport`, `SpoolStats`, `EventSpoolOptions`, `AppendResult`), and `EventSpool` (`append`, `drain`, `stats`, `eligible`, `sweepSettled`, `list`). `packages/collectors/src/install-git-hook.ts` exports `CORPUS_HOOKS`, `CORPUS_BLOCK_BEGIN`/`END`, `HOOK_STATES`, `HookReport`, `corpusHookBlock`, `installCorpusHooks`, and `uninstallCorpusHooks`, plus a CLI for post-commit and `--corpus` hooks. `packages/collectors/src/status.ts` exports `CollectorCounters`, `RefusedLine`, `StatusSummary`, and pure `summarize`; `packages/collectors/src/transcript-ref.ts` exports `TRANSCRIPT_REF_NULL_REASONS`, `TranscriptRefResult`, `cursorTranscriptRef`, `grokTranscriptRef`, and `transcriptRefFor`; `packages/collectors/src/worktree-graph.ts` exports `WORKTREE_ROOT`, `worktreeRoots`, and `graphIdForWorktree`; `packages/collectors/src/spool-test-env.ts` exports `SPOOL_TEST_ENV_KEYS`, `isolateSpoolEnv`, and `isolatedChildEnv` for tests.

## Contracts

`HerdrCollector.runPass` returns `{emitted: 0, failed: 1}` and does not reconcile when `fetchPanes` gets an error or non-object result; `noteOutage` increments the persisted `failed` counter only when the loaded state is not a first run. Passes are single-flight through `pump`, coalesced by `markDirty`/`DEBOUNCE_MS`, and a failed `post` blocks later transitions with the same `identity` in that pass, while a `failed` outcome with `spooled === true` is recorded as `spooled` and does not block. `EventSpool.append` and `drain` do not throw to callers; append rejects bodies over `SPOOL_BODY_CAP_BYTES` or lines over `maxBytes` before writing, enforces `max`, `maxBytes`, `ttlMs`, and `maxAttempts` during locked rewrites, and reports drops via `onDrop`. An unreadable spool is distinguished from a missing one: `read` throws `SpoolReadError`, `drain` sets `readFailed`/`held`, and no rewrite follows. `installCorpusHooks` and `inspect` leave foreign or damaged-marker hooks untouched and report them; `uninstallCorpusHooks` removes only the delimited block and deletes the file only if the remainder is shebang-only. In `muse.ts`, `repoList` throws on missing, empty, or relative entries; `briefPathFor` returns `null` for a symlinked or out-of-repo `.substrate`; `ensurePointer` returns `orphan` and writes nothing when a start marker lacks an end; a 304 counts `unchanged` only when an etag was sent. `transcriptRefFor` returns `null` with a reason for unsupported surfaces and for surfaces other than `cursor`, `grok-build`, `omp`, and `claude-code`.

## Connections

All files use Node/Bun builtins (`node:net`, `node:fs`, `node:path`, `node:crypto`, `node:os`). `herdr.ts` depends on `../../cli/src/guards.ts` (`isRecord`), `./emit.ts`, `./spool.ts`, `./git-context.ts`, `./herdr-map.ts`, and `./herdr-state.ts`. `muse.ts` depends on `../../cli/src/guards.ts`, `../../mcp-server/src/redact.ts`, `./git-context.ts`, and `./worktree-graph.ts`, and calls the substrate HTTP endpoints `/healthz` and `/brief`. `spool.ts` types events via `../../mcp-server/src/types.ts`; `transcript-ref.ts` validates through `../../mcp-server/src/session-events.ts` and `SURFACES` from `../../mcp-server/src/types.ts`. `status.ts` reads state files and `refused-emits.jsonl` under the state dir; `install-git-hook.ts` shells to git through `./git-context.ts` (`boundedGit`).

## Review notes

Check that herdr subscription changes keep exactly one global socket plus one socket per live `pane_id`, that `stop` destroys all sockets and clears all three timers, and that the drain timer stays single-flight and `unref`'d. Check spool changes for lock scope (no network call inside `withLock`), delta-merge semantics in `rewriteLocked` for concurrent drains, torn-tail handling in `appendLocked`/`read`, and that drop visibility fires only after a committed rewrite. Check hook changes against non-regular files, reversed or repeated corpus markers, and unsafe paths falling back to placeholders. Check muse changes for etag invalidation when `BRIEF.md` is deleted, orphan-marker non-writes, and `ensureExclude` acting only on `check-ignore` status `1`.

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
