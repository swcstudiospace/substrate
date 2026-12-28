<!-- openwiki:v1 {"module":"packages/collectors/src (2/2)","sourcesHash":"c10bbbbdc3cd6b1dcc71de31869de64926e61cfb8b9fb8ecd9653bcfc8d79d47","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/spool-test-env.ts","packages/collectors/src/spool.ts","packages/collectors/src/status.ts","packages/collectors/src/transcript-ref.ts","packages/collectors/src/worktree-graph.ts"]} -->
# packages/collectors/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/collectors/src` collects Herdr, Git-hook, and Muse activity, parks retryable events in a bounded disk spool, and reports collector state without mutating it.

## Interface

`packages/collectors/src/herdr.ts` exports `POLL_MS`, `DEBOUNCE_MS`, `attributePane`, `GLOBAL_SUBSCRIPTIONS`, `paneSubscription`, `resolveSocketPath`, `makeLineReader`, `HerdrCollectorOptions`, and `HerdrCollector` (`fromArgs`, `markDirty`, `flush`, `startWatch`, `stop`, `runPass`); its `import.meta.main` block runs `--once` or `--watch`. `packages/collectors/src/install-git-hook.ts` exports `CORPUS_HOOKS`, `CorpusHook`, `CORPUS_BLOCK_BEGIN`, `CORPUS_BLOCK_END`, `corpusHookBlock`, `HOOK_STATES`, `HookState`, `HookReport`, `installCorpusHooks`, and `uninstallCorpusHooks`; its main handles `--check` and `--corpus`. `packages/collectors/src/muse.ts` exports `POLL_MS`, `MARKER_START`, `MARKER_END`, `MuseCounters`, `RepoRecord`, `MuseState`, `emptyState`, `stateFile`, `loadState`, `saveState`, `repoList`, `pointerBlock`, `ledgerAvailable`, `FetchedBrief`, `fetchBrief`, `writeIfChanged`, `ensurePointer`, `ensureExclude`, `briefPathFor`, `pass`, and `watchRound`. `packages/collectors/src/spool.ts` exports spool limits, `spoolConfig`, `spoolBackoffMs`, `canonicalJson`, `contentKey`, spool entry/delivery/report types, `SpoolIo`, and `EventSpool` (`append`, `drain`, `stats`, `eligible`, `sweepSettled`, `list`). `packages/collectors/src/spool-test-env.ts` exports `SPOOL_TEST_ENV_KEYS`, `isolateSpoolEnv`, and `isolatedChildEnv` for tests. `packages/collectors/src/status.ts` exports `CollectorCounters`, `RefusedLine`, `StatusSummary`, and `summarize`. `packages/collectors/src/transcript-ref.ts` exports `TRANSCRIPT_REF_NULL_REASONS`, `TranscriptRefNullReason`, `TranscriptRefResult`, `cursorTranscriptRef`, `grokTranscriptRef`, and `transcriptRefFor`. `packages/collectors/src/worktree-graph.ts` exports `WORKTREE_ROOT`, `worktreeRoots`, and `graphIdForWorktree`.

## Contracts

`HerdrCollector` coalesces pushes and the 5 s poll through `markDirty`/`pump` so passes do not overlap; a failed pass re-marks dirty. `runPass` returns `{emitted:0, failed:1}` when `session.snapshot` fails and calls `noteOutage`, which only increments the persisted `failed` counter when not first run. Per transition, a failed post blocks later transitions with the same `identity`; a failed outcome with `spooled===true` is recorded as `spooled` and does not block. State is advanced via `commitReconcile` and persisted with `saveHerdrState`; failures only journal at most once per 60 s. Subscriptions are one global socket for `GLOBAL_SUBSCRIPTIONS` plus one socket per non-empty pane id using only `pane.agent_status_changed`; socket `error`/`close` or a message with `error` drops only that `LiveSocket`.

`installCorpusHooks` returns `foreign` without writing when `readExisting` finds a non-file, text without either marker, or a damaged marker pair (`intactBlock` requires exactly one begin before one end); `uninstallCorpusHooks` removes only that block and deletes the file only if the remainder is shebang/blank. The post-commit installer likewise leaves a hook not containing `MARKER` alone and exits 1 when any repo reports `foreign-hook`, `not-a-repo`, or `unknown`; `hooksDir` distinguishes git timeout/unavailable (`unknown`) from non-zero status (`not-a-repo`).

`muse.ts` `repoList` throws on missing/empty or non-absolute entries. `loadState` accepts only finite numeric counters and `etag` strings of length 1–256. `fetchBrief` treats 304 as unchanged only when an etag was sent; empty 2xx bodies and other non-OK statuses return `{ok:false}`. `pass` sends the stored etag only if `briefPathFor` returns a path and the file exists; a 304 increments `unchanged` without writing, and write failures call `noteFailure` and skip `last_success`. `briefPathFor` returns null for a symlinked `.substrate` or a resolved directory outside the real repo root. `ensurePointer` returns `orphan` and writes nothing when a start marker lacks an end; unreadable `AGENTS.md` also returns `unchanged` without writing. `ensureExclude` writes only when `check-ignore` exits 1.

`EventSpool.append` never throws: oversize bodies, lines exceeding `maxBytes`, exhausted attempts, lock failure, and write errors return `{ok:false}` and invoke `onDrop` where coded. `read` treats `ENOENT` as empty but throws `SpoolReadError` for other failures, and `drain`, `sweepSettled`, and `stats` surface that as `readFailed`/`failure:"read"`/`unreadable` rather than empty. `compact` re-reads under the `O_EXCL` lock, merges retry deltas by id (`attempts` adds, `next_at` takes the max), enforces TTL, attempts, line and byte caps by dropping oldest, and announces drops only after the temp-file rename commits.

`status.ts` `summarize` skips blank, non-JSON, and `ts`-less refused lines into `skipped`, filters by parsed `ts >= since`, and throws on an invalid `since`; `main` pre-checks `since` and returns after usage. `transcript-ref.ts` returns `{ref:null, reason}` for missing session ids, unsupported surfaces, invalid fields, Cursor locator mismatch, and surfaces other than `cursor`, `grok-build`, `omp`, and `claude-code`; built candidates are validated by `parseTranscriptRef`. `worktree-graph.ts` is string-only: relative paths, the root itself, escapes, and first segments failing `GRAPH_ID` yield null, and the first containing root decides.

## Connections

`herdr.ts` depends on `node:net`, `isRecord` from `packages/cli/src/guards.ts`, `emit.ts` (`drainEventSpool`, `postEvent`, `SPOOL_DRAIN_MS`), `spool.ts` (`spoolConfig`), `git-context.ts` (`branchFor`, `repoSlug`), `herdr-map.ts` types, and `herdr-state.ts`. `muse.ts` depends on `node:fs`/`node:path`, `isRecord`, `redact` from `packages/mcp-server/src/redact.ts`, `git-context.ts`, and `worktree-graph.ts`. `spool.ts` depends on `node:crypto`, `node:fs`, `node:path`, `envFlag` and `EventInput` from `packages/mcp-server/src`. `status.ts` reads state files and `refused-emits.jsonl[.1]` under `SUBSTRATE_STATE_DIR` or `/var/lib/substrate`, using `COUNTERS_KEY` from `emit.ts`. `transcript-ref.ts` depends on `parseTranscriptRef`, `SessionEventError`, `SURFACES`, and `Surface` from `packages/mcp-server/src`. `install-git-hook.ts` uses `node:fs`, `node:path`, and `boundedGit` from `git-context.ts`.

## Review notes

Check any change to `runPass` ordering against state advancement: `commitReconcile` runs after posting, and spooled outcomes must still advance. Check `syncSockets`/`drop` identity comparisons so a stale socket cannot delete a replacement. In `spool.ts`, verify lock scope never spans `deliver`, write-back merges concurrent updates by id, and drops are announced only after rename. In `muse.ts`, verify etag clearing on 200 without etag, `briefPathFor` symlink handling, and that `ensurePointer` collapses multiple spans to one. In `install-git-hook.ts`, verify `SAFE_PATH` fallback leaves placeholders unwritten into scripts and damaged blocks stay `foreign`.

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
