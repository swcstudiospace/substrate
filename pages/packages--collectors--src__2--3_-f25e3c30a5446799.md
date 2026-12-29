<!-- openwiki:v1 {"module":"packages/collectors/src (2/3)","sourcesHash":"769510bc0a0a710874f8a7f333d86d765772cd6e47f08177fc845623fa8d8c4b","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/collectors/src/grok.ts","packages/collectors/src/herdr-map.ts","packages/collectors/src/herdr-state.ts","packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/plane.ts","packages/collectors/src/spool-test-env.ts"]} -->
# packages/collectors/src (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module collects Grok, herdr, Git, and Muse activity, reconciles it against persisted collector state, and forwards events, briefs, and data-plane reports to the substrate server.

## Interface

- `packages/collectors/src/grok.ts` exports `REFUSAL_LOG_INTERVAL_MS`, `logEmitRefusal`, `resetEmitRefusalLog`, `grokEventKey`, `pass`, `resendRange`, `planeDuties`, `guardedPass`, and `watchRound`; its CLI entry point handles `--once`, `--watch`, and `--backfill`.
- `packages/collectors/src/herdr-map.ts` exports `HERDR_AGENT_SURFACES`, `HERDR_UNMAPPED_AGENTS`, `HERDR_UNMAPPED`, `normalizeWireName`, `isRelease`, `setApprovedAgents`, `surfaceForHerdrAgent`, `transitionToEvent`, and `mapHerdrEvent`, plus `HerdrPane`, `HerdrEvent`, and `HerdrTransition` types.
- `packages/collectors/src/herdr-state.ts` exports `HERDR_STATE_VERSION`, `emptyHerdrState`, `paneIdentity`, `defaultHerdrStatePath`, `loadHerdrState`, `saveHerdrState`, `graphOfPane`, `reconcile`, `commitReconcile`, and associated state and transition types.
- `packages/collectors/src/herdr.ts` exports `POLL_MS`, `DEBOUNCE_MS`, `attributePane`, `GLOBAL_SUBSCRIPTIONS`, `paneSubscription`, `resolveSocketPath`, `makeLineReader`, and `HerdrCollector` with `fromArgs`, `markDirty`, `flush`, `runPass`, `startWatch`, and `stop`.
- `packages/collectors/src/install-git-hook.ts` exports `CORPUS_HOOKS`, `CORPUS_BLOCK_BEGIN`, `CORPUS_BLOCK_END`, `corpusHookBlock`, `HOOK_STATES`, `installCorpusHooks`, and `uninstallCorpusHooks`; its CLI installs or checks `post-commit` and optional corpus hooks.
- `packages/collectors/src/muse.ts` exports `POLL_MS`, `MARKER_START`, `MARKER_END`, `emptyState`, `stateFile`, `loadState`, `saveState`, `repoList`, `pointerBlock`, `ledgerAvailable`, `fetchBrief`, `writeIfChanged`, `ensurePointer`, `ensureExclude`, `briefPathFor`, `installedCursorStop`, `reportDeliveries`, `pass`, and `watchRound`.
- `packages/collectors/src/plane.ts` exports the `Plane` interface, `httpPlane`, `collectorHost`, `SourceLease`, `serveRescans`, `restoreCheckpoint`, `mirrorCheckpoint`, `reportSessions`, `syncIdentities`, `FormatDrift`, `parseManifest`, `submitManifest`, `chunksOf`, `uploadTranscript`, `installedContent`, `attestHooks`, `reportBrief`, `trackForwarded`, `reportGone`, `flagSensitive`, `syncMappings`, `backfillOpen`, `holdRefused`, and `postKeyed`.
- `packages/collectors/src/spool-test-env.ts` exports `SPOOL_TEST_ENV_KEYS`, `isolateSpoolEnv`, and `isolatedChildEnv` for tests.

## Contracts

- In `packages/collectors/src/grok.ts`, a first-seen log starts at end-of-file unless `backfill` is set, a shrunken log restarts at offset `0`, a trailing partial line is left for the next pass, and three consecutive failed posts stop reading further lines in that pass. Offsets advance after stored, refused, buffered, or dead-lettered outcomes, but rewind to the line start when a post was neither spooled nor possibly received and failed as unreachable. `grokEventKey` hashes path, session, byte offset, and line content.
- `logEmitRefusal` in `packages/collectors/src/grok.ts` strips CR/LF, truncates the error to 200 characters, keys rate limiting by status plus the text before the first colon, suppresses repeats for `REFUSAL_LOG_INTERVAL_MS`, and caps its cache at 32 entries.
- In `packages/collectors/src/herdr-state.ts`, `reconcile` derives events only from snapshot diffs; `seed` mode produces a `seeded` state and no transitions. A status of `unknown` updates `raw_status` silently, and returning to the last emitted status produces no event. An agent change, a missing agent for a tracked pane, a graph change when a directory is reported, or a pane absent from the snapshot produces a `session.end`. Unmapped agents increment `counters.unmapped` once per pane identity, using own-property reads and `Object.defineProperty` writes.
- `commitReconcile` in `packages/collectors/src/herdr-state.ts` advances pane state for `stored`, `refused`, and `spooled` outcomes, counts `spooled` as `failed`, and blocks later transitions for the same identity after `failed` or `skipped`.
- `loadHerdrState` in `packages/collectors/src/herdr-state.ts` treats a missing, unparsable, or non-version-2 file as a first run and drops pane records without a mappable surface. `saveHerdrState` writes through a `.tmp` file plus rename and returns `false` on failure.
- In `packages/collectors/src/herdr.ts`, `runPass` returns `{ emitted: 0, failed: 1 }` and does not save advanced pane state when `session.snapshot` fails; on a first run it saves the seed without calling `post`. One `events.subscribe` is sent per socket, the global socket subscribes to the four `GLOBAL_SUBSCRIPTIONS`, and each pane socket subscribes only to `pane.agent_status_changed` for that pane.
- In `packages/collectors/src/install-git-hook.ts`, an existing `post-commit` without the marker is reported as `foreign-hook` and not overwritten; corpus hooks whose begin/end markers are missing once, repeated, or reversed are treated as foreign and not rewritten. `uninstallCorpusHooks` removes only the marked block and deletes the file only when the remainder is shebang or blank lines. Git timeout or spawn error yields `unknown`, distinct from `not-a-repo`.
- In `packages/collectors/src/muse.ts`, `repoList` throws on an empty list or a non-absolute entry. `fetchBrief` returns failure for non-2xx responses, empty bodies, network errors, and a `304` when no ETag was sent. A stored ETag is sent only while the brief file exists. `briefPathFor` returns `null` for a symlinked `.substrate` or one resolving outside the resolved repo root. `ensurePointer` leaves `AGENTS.md` unchanged and increments `orphan_pointer` when a start marker has no matching end marker.
- In `packages/collectors/src/plane.ts`, `httpPlane` returns `null` when the data plane is disabled, and maps `dataplane.disabled`, `dataplane.unknown-feature`, and `dataplane.unavailable` replies to `null`. `SourceLease.tick` returns `refused` after the lease is lost to another instance, `unleased` when the plane does not answer, and `held` after acquire or renew. `serveRescans` does not modify offsets.

## Connections

- `packages/collectors/src/grok.ts` depends on `packages/collectors/src/grok-map.ts`, `packages/collectors/src/emit.ts`, `packages/collectors/src/plane.ts`, `packages/collectors/src/git-context.ts`, and `packages/cli/src/guards.ts`.
- `packages/collectors/src/herdr.ts` and `packages/collectors/src/herdr-state.ts` depend on `packages/collectors/src/herdr-map.ts`, `packages/collectors/src/emit.ts`, `packages/collectors/src/spool.ts`, `packages/collectors/src/git-context.ts`, `packages/collectors/src/worktree-graph.ts`, and `packages/mcp-server/src/types.ts`; `packages/collectors/src/herdr-map.ts` also uses `packages/mcp-server/src/redact.ts`.
- `packages/collectors/src/muse.ts` depends on `packages/mcp-server/src/redact.ts`, `packages/collectors/src/cursor-stop.ts`, `packages/collectors/src/git-context.ts`, `packages/collectors/src/worktree-graph.ts`, and `packages/collectors/src/plane.ts`.
- `packages/collectors/src/plane.ts` depends on `packages/projector/src/dataplane/client.ts`, `packages/cli/src/token.ts`, and `packages/mcp-server/src/redact.ts`.

## Review notes

- Check offset arithmetic, partial-line handling, and the failed-post rewind condition in `packages/collectors/src/grok.ts` together, since a change to one affects duplicate or skipped events.
- Check any change to `HERDR_AGENT_SURFACES`, `HERDR_UNMAPPED_AGENTS`, or approved-agent handling in `packages/collectors/src/herdr-map.ts` against the state normalization in `packages/collectors/src/herdr-state.ts`, which drops records whose agent no longer maps to a surface.
- Check identity construction (`paneIdentity`) and graph-change handling in `packages/collectors/src/herdr-state.ts` when snapshot fields change, because both decide when sessions start and end.
- Check socket lifecycle changes in `packages/collectors/src/herdr.ts` for leaked pane sockets, duplicate subscriptions, and passes running after `stop`.
- Check marker and path-safety changes in `packages/collectors/src/install-git-hook.ts` against existing foreign hooks, damaged corpus blocks, and repositories whose hooks path is relative.
- Check ETag, symlink, and marker-span changes in `packages/collectors/src/muse.ts` against deleted brief files and pre-existing `AGENTS.md` content.
- Check `Reply` handling in `packages/collectors/src/plane.ts` for new server codes that should return `null` rather than propagate as failures into a pass.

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
