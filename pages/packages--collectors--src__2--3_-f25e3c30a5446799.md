<!-- openwiki:v1 {"module":"packages/collectors/src (2/3)","sourcesHash":"e03daac465bbb382b2ec4b73f34529fee628908dd2d707e5b0ce6b9e06a0bda5","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/collectors/src/grok.ts","packages/collectors/src/herdr-map.ts","packages/collectors/src/herdr-state.ts","packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/plane.ts","packages/collectors/src/spool-test-env.ts"]} -->
# packages/collectors/src (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/collectors/src` tails agent session sources, reconciles their state, and forwards substrate events, briefs, and hook installations.

## Interface

- `packages/collectors/src/grok.ts` exports `pass`, `guardedPass`, `watchRound`, `resendRange`, `planeDuties`, `grokEventKey`, `logEmitRefusal`, `resetEmitRefusalLog`, and `REFUSAL_LOG_INTERVAL_MS`; its `main` handles `--once`, `--watch`, and `--backfill`.
- `packages/collectors/src/herdr-map.ts` exports `HERDR_AGENT_SURFACES`, `HERDR_UNMAPPED_AGENTS`, `HERDR_UNMAPPED`, `normalizeWireName`, `isRelease`, `setApprovedAgents`, `surfaceForHerdrAgent`, `transitionToEvent`, and `mapHerdrEvent`.
- `packages/collectors/src/herdr-state.ts` exports `HERDR_STATE_VERSION`, `emptyHerdrState`, `paneIdentity`, `defaultHerdrStatePath`, `loadHerdrState`, `saveHerdrState`, `graphOfPane`, `reconcile`, and `commitReconcile`.
- `packages/collectors/src/herdr.ts` exports `HerdrCollector`, `POLL_MS`, `DEBOUNCE_MS`, `GLOBAL_SUBSCRIPTIONS`, `paneSubscription`, `resolveSocketPath`, `makeLineReader`, and `attributePane`; `HerdrCollector.fromArgs`, `runPass`, `startWatch`, and `stop` drive it.
- `packages/collectors/src/install-git-hook.ts` exports `CORPUS_HOOKS`, `CORPUS_BLOCK_BEGIN`, `CORPUS_BLOCK_END`, `HOOK_STATES`, `corpusHookBlock`, `installCorpusHooks`, and `uninstallCorpusHooks`.
- `packages/collectors/src/muse.ts` exports `POLL_MS`, `MARKER_START`, `MARKER_END`, `emptyState`, `stateFile`, `loadState`, `saveState`, `repoList`, `pointerBlock`, `ledgerAvailable`, `fetchBrief`, `writeIfChanged`, `ensurePointer`, `ensureExclude`, `briefPathFor`, `installedCursorStop`, `reportDeliveries`, `pass`, and `watchRound`.
- `packages/collectors/src/plane.ts` exports `httpPlane`, `collectorHost`, `SourceLease`, `serveRescans`, `restoreCheckpoint`, `mirrorCheckpoint`, `reportSessions`, `syncIdentities`, `FormatDrift`, `parseManifest`, `submitManifest`, `chunksOf`, `uploadTranscript`, `installedContent`, `attestHooks`, `reportBrief`, `trackForwarded`, `reportGone`, `flagSensitive`, `syncMappings`, `backfillOpen`, `holdRefused`, and `postKeyed`.
- `packages/collectors/src/spool-test-env.ts` exports `SPOOL_TEST_ENV_KEYS`, `isolateSpoolEnv`, and `isolatedChildEnv`.

## Contracts

- In `packages/collectors/src/grok.ts`, a first-seen log starts at EOF unless `backfill` is set; a shrunken file restarts at 0; a trailing partial line is not consumed. After `OUTAGE_FAILURES` failed posts a pass stops reading new logs. Offsets advance after stored, refused, or buffered outcomes, and rewind only for an unspooled, unreceived, unreachable failure with no status.
- `grokEventKey` hashes path, session id, byte offset, and line bytes. `logEmitRefusal` rate-limits by status and the prefix before the first colon, sanitises CR/LF, truncates to 200 chars, and caps its cache at 32 entries.
- In `packages/collectors/src/herdr-state.ts`, only version 2 state loads; missing or non-v2 files return `firstRun`. `reconcile` with `seed` emits nothing. `unknown` status updates `raw_status` silently; leaving `unknown` compares against the last emitted `status`. Agent change, missing agent, missing pane, and graph change each produce `session.end` transitions with distinct `end_reason` values.
- `commitReconcile` does not advance a pane after `failed` or `skipped` for that identity, advances on `stored`, `refused`, and `spooled`, and counts `spooled` as `failed`. Unmapped counts use own-property reads and `Object.defineProperty` writes.
- In `packages/collectors/src/herdr.ts`, a failed `session.snapshot` returns `{emitted: 0, failed: 1}` and does not advance panes except incrementing `failed` on a non-first-run state. `markDirty` coalesces via one debounce timer; `pump` never runs two passes concurrently.
- In `packages/collectors/src/muse.ts`, `repoList` throws on empty input or a non-absolute entry. `briefPathFor` returns null for a symlinked `.substrate` or a resolved directory outside the resolved repo root. `markerSpans` returns null on an unmatched start marker and `ensurePointer` then leaves `AGENTS.md` untouched and increments `orphan_pointer`. A 304 counts as unchanged only when an etag was sent.
- In `packages/collectors/src/plane.ts`, `httpPlane` returns null when the data plane is disabled, and maps disabled, unknown-feature, and unavailable replies to null. `SourceLease.tick` returns `refused`, `unleased`, or `held`; `guardedPass` in `grok.ts` and `runPass` in `herdr.ts` skip emission only on `refused`.
- In `packages/collectors/src/install-git-hook.ts`, a foreign or damaged corpus block is reported and not rewritten; `uninstallCorpusHooks` removes only the marked block and deletes the file only if the remainder is shebang-only.

## Connections

- `packages/collectors/src/grok.ts` depends on `grok-map.ts` for parsing and mapping, `emit.ts` for posting and spool drain, `plane.ts` for lease, checkpoint, rescan, and drift, and `git-context.ts` for repo and branch.
- `packages/collectors/src/herdr.ts` depends on `herdr-state.ts` and `herdr-map.ts`, `emit.ts`, `spool.ts`, `plane.ts`, and `git-context.ts`. `packages/collectors/src/herdr-state.ts` depends on `herdr-map.ts` and `worktree-graph.ts`.
- `packages/collectors/src/muse.ts` depends on `plane.ts`, `git-context.ts`, `worktree-graph.ts`, `cursor-stop.ts`, and `redact` from `mcp-server`.
- `packages/collectors/src/plane.ts` depends on the dataplane client in `projector`, `resolveBearer` in `cli`, and `redact` in `mcp-server`.

## Review notes

- Check offset and idempotency changes in `grok.ts` together: any change to `grokEventKey`, partial-line handling, or the failure rewind condition changes duplicate and replay behaviour.
- Check `reconcile` and `commitReconcile` as a pair: a new transition kind must define both its `PlannedTransition.pane` handling and its outcome accounting.
- Check `muse.ts` write paths for the symlink, orphan-marker, and etag-existence guards before altering `BRIEF.md` or `AGENTS.md` handling.
- Check `plane.ts` null-reply handling: callers treat null as carry-on, so returning a non-null failure changes collector behaviour.
- Check `install-git-hook.ts` marker counting and `SAFE_PATH` substitution before changing hook text generation.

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
- `packages/mcp-server/src/dataplane/features/collectors/testkit.ts`
- `packages/projector/src/tool-spool.ts`
- `scripts/laneb-proof.ts`

## Files

- `packages/collectors/src/grok.ts`
- `packages/collectors/src/herdr-map.ts`
- `packages/collectors/src/herdr-state.ts`
- `packages/collectors/src/herdr.ts`
- `packages/collectors/src/install-git-hook.ts`
- `packages/collectors/src/muse.ts`
- `packages/collectors/src/plane.ts`
- `packages/collectors/src/spool-test-env.ts`
