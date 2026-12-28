<!-- openwiki:v1 {"module":"packages/collectors/src (2/2)","sourcesHash":"4b225c96faba2cccab563f6e410f17f819b9f17246c0dc72d0b35637812cd2ae","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/collectors/src/herdr.ts","packages/collectors/src/install-git-hook.ts","packages/collectors/src/muse.ts","packages/collectors/src/spool-test-env.ts","packages/collectors/src/spool.ts","packages/collectors/src/status.ts","packages/collectors/src/transcript-ref.ts","packages/collectors/src/worktree-graph.ts"]} -->
# packages/collectors/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/collectors/src` implements the herdr and Muse collectors, the git-hook installer, a shared bounded event spool, read-only status reporting, and helpers that attribute repos, worktrees, and transcript locations.

## Interface

- `packages/collectors/src/herdr.ts` exports `POLL_MS`, `DEBOUNCE_MS`, `attributePane`, `GLOBAL_SUBSCRIPTIONS`, `paneSubscription`, `resolveSocketPath`, `makeLineReader`, and `HerdrCollector` with `fromArgs`, `markDirty`, `flush`, `startWatch`, `stop`, and `runPass`; its main block runs one pass or watches.
- `packages/collectors/src/install-git-hook.ts` exports `CORPUS_HOOKS`, `CORPUS_BLOCK_BEGIN`, `CORPUS_BLOCK_END`, `corpusHookBlock`, `HOOK_STATES`, `HookState`, `HookReport`, `installCorpusHooks`, and `uninstallCorpusHooks`; its main block inspects, installs, refreshes, or only checks hooks per repo.
- `packages/collectors/src/muse.ts` exports `POLL_MS`, `MARKER_START`, `MARKER_END`, state types, `emptyState`, `stateFile`, `loadState`, `saveState`, `repoList`, `pointerBlock`, `ledgerAvailable`, `fetchBrief`, `writeIfChanged`, `ensurePointer`, `ensureExclude`, `briefPathFor`, `pass`, and `watchRound`; its main block runs `pass` and optionally repeats it via `watchRound`.
- `packages/collectors/src/spool.ts` exports spool limits, `spoolConfig`, `spoolBackoffMs`, `canonicalJson`, `contentKey`, spool entry/report types, and `EventSpool` with `append`, `drain`, `stats`, `eligible`, `sweepSettled`, and `list`.
- `packages/collectors/src/status.ts` exports `CollectorCounters`, `RefusedLine`, `StatusSummary`, and `summarize`.
- `packages/collectors/src/transcript-ref.ts` exports `TRANSCRIPT_REF_NULL_REASONS`, `TranscriptRefResult`, `cursorTranscriptRef`, `grokTranscriptRef`, and `transcriptRefFor`, which dispatches by surface.
- `packages/collectors/src/worktree-graph.ts` exports `WORKTREE_ROOT`, `worktreeRoots`, and `graphIdForWorktree`, called by `muse.ts` during `pass`.
- `packages/collectors/src/spool-test-env.ts` exports `SPOOL_TEST_ENV_KEYS`, `isolateSpoolEnv`, and `isolatedChildEnv` for tests.

## Contracts

- `HerdrCollector` coalesces pushes and polling through `dirty` plus a single `pumping` promise; a failed `runPass` re-marks dirty. `runPass` returns `{emitted: 0, failed: 1}` and does not reconcile when `session.snapshot` fails, posting transitions in order, blocking later transitions for an identity after a non-spooled failure, and treating a spooled failure as an advancing outcome. Socket RPCs time out after 5,000 ms, ignore malformed lines and mismatched `id`s, and `drop` removes only the affected global or pane socket.
- `install-git-hook.ts` distinguishes `unknown` git failure from `not-a-repo`; existing post-commit hooks that do not contain its marker are left alone, and corpus blocks are rewritten or removed only when exactly one begin marker precedes one end marker. Paths failing its character allowlist stay as placeholders in generated shell.
- `muse.ts` `repoList` throws for an empty list or any non-absolute entry. `fetchBrief` treats 304 as unchanged only when an etag was sent; empty 200 bodies and other non-OK statuses are failures. `pass` skips repos without a slug, counts ledger unavailability per repo, sends a stored etag only while the brief file exists, and leaves the brief unwritten on fetch failure. `briefPathFor` returns null for a symlinked `.substrate` or one resolving outside the repo, and `ensurePointer` makes no write when a start marker has no matching end.
- `spool.ts` clamps configured caps to ceilings, rejects bodies over `SPOOL_BODY_CAP_BYTES`, drops oldest entries to satisfy count and byte caps, expires by TTL and attempt count, and reports drops through `onDrop`. `EventSpool.read` treats a missing file as empty but throws `SpoolReadError` for other read failures; `compact` re-reads under an `O_EXCL` lock and merges retry deltas by entry id. `drain` is single-flight per instance, stops after three consecutive retry outcomes, and `hold` and `skip` outcomes do not consume attempts.
- `status.ts` `summarize` throws on an unparseable `since`, skips non-JSON or ts-less refused lines, and sums object-valued `unmapped` counters into `extras`.
- `transcript-ref.ts` returns explicit null reasons for missing session ids, missing turn identifiers, invalid fields, cursor locator mismatches, and surfaces outside `SURFACES`; candidates are validated through `parseTranscriptRef`. `worktree-graph.ts` returns null for relative, root-equal, traversal-escaping, or non-matching first-segment paths, and the first containing root decides.

## Connections

- `herdr.ts` depends on `node:net`, `../../cli/src/guards.ts`, `./emit.ts`, `./spool.ts`, `./git-context.ts`, `./herdr-map.ts`, and `./herdr-state.ts`.
- `muse.ts` depends on `node:fs`, `node:path`, `../../cli/src/guards.ts`, `../../mcp-server/src/redact.ts`, `./git-context.ts`, and `./worktree-graph.ts`.
- `spool.ts` depends on `node:crypto`, `node:fs`, `node:path`, `../../mcp-server/src/env-flag.ts`, and `../../mcp-server/src/types.ts`.
- `transcript-ref.ts` depends on `../../mcp-server/src/session-events.ts` and `../../mcp-server/src/types.ts`.
- `install-git-hook.ts` and parts of `muse.ts` shell out through `boundedGit` from `./git-context.ts`; `status.ts` reads state and refused-emit files from disk; `worktree-graph.ts` uses only string and `posix` path operations.

## Review notes

- Check debounce, single-flight, outage, and blocked-identity behaviour together when touching `herdr.ts`, and verify socket cleanup in `stop` for every start path.
- When changing generated hooks, test absent, own, foreign, damaged-marker, symlink/non-file, and shebang-only cases, plus paths rejected by the allowlist.
- For `muse.ts`, test ledger-down, no-slug, 304 with and without a stored etag, deleted brief files, orphan markers, and symlinked `.substrate` cases.
- For `spool.ts`, test concurrent append during drain, torn tails, oversize files, failed write-backs, stale locks, and merged attempt counts across processes.
- For `transcript-ref.ts` and `worktree-graph.ts`, keep null-reason and first-root decisions stable for every surface and root ordering.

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
