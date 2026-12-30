<!-- openwiki:v1 {"module":"packages/collectors/src (2/3)","sourcesHash":"8fd662063e79d1b5aaaa920c9b521136a53cc57287bf26823607d9c6eb3842e5","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/collectors/src/grok.ts","packages/collectors/src/herdr-map.ts","packages/collectors/src/herdr-state.ts","packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/plane.ts","packages/collectors/src/spool-test-env.ts"]} -->
# packages/collectors/src (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects events and briefs from local agent tools, reconciles them against persisted collector state, and forwards them to the substrate over the emit and data-plane APIs.

## Interface

- `packages/collectors/src/grok.ts` exports `REFUSAL_LOG_INTERVAL_MS`, `logEmitRefusal`, `resetEmitRefusalLog`, `grokEventKey`, `pass`, `resendRange`, `planeDuties`, `guardedPass`, and `watchRound`; its `import.meta.main` entry runs one pass or `--watch` polling, with `--backfill` opting into history.
- `packages/collectors/src/herdr-map.ts` exports `HERDR_AGENT_SURFACES`, `HERDR_UNMAPPED_AGENTS`, `HERDR_UNMAPPED`, `normalizeWireName`, `isRelease`, `setApprovedAgents`, `surfaceForHerdrAgent`, `transitionToEvent`, and `mapHerdrEvent`, plus the `HerdrPane`, `HerdrEvent`, and `HerdrTransition` types.
- `packages/collectors/src/herdr-state.ts` exports `HERDR_STATE_VERSION`, `emptyHerdrState`, `paneIdentity`, `defaultHerdrStatePath`, `loadHerdrState`, `saveHerdrState`, `graphOfPane`, `reconcile`, and `commitReconcile`, plus state, counter, and transition types.
- `packages/collectors/src/herdr.ts` exports `POLL_MS`, `DEBOUNCE_MS`, `attributePane`, `GLOBAL_SUBSCRIPTIONS`, `paneSubscription`, `resolveSocketPath`, `makeLineReader`, and `HerdrCollector`; the class is driven by `runPass`, `flush`, `startWatch`, and `stop`.
- `packages/collectors/src/install-git-hook.ts` exports `CORPUS_HOOKS`, `CORPUS_BLOCK_BEGIN`, `CORPUS_BLOCK_END`, `corpusHookBlock`, `HOOK_STATES`, `installCorpusHooks`, and `uninstallCorpusHooks`; its CLI installs or checks the `post-commit` hook and, with `--corpus`, the three hint hooks.
- `packages/collectors/src/muse.ts` exports `POLL_MS`, `MARKER_START`, `MARKER_END`, `emptyState`, `stateFile`, `loadState`, `saveState`, `repoList`, `pointerBlock`, `ledgerAvailable`, `fetchBrief`, `writeIfChanged`, `ensurePointer`, `ensureExclude`, `briefPathFor`, `installedCursorStop`, `reportDeliveries`, `pass`, and `watchRound`.
- `packages/collectors/src/plane.ts` exports the `Plane` interface, `httpPlane`, `collectorHost`, `SourceLease`, `FormatDrift`, `serveRescans`, `restoreCheckpoint`, `mirrorCheckpoint`, `reportSessions`, `syncIdentities`, `parseManifest`, `submitManifest`, `chunksOf`, `uploadTranscript`, `attestHooks`, `reportBrief`, `trackForwarded`, `reportGone`, `flagSensitive`, `syncMappings`, `backfillOpen`, `holdRefused`, and `postKeyed`, with timing constants such as `RETRY_MS`, `REFRESH_MS`, and `FORMAT_REPORT_MS`.
- `packages/collectors/src/spool-test-env.ts` exports `SPOOL_TEST_ENV_KEYS`, `isolateSpoolEnv`, and `isolatedChildEnv` for test-only environment isolation.

## Contracts

- In `packages/collectors/src/grok.ts`, a file seen for the first time starts at EOF unless `backfill` is set; a shrunken file restarts at offset 0; a trailing partial line is left for the next pass. Three consecutive failed posts stop reading further logs in that pass. Offsets advance after stored, refused, and spooled outcomes, but a line whose post failed as unreachable, was not spooled, and may not have been received is re-read next pass. `grokEventKey` hashes path, session id, byte offset, and line content.
- `logEmitRefusal` in `packages/collectors/src/grok.ts` rate-limits by status and the reason prefix before the first colon, sanitises CR/LF, truncates to 200 characters, and caps its cache at 32 entries.
- `packages/collectors/src/herdr-state.ts` treats a missing or non-version-2 state file as a first run; a seeded first run emits no transitions. `reconcile` records an `unknown` status without emitting, ends and restarts a session when the agent changes or the pane's directory names a different graph, and ends sessions for panes absent from the snapshot. `commitReconcile` advances stored, refused, and spooled transitions, counts spooled as failed, and blocks later transitions for an identity once one fails or is skipped.
- `packages/collectors/src/herdr-map.ts` returns null from `surfaceForHerdrAgent` for empty, unmapped, and unknown agent ids, with operator-approved mappings taking precedence; `mapHerdrEvent` maps only `pane.output_matched` and redacts matched text.
- `packages/collectors/src/herdr.ts` runs at most one pass at a time, debounces pushes, and treats a failed `session.snapshot` as an outage that increments the failed counter without advancing pane state, except that a first run stays a first run.
- `packages/collectors/src/install-git-hook.ts` leaves foreign hooks and damaged corpus blocks untouched; `uninstallCorpusHooks` removes only the substrate block and deletes the file only when nothing but a shebang remains.
- `packages/collectors/src/muse.ts` requires `SUBSTRATE_MUSE_REPOS` to be a non-empty list of absolute paths, treats a 304 as valid only when an etag was sent, refuses a `.substrate` path that is a symlink or resolves outside the repo, leaves an `AGENTS.md` with an orphan marker untouched, and counts a down ledger as `fetch_failed` per repo while still ensuring the pointer.

## Connections

- `packages/collectors/src/grok.ts` depends on `mapGrokEvent` and `decodeSessionCwd` from the grok mapping module, `postEvent` and spool helpers from the emit module, `repoSlug` and `branchFor` from git context, and lease, checkpoint, rescan, and drift helpers from `packages/collectors/src/plane.ts`.
- `packages/collectors/src/herdr.ts` and `packages/collectors/src/herdr-state.ts` depend on each other and on `packages/collectors/src/herdr-map.ts`, git context, the worktree graph helper, and the emit and spool modules; `packages/collectors/src/herdr-state.ts` also reads and writes its JSON state file with tmp-plus-rename.
- `packages/collectors/src/muse.ts` depends on `redact`, bounded git helpers, the worktree graph helper, the cursor stop module, and plane reporting for briefs, manifests, and hook attestation.
- `packages/collectors/src/plane.ts` depends on the dataplane client, the bearer token resolver, and `redact`; all plane calls return null or false on failure rather than throwing into a pass.

## Review notes

- Check offset and session-identity semantics first: any change to `grokEventKey`, herdr `paneIdentity`, or `session_id` construction affects deduplication and session continuity across restarts.
- Preserve the advance/no-advance rules in `pass` and `commitReconcile`; advancing on a failed, unspooled emit loses events, and not advancing on stored, refused, or spooled emits duplicates them.
- Verify lease behaviour in `SourceLease.tick` and callers: `refused` must emit nothing, `unleased` must fall back to the unleased pass, and a fenced instance must stay refused.
- Keep the prototype-safe unmapped counting in `packages/collectors/src/herdr-state.ts` (`Object.hasOwn` reads, `Object.defineProperty` writes) when touching counters loaded from disk.
- Recheck symlink, realpath, and marker-integrity guards in `packages/collectors/src/muse.ts` and `packages/collectors/src/install-git-hook.ts` before relaxing any file-write path, and confirm new spool-related environment variables are added to `SPOOL_TEST_ENV_KEYS`.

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
