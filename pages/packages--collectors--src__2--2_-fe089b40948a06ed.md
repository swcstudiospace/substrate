<!-- openwiki:v1 {"module":"packages/collectors/src (2/2)","sourcesHash":"c3a6aa148b87121cbc8a4d2e1dd70f5923fec623297b43ce10594eb2a578f9bd","sourceSha":"730bb1c7f6bdce0e499e5326c3d2f24893dc08a3","sources":["packages/collectors/src/herdr-map.ts","packages/collectors/src/herdr-state.ts","packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/spool-test-env.ts","packages/collectors/src/spool.ts","packages/collectors/src/status.ts","packages/collectors/src/transcript-ref.ts","packages/collectors/src/worktree-graph.ts"]} -->
# packages/collectors/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects substrate events and briefs from herdr, Muse, git hooks and local files, with bounded on-disk spooling and state reconciliation.

## Interface

- `packages/collectors/src/herdr-map.ts` exports `HERDR_AGENT_SURFACES`, `HERDR_UNMAPPED_AGENTS`, `HERDR_UNMAPPED`, `normalizeWireName`, `isRelease`, `surfaceForHerdrAgent`, `transitionToEvent`, and `mapHerdrEvent`. `transitionToEvent` converts a `HerdrTransition` to an `EventInput`; `mapHerdrEvent` handles only `pane.output_matched`.
- `packages/collectors/src/herdr-state.ts` exports `HERDR_STATE_VERSION`, `emptyHerdrState`, `paneIdentity`, `defaultHerdrStatePath`, `loadHerdrState`, `saveHerdrState`, `graphOfPane`, `reconcile`, and `commitReconcile`. `HerdrCollector` in `packages/collectors/src/herdr.ts` calls `reconcile` and `commitReconcile` each pass.
- `packages/collectors/src/herdr.ts` exports `POLL_MS`, `DEBOUNCE_MS`, `attributePane`, `GLOBAL_SUBSCRIPTIONS`, `paneSubscription`, `resolveSocketPath`, `makeLineReader`, and `HerdrCollector` with `markDirty`, `flush`, `startWatch`, `stop`, and `runPass`.
- `packages/collectors/src/muse.ts` exports `POLL_MS`, `MARKER_START`, `MARKER_END`, `emptyState`, `stateFile`, `loadState`, `saveState`, `repoList`, `pointerBlock`, `ledgerAvailable`, `fetchBrief`, `writeIfChanged`, `ensurePointer`, `ensureExclude`, `briefPathFor`, `pass`, and `watchRound`.
- `packages/collectors/src/install-git-hook.ts` exports `CORPUS_HOOKS`, `CORPUS_BLOCK_BEGIN`, `CORPUS_BLOCK_END`, `corpusHookBlock`, `HOOK_STATES`, `installCorpusHooks`, and `uninstallCorpusHooks`; its `main` installs or checks the post-commit hook and optionally corpus hooks.
- `packages/collectors/src/spool.ts` exports `EventSpool` with `append`, `drain`, `stats`, `eligible`, `sweepSettled`, and `list`, plus `spoolConfig`, `spoolBackoffMs`, `canonicalJson`, `contentKey`, and size/TTL/attempt constants. `packages/collectors/src/spool-test-env.ts` exports `SPOOL_TEST_ENV_KEYS`, `isolateSpoolEnv`, and `isolatedChildEnv` for tests.
- `packages/collectors/src/status.ts` exports `summarize`; `packages/collectors/src/transcript-ref.ts` exports `TRANSCRIPT_REF_NULL_REASONS`, `cursorTranscriptRef`, `grokTranscriptRef`, and `transcriptRefFor`; `packages/collectors/src/worktree-graph.ts` exports `WORKTREE_ROOT`, `worktreeRoots`, and `graphIdForWorktree`.

## Contracts

- In `packages/collectors/src/herdr-state.ts`, `loadHerdrState` returns `firstRun: true` for a missing file, unparseable JSON, or `version !== 2`. `reconcile` with `seed` emits no transitions. A status of `unknown` updates `raw_status` silently; leaving `unknown` compares against the last emitted `status`. A changed agent, missing agent, missing pane, or changed `graph_id` (when a cwd is present) produces `session.end`. `commitReconcile` does not advance an identity after `failed` or `skipped`; `stored`, `refused`, and `spooled` advance it, with `spooled` also incrementing `failed`. `saveHerdrState` writes `${path}.tmp` then renames, returning `false` on failure.
- In `packages/collectors/src/herdr-map.ts`, unmapped agents return `null` from `surfaceForHerdrAgent`; `mapHerdrEvent` returns `null` for non-`pane.output_matched` names, missing agent, or unmapped surface, and omits `repo`.
- In `packages/collectors/src/spool.ts`, `append` rejects bodies over `SPOOL_BODY_CAP_BYTES` and lines over `maxBytes`, drops oldest entries on overflow, and never throws. `drain` removes delivered/refused entries, retries others with incremented attempts, stops after 3 consecutive retry failures, and reports `readFailed` without rewriting an unreadable file.
- In `packages/collectors/src/muse.ts`, `repoList` throws on empty input or a non-absolute entry. `pass` counts `fetch_failed` when the ledger is unavailable, skips repos with no slug as `no_slug`, leaves `BRIEF.md` unchanged on fetch failure or 304, and only sends a stored `etag` while `BRIEF.md` exists. `ensurePointer` returns `orphan` and does not write when a start marker lacks an end. `briefPathFor` returns `null` when `.substrate` is a symlink or resolves outside the repo.
- In `packages/collectors/src/install-git-hook.ts`, a hook file without exactly one ordered corpus block pair is treated as foreign and left unchanged by install and uninstall. In `packages/collectors/src/transcript-ref.ts`, surfaces other than `cursor`, `grok-build`, `omp`, and `claude-code` return `no-turn-id`, and unknown surfaces return `unsupported-surface`.

## Connections

- `packages/collectors/src/herdr-map.ts` imports `redact` and `EventInput`/`Surface` types from `packages/mcp-server/src/redact.ts` and `packages/mcp-server/src/types.ts`. `packages/collectors/src/herdr-state.ts` imports from `packages/collectors/src/herdr-map.ts` and `packages/collectors/src/worktree-graph.ts`, and uses `node:fs`/`node:path`.
- `packages/collectors/src/herdr.ts` uses `node:net`, `isRecord` from `packages/cli/src/guards.ts`, `postEvent`/`drainEventSpool` from `packages/collectors/src/emit.ts`, `spoolConfig` from `packages/collectors/src/spool.ts`, and `repoSlug`/`branchFor` from `packages/collectors/src/git-context.ts`.
- `packages/collectors/src/muse.ts` depends on `redact`, `boundedGit`/`branchFor`/`repoSlug`, and `graphIdForWorktree`, and fetches `${SUBSTRATE_URL}/healthz` and `/brief`. `packages/collectors/src/transcript-ref.ts` validates through `parseTranscriptRef` from `packages/mcp-server/src/session-events.ts`.

## Review notes

- Check prototype-key handling when changing unmapped-agent counting in `packages/collectors/src/herdr-state.ts`: `unmappedCount` uses `Object.hasOwn` and `setUnmappedCount` uses `Object.defineProperty`.
- Check identity blocking and `spooled` advancement when changing `HerdrCollector.runPass` or `commitReconcile`, since later transitions for a blocked identity become `skipped`.
- Check lock, torn-line, and delta-merge behaviour when changing `packages/collectors/src/spool.ts`: `rewriteLocked` merges retry deltas against the current file rows, and drops are announced only after a committed rewrite.
- Check marker, symlink, and ETag conditions when changing `packages/collectors/src/muse.ts`, and damaged-block detection when changing corpus hooks in `packages/collectors/src/install-git-hook.ts`.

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

- `packages/collectors/src/herdr-map.ts`
- `packages/collectors/src/herdr-state.ts`
- `packages/collectors/src/herdr.ts`
- `packages/collectors/src/install-git-hook.ts`
- `packages/collectors/src/muse.ts`
- `packages/collectors/src/spool-test-env.ts`
- `packages/collectors/src/spool.ts`
- `packages/collectors/src/status.ts`
- `packages/collectors/src/transcript-ref.ts`
- `packages/collectors/src/worktree-graph.ts`
