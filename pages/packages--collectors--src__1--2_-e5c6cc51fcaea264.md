<!-- openwiki:v1 {"module":"packages/collectors/src (1/2)","sourcesHash":"490dfa02f0997f8e68fe1a9cd5026ea8251778e8abba44a8a17b8b2f512e44a6","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/collectors/src/cursor-stop.ts","packages/collectors/src/emit.ts","packages/collectors/src/git-context.ts","packages/collectors/src/grok-map.ts","packages/collectors/src/grok.ts","packages/collectors/src/herdr-map.ts","packages/collectors/src/herdr-state.ts","packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/spool-test-env.ts"]} -->
# packages/collectors/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module collects events and briefs from external agent tools and forwards them to the substrate server.

## Interface

Executables guarded by `import.meta.main`: `packages/collectors/src/cursor-stop.ts` reads a Cursor stop envelope from stdin; `packages/collectors/src/grok.ts` runs one pass with `--once`, polls with `--watch`, includes history with `--backfill`; `packages/collectors/src/herdr.ts` runs one pass or `--watch`, selecting a session with `--session`; `packages/collectors/src/muse.ts` runs `--once` or `--watch`; `packages/collectors/src/install-git-hook.ts` takes repositories with optional `--check` and `--corpus`.

Exported entry points include `runStop`, `copyTranscript`, `transcriptSource`, `parseStopInput`, `safeConversationId`, `hookPaths`, `sessionLessonText` in `packages/collectors/src/cursor-stop.ts`; `postEvent`, `prepareEvent`, `parkEvent`, `drainEventSpool`, `recordRefusal`, `countOutcome`, `openEventSpool`, `eventSpool`, `countSpoolDrops` in `packages/collectors/src/emit.ts`; `boundedGit`, `repoSlug`, `branchFor` in `packages/collectors/src/git-context.ts`; `mapGrokEvent`, `decodeSessionCwd` in `packages/collectors/src/grok-map.ts`; `pass`, `logEmitRefusal`, `grokEventKey` in `packages/collectors/src/grok.ts`; `transitionToEvent`, `mapHerdrEvent`, `surfaceForHerdrAgent`, `normalizeWireName`, `isRelease` in `packages/collectors/src/herdr-map.ts`; `reconcile`, `commitReconcile`, `loadHerdrState`, `saveHerdrState` in `packages/collectors/src/herdr-state.ts`; `HerdrCollector`, `resolveSocketPath`, `makeLineReader`, `attributePane`, `paneSubscription` in `packages/collectors/src/herdr.ts`; `installCorpusHooks`, `uninstallCorpusHooks`, `corpusHookBlock` in `packages/collectors/src/install-git-hook.ts`; `pass`, `fetchBrief`, `ledgerAvailable`, `repoList`, `ensurePointer`, `ensureExclude`, `briefPathFor`, `loadState`, `saveState` in `packages/collectors/src/muse.ts`; and `isolateSpoolEnv`, `isolatedChildEnv` in `packages/collectors/src/spool-test-env.ts`. Within the shown code, `packages/collectors/src/grok.ts` and `packages/collectors/src/herdr.ts` call `postEvent` and `drainEventSpool`; `packages/collectors/src/cursor-stop.ts` passes `postEvent` as its `emit` dependency.

## Contracts

`packages/collectors/src/emit.ts`: `postEvent` returns `stored` only for HTTP 202, `refused` for 400–499 after `recordRefusal`, otherwise `failed`; exceptions in its fetch path are caught and converted to `failed` with `timeout` or `unreachable`. When `eventSpool()` returns null, `postEvent` sends the unprepared JSON and `parkEvent` returns false. When a spool exists, `prepareEvent` redacts listed fields and the payload, fixes `ts`, derives or accepts a patterned idempotency key, and `failed` retries only when status is absent or ≥500. `drainEventSpool` shares one in-flight pass per process and returns `off` when no spool exists.

`packages/collectors/src/cursor-stop.ts`: `safeConversationId` requires `/^[A-Za-z0-9-]{8,128}$/`; `resolveTranscript` requires a non-empty string path whose `realpathSync` result starts with the resolved root plus `/`; `openRegularFile` opens with `O_NOFOLLOW` and requires `fstatSync(...).isFile()`. `copyTranscript` rejects sizes above `maxBytes` before and after reading, writes via a pid-suffixed temp file opened `O_EXCL` at `0600`, then renames. `runStop` catches envelope handling errors, always awaits `deps.emit` in a separate try/catch, and returns the `CopyResult`; its lesson flush and emit share the deadline computed from `budgetMs`, with reserve `min(400, budgetMs/2)`.

`packages/collectors/src/grok.ts`: a first-seen log is set to its current size and skipped unless `backfill` is set; an offset beyond the current size resets to 0; only newline-terminated lines are consumed, and `offsets[log.path]` advances after processing regardless of emit outcome.

`packages/collectors/src/herdr-state.ts`: `loadHerdrState` treats a missing, unparseable, or non-version-2 file as `firstRun`. `reconcile` with `seed` returns no transitions. A raw status of `unknown` produces at most a silent raw-status update, not a transition. `commitReconcile` returns the seeded state directly when present; a `failed` or `skipped` outcome blocks later transitions for the same identity, while `stored`, `refused`, and `spooled` apply the pane update or deletion.

`packages/collectors/src/muse.ts`: `repoList` throws on an empty list or any non-absolute entry. `fetchBrief` returns `unchanged` only for 304 when an etag was sent. `briefPathFor` returns null when `.substrate` is a symlink or resolves outside the resolved repo root. `markerSpans` returns null for an unmatched start marker, and `ensurePointer` then leaves `AGENTS.md` unwritten. `packages/collectors/src/install-git-hook.ts`: `readExisting` classifies non-regular files, foreign hooks, and damaged corpus marker pairs as `foreign`, and install/uninstall return `foreign` without writing.

## Connections

Imports use `node:fs`, `node:path`, `node:crypto`, `node:child_process`, and `node:net`. Internal imports shown are `../../cli/src/lessons.ts`, `../../cli/src/token.ts`, `../../cli/src/guards.ts`, `../../mcp-server/src/redact.ts`, `../../mcp-server/src/types.ts`, and within the package `./emit.ts`, `./git-context.ts`, `./grok-map.ts`, `./herdr-map.ts`, `./herdr-state.ts`, `./spool.ts`, `./worktree-graph.ts`. Runtime calls use global `fetch` with `AbortSignal.timeout`, `Bun.stdin.text()` in `packages/collectors/src/cursor-stop.ts`, and `Bun.sleep` in `packages/collectors/src/muse.ts`. `packages/collectors/src/herdr.ts` connects to a Unix socket via `createConnection` and sends newline-delimited JSON.

## Review notes

When `packages/collectors/src/emit.ts` changes, check the 202/4xx/5xx classification, that `prepareEvent` is only constructed when a spool exists, that `retryable` still excludes 4xx, and that `probeReplay` returns `healthz-auth` without caching while other probe results use the 15-second cache. When `packages/collectors/src/cursor-stop.ts` changes, check that the shared deadline reaches both the lesson flush and `emit`, and that file checks still occur on the opened descriptor rather than only on the path. When `packages/collectors/src/grok.ts` or `packages/collectors/src/herdr-state.ts` changes, check offset and pane advancement against each outcome kind, including `spooled`. When `packages/collectors/src/muse.ts` changes, check etag clearing, the requirement that the brief file exist before an etag is sent, and marker handling in `AGENTS.md`.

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

- `packages/collectors/src/cursor-stop.ts`
- `packages/collectors/src/emit.ts`
- `packages/collectors/src/git-context.ts`
- `packages/collectors/src/grok-map.ts`
- `packages/collectors/src/grok.ts`
- `packages/collectors/src/herdr-map.ts`
- `packages/collectors/src/herdr-state.ts`
- `packages/collectors/src/herdr.ts`
- `packages/collectors/src/install-git-hook.ts`
- `packages/collectors/src/muse.ts`
- `packages/collectors/src/spool-test-env.ts`
