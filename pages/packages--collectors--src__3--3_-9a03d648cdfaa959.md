<!-- openwiki:v1 {"module":"packages/collectors/src (3/3)","sourcesHash":"34205f1fa2dd912cbae268e703b524ad058bcdec813db4f8fa3ddcbf7995eda2","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/collectors/src/spool.ts","packages/collectors/src/status.ts","packages/collectors/src/transcript-ref.ts","packages/collectors/src/worktree-graph.ts"]} -->
# packages/collectors/src (3/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/collectors/src` provides shared collector support for durable event delivery, read-only status reporting, transcript pointers, and worktree-to-graph attribution.

## Interface

`packages/collectors/src/spool.ts` exports `EventSpool` with `append(candidate)`, `drain(deliver, {budgetMs, all?})`, `stats()`, `eligible(all)`, `sweepSettled()`, and `list()`, plus `spoolConfig(env)`, `spoolBackoffMs(attempt, random?)`, `canonicalJson(value)`, `contentKey(parts)`, cap constants (`DEFAULT_SPOOL_MAX`, `DEFAULT_SPOOL_MAX_BYTES`, `DEFAULT_SPOOL_TTL_H`, `DEFAULT_SPOOL_MAX_ATTEMPTS`, `MIN_SPOOL_MAX_BYTES`, `SPOOL_BODY_CAP_BYTES`), `IDEMPOTENCY_KEY_PATTERN`, and types including `SpoolEntry`, `SpoolCandidate`, `SpoolDelivery`, `SpoolDropReport`, `SpoolDrainReport`, `SweepResult`, and `SpoolStats`.

`packages/collectors/src/status.ts` exports `summarize(states, refusedLines, since?)` and types `CollectorCounters`, `RefusedLine`, and `StatusSummary`; as a main module it parses `--since`, `--state-dir`, and `--json`.

`packages/collectors/src/transcript-ref.ts` exports `cursorTranscriptRef(facts)`, `grokTranscriptRef(facts)`, `transcriptRefFor(surface, facts)`, `TRANSCRIPT_REF_NULL_REASONS`, and result types. `packages/collectors/src/worktree-graph.ts` exports `WORKTREE_ROOT`, `worktreeRoots(env)`, and `graphIdForWorktree(path, roots?)`.

## Contracts

`EventSpool` stores entries as JSON lines ordered as read from the file. `append` creates `attempts: 1`, a random 12-hex-character `id`, `next_at` from `spoolBackoffMs(0)`, and truncates `last_reason` and retry reasons to 120 characters. It rejects bodies over `SPOOL_BODY_CAP_BYTES`, single lines over `maxBytes`, and entries already at `maxAttempts`, reporting each through `onDrop`. `spoolConfig` accepts only digit strings for caps, clamps them to stated minima and ceilings with warnings, treats an unrecognized mode as `off`, and never throws for invalid values shown.

Reads ignore a non-newline-terminated tail and count malformed or invalid lines; a missing file parses as empty, while other read failures produce `SpoolReadError` and are surfaced as unreadable rather than empty by `tryRead` callers. `compact` and appends that may cross caps rewrite via a `${path}.${pid}.tmp` file followed by rename, merging updates by entry `id`, adding retry `attemptsDelta`, and taking the later `next_at`. Rewrites drop entries past TTL, at `maxAttempts`, or beyond line/byte caps, oldest first, and announce drops only after a successful rewrite. Lock acquisition uses `O_EXCL` creation of `${path}.lock`, waits up to `lockWaitMs`, and unlinks locks older than `lockStaleMs`.

`drain` shares one in-flight pass per instance, stops on `hold`, after three consecutive `retry` outcomes, or when `budgetMs` is exhausted, leaves `skip` entries untouched, and flushes settled updates every 25 unwritten entries and at the end. If the final write-back fails, settled entries remain in the file and are not counted as dropped. `summarize` throws on an unparsable `since`, skips non-JSON or `ts`-less refused lines while counting them in `skipped`, and includes refused lines with `ts >= since`. Transcript functions return `{ref: null, reason}` instead of throwing for missing ids, unsupported surfaces, invalid fields, or locator mismatch, except that non-`SessionEventError` errors from validation are rethrown. `graphIdForWorktree` returns `null` for missing, relative, root-equal, outside-root, or invalid-first-segment paths, and the first containing root decides the result.

## Connections

`packages/collectors/src/spool.ts` depends on `node:crypto`, `node:fs`, and `node:path`, on `envFlag` from `packages/mcp-server/src/env-flag.ts`, and on `EventInput` from `packages/mcp-server/src/types.ts`; delivery itself is supplied by the caller as the `deliver` callback. `packages/collectors/src/status.ts` reads state JSON and `refused-emits.jsonl` files from disk and imports `COUNTERS_KEY` from `packages/collectors/src/emit.ts`. `packages/collectors/src/transcript-ref.ts` depends on `parseTranscriptRef`, `SessionEventError`, and `TranscriptRef` from `packages/mcp-server/src/session-events.ts` and on `SURFACES` and `Surface` from `packages/mcp-server/src/types.ts`. `packages/collectors/src/worktree-graph.ts` depends only on `node:path`.

## Review notes

Check that `EventSpool` never holds the file lock across `deliver`, that concurrent appends during a drain survive the re-read in `rewriteLocked`, and that retry merging cannot decrease `attempts` or move `next_at` backwards. Check cap changes against `mayCross`, torn-tail handling, oversized-file tail reads, and that `onDrop` is only announced for committed rewrites except for direct append refusals. Check that callers pass already-redacted events, since `append` serializes `candidate.event` as given. For status changes, preserve the ordering of rotated refused files and the `skipped` count. For transcript changes, verify each surface branch still returns a reasoned `null` rather than fabricating identifiers, and for worktree changes, verify root ordering, POSIX normalization, and traversal rejection.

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

- `packages/collectors/src/spool.ts`
- `packages/collectors/src/status.ts`
- `packages/collectors/src/transcript-ref.ts`
- `packages/collectors/src/worktree-graph.ts`
