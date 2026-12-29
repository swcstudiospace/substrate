<!-- openwiki:v1 {"module":"packages/cli/src/steer","sourcesHash":"ec63a6774435a87facf2d78eda3a1c8c7d30359ffb887f954b4d2f20d0cdddae","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/cli/src/steer/binding-record.ts","packages/cli/src/steer/client.ts","packages/cli/src/steer/index.ts","packages/cli/src/steer/plain.ts","packages/cli/src/steer/render.ts","packages/cli/src/steer/repo.ts"]} -->
# packages/cli/src/steer

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the `substrate steer` terminal commands for live-session steering, including local credential persistence, server calls, and human-readable output.

## Interface

- `packages/cli/src/steer/index.ts` exports `runSteer`, `parseSteerArgs`, `abortableSleep`, exit-code constants `EXIT_DONE`/`EXIT_FAILED`/`EXIT_USAGE`/`EXIT_REFUSED`, `STEER_USAGE`, listen constants, and types `SteerDeps` and `ParsedSteer`. `runSteer` dispatches the `open`, `heartbeat`, `close`, `forget`, `sessions`, `status`, `queue`, `ack`, `message`, `receipts`, `mark-read`, `list`, `listen`, and `context` subcommands.
- `packages/cli/src/steer/client.ts` exports `createSteerClient` returning a `SteerClient` with `open`, `heartbeat`, `close`, `sessions`, `directives`, `directiveListing`, `queue`, `acknowledge`, `message`, `receipts`, `markRead`, `wait`, and `context`; also `parseDirective`, `parseContextDigest`, `parseWriteReply`, `toolSuccessMissing`, pattern/limit constants, and result/session/directive/digest types. `packages/cli/src/steer/index.ts` calls `createSteerClient`, `toolSuccessMissing`, and the exported validators/constants.
- `packages/cli/src/steer/binding-record.ts` exports `serverIdentity`, `bindingRecordPath`, `loadBindingRecord`, `saveBindingRecord`, `updateBindingExpiry`, `removeBindingRecord`, `reclaimDeadBindingRecords`, `BindingRecordError`, `LIVE_SESSION_ID_PATTERN`, `SESSION_BINDING_PATTERN`, `MAX_BINDING_BYTES`, `MAX_BINDING_RECORDS`, and record/option types. `packages/cli/src/steer/index.ts` calls them during `open`, `heartbeat`, `close`, `forget`, pre-selection, and directory reclaim.
- `packages/cli/src/steer/plain.ts` exports `plain(text, max)`, called by `packages/cli/src/steer/client.ts`, `packages/cli/src/steer/index.ts`, and `packages/cli/src/steer/render.ts`.
- `packages/cli/src/steer/render.ts` exports `renderSessions`, `renderSessionLine`, `renderDirectives`, `renderDirectiveLine`, `renderWriteReply`, `renderDigest`, `boundLines`, `ageText`, `ageOf`, and `MAX_DIGEST_CHARS`, called by `packages/cli/src/steer/index.ts`.
- `packages/cli/src/steer/repo.ts` exports `repoSlugFromRemote` and `repoSlugOfWorktree`; no caller is shown in the given files except that `SteerDeps.repo` in `packages/cli/src/steer/index.ts` supplies the same `owner/name` shape.

## Contracts

- `packages/cli/src/steer/binding-record.ts` requires exactly six record fields, `version: 1`, matching expected `server_identity`/`surface`/`session_id`, hex patterns for server identity and `session_binding`, `ls_` plus 64 lowercase hex for session ids, and a parseable `expires_at`. `serverIdentity` accepts only `http:`/`https:` URLs without username, password, query, fragment, `?`, `#`, or userinfo and hashes the trailing-slash-stripped URL string.
- Record files must be regular, non-symlink, single-link, mode `0600`, owned by the current uid when available, and at most `MAX_BINDING_BYTES`; containing directories must be non-symlink directories, mode `0700` at the leaf, without group/other write above except a root-owned sticky ancestor, and owned by the current uid or root at ancestors. Reads re-check `dev`/`ino` after parsing. Writes use exclusive `.lock` files, refuse an existing target, cap the directory at `MAX_BINDING_RECORDS`, publish by exclusive temp file, `fsync`, rename, and directory `fsync`; update/remove require the stored `session_binding` to equal the expected record. `BindingRecordError` codes are `missing`, `invalid`, and `unavailable`; `ENOENT` on read maps to `missing`, lock/persist failures in `locked` map to `unavailable`.
- `reclaimDeadBindingRecords` processes only names matching `^[0-9a-f]{64}\.json$` in sorted order, verifies each record hashes back to its own path, removes only when the supplied `isDead` resolves true, and propagates read, validation, and `isDead` errors.
- `packages/cli/src/steer/client.ts` returns `SteerResult<​T>` rather than throwing from `createSteerClient` methods shown. Guards reject non-objects, missing fields, enum values outside `STEER_ACTIONS`, `STEER_PRIORITIES`, `STEER_OUTCOMES`, directive status, and history values, and malformed timestamps; `parseDirectives` sets `complete` only for a present non-`unavailable` history with `history_truncated === false`. Bodies over `MAX_RESPONSE_CHARS` are `bad-response`; abort/timeout names become `timeout`; fetch rejection otherwise becomes `unreachable`; HTTP `401` becomes `unauthorized`; plain HTTP `404` becomes `not-found`, typed `not-found` refusals become `session-not-found`, typed HTTP `503` session-unavailable becomes `session-unavailable`, and other HTTP `5xx` become `server-error` unless a typed refusal is passed through for writes. Non-success `WriteReply.raw` retains only `status`, normalized `reason`, allow-listed `error_code`, and `errors: []` for `misconfigured`, dropping `directive_id`, `checkpoint_hint`, and `session_state`.
- MCP tool calls in `packages/cli/src/steer/client.ts` parse plain JSON or SSE `data:` events, select only an event with `id === 1` containing `result` or `error`, echo only allow-listed tool error codes or a numeric JSON-RPC code, and require per-tool success fields via `toolSuccessMissing` before returning `ok: true`.
- `packages/cli/src/steer/index.ts` rejects unknown or duplicate flags, flags missing values, wrong positional counts, and invalid ids, actions, priorities, statuses, limits, formats, surfaces, and bodies before dispatch. `queue` body is limited by raw length (`4096`), while `message` body is limited after trimming (`1024`). Refusal codes `unauthorized`, `refused`, `not-found`, `session-not-found`, and `session-unavailable` map to exit `3`; other failures map to `1`; parse errors map to `2`. `listen` deduplicates printed directive ids up to `LISTEN_PRINTED_MAX`, retries only `unreachable`/`timeout`/`server-error`, backs off exponentially up to `LISTEN_BACKOFF_MAX_MS`, and caps polls and pauses by `--max-wait-ms`.
- `plain` replaces code points below `0x20` and `0x7f` with spaces, collapses repeated spaces, trims, and truncates with `…`. `packages/cli/src/steer/render.ts` bounds digest text via `boundLines`, shows at most six fields per digest item and five notes.

## Connections

- `packages/cli/src/steer/binding-record.ts` depends on Node `node:crypto`, `node:fs`, `node:os`, and `node:path`; its default directory is `~/.local/state/substrate/live-sessions`, overridable by `directory` or `path` options.
- `packages/cli/src/steer/client.ts` depends on an injected or global `fetch`, `AbortSignal.timeout` by default, the base `url`, optional bearer `token`, and optional session-binding header `X-Substrate-Session-Binding`; it calls `/steering/sessions`, `/steering/sessions/heartbeat`, `/steering/sessions/close`, `/steering/directives`, `/steering/queue`, `/steering/acknowledge`, `/steering/wait`, `/session/context`, and `/mcp`.
- `packages/cli/src/steer/index.ts` depends on `SteerDeps` for URL, per-surface token lookup, timeout, clock, repo slug, output sinks, fetch/signal/sleep seams, interrupt signal, and binding directory.
- `packages/cli/src/steer/repo.ts` depends on the `Runner` type from `packages/worktree-snapshot/src/index.ts` and runs `git -C <​worktree> remote get-url origin`.

## Review notes

- Check any change to id, surface, action, priority, status, history, or error-code lists against both validation and every caller that re-validates, especially `toolSuccessMissing` use in `packages/cli/src/steer/client.ts` and `packages/cli/src/steer/index.ts`.
- Check record-path hashing, directory walking, file modes, `O_NOFOLLOW`/`O_EXCL` flags, lock cleanup, temp-file cleanup, and `dev`/`ino` re-checks together; weakening one changes the read/write behaviour of `packages/cli/src/steer/binding-record.ts`.
- Check HTTP status handling before body parsing and typed-refusal handling after it, since `packages/cli/src/steer/client.ts` orders `401`, size, JSON parse, typed `404`/`503`, plain `404`, and `5xx` deliberately.
- Check exit-code mapping in `packages/cli/src/steer/index.ts` separately from `SteerFailureCode` additions, and check `listen` cursor advancement, duplicate suppression, pacing, backoff, interrupt checks, and budget truncation after any loop edit.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/index.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/planning-report.ts`
- `packages/mcp-server/src/delta-resident.ts`
- `packages/projector/omp/substrate-mesh.ts`
- `packages/projector/src/dataplane/pretool.ts`

## Files

- `packages/cli/src/steer/binding-record.ts`
- `packages/cli/src/steer/client.ts`
- `packages/cli/src/steer/index.ts`
- `packages/cli/src/steer/plain.ts`
- `packages/cli/src/steer/render.ts`
- `packages/cli/src/steer/repo.ts`
