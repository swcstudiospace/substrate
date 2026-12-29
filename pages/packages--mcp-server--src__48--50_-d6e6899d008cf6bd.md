<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/50)","sourcesHash":"72c2dc50b73b70b09fc7b86b6c50e982c1328d7d14fd0820a222df07f0f4624f","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/spacetime-presence-events.ts","packages/mcp-server/src/spacetime-presence-run.ts","packages/mcp-server/src/spacetime-presence-subscribe.ts","packages/mcp-server/src/spacetime-presence.ts","packages/mcp-server/src/sql-literal.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts","packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts"]} -->
# packages/mcp-server/src (48/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` implements the SpacetimeDB presence mirror and its daemon, plus pure helpers for ledger SQL, STATE freshness/ingest/reflect, steering, subgraph templates, Superset bridging, T0 provenance, and tailnet TEI configuration.

## Interface

- `packages/mcp-server/src/spacetime-presence.ts`: `PresenceMirror.cycle(live)`, `discoverLiveSessions`, `parseSessionRows`, `readFileRecord`/`writeFileRecord`/`listFileRecords`, `isSafeSessionId`, `sessionIdFromFileName`, `SUBJECT_OPEN`/`SUBJECT_CLOSE`/`SUBJECT_FALLBACK`/`SUBJECT_RESYNC`, `MAX_DISCOVERED_SESSIONS`; types `LiveSession`, `FileRecord`, `SpacetimePort`, `EventPort`, `PresencePorts`, `CycleReport`.
- `packages/mcp-server/src/spacetime-presence-events.ts`: `endpointFromUrl`, `resolveEndpoint`, `infoEntitlesCredential`, `publishJetStream`, `MAX_INBOUND_BYTES`; types `NatsEndpoint`, `PublishAck`.
- `packages/mcp-server/src/spacetime-presence-run.ts`: `parseIntervalMs`, `createEventPort`, `createCliSpacetimePort`, `LIST_OPEN_SESSIONS_SQL`, `DISABLED_EVENTS_ACK`; runs `main()` only under `import.meta.main`.
- `packages/mcp-server/src/spacetime-presence-subscribe.ts`: `parseIntervalMs`, `parseRows`, `LIST_SESSIONS_SQL`; runs `main()` only under `import.meta.main`.
- `packages/mcp-server/src/sql-literal.ts`: `AppendOnlyViolation`, `assertAppendOnly`, `quote`.
- `packages/mcp-server/src/state-freshness.ts`: `computeStateFreshnessLag`, `STATE_FRESHNESS_STALE_AFTER_S`.
- `packages/mcp-server/src/state-ingest.ts`: `stateReflectDocumentName`, `emptyStateIngestFile`, `fileStateIngestStore`, `ingestStateReflectDocument`; types `LastGoodStateReflect`, `StateIngestFile`, `StateReflectDocument`, `StateIngestOutcome`, `StateIngestStore`, `StateIngestOptions`.
- `packages/mcp-server/src/state-reflect.ts`: `isStateReflectPath`, `summaryPhaseOf`, `buildStateReflectEvent`, `STATE_REFLECT_BODY_MAX`; types `StateReflectLineage`, `StateReflectEvent`, `StateReflectOutcome`.
- `packages/mcp-server/src/steering-messaging.ts`: `steeringMessagingFromEnv`, `MessageIndex`, `buildReceipts`, `receiptBody`, `MESSAGE_*_ACTION`, `MESSAGE_KINDS`, `MESSAGE_INDEX_MAX`.
- `packages/mcp-server/src/steering-phase.ts`: `steeringPhasesFromEnv`, `parseBoundary`, `boundaryMatches`, `parseRequires`, `framedBody`, `PhaseBoard`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, `listView`, and `PHASE_*` constants.
- `packages/mcp-server/src/subgraph-library.ts`: `subgraphFromEnv`, `parsePublishInput`, `parseNameInput`, `parseInstantiateInput`, `foldLibrary`, `renameNode`, `instantiateTemplate`, `SUBGRAPH_*` constants.
- `packages/mcp-server/src/superset/alert-bridge.ts`: `supersetAlertPayload`, `SupersetAlertBridge.deliver`, `SUPERSET_ALERT_SUBJECT`, `REPEAT_WINDOW_MS`.
- `packages/mcp-server/src/superset/roles.ts`: `supersetRoleFor`, `mayReadDataset`, `SUPERSET_ROLES`, `AGGREGATE_VIEWS`, `OPERATOR_VIEWS`.
- `packages/mcp-server/src/superset/routes.ts`: `alertRoute`, `viewRoute`, `renderView`, `OPS_DASHBOARDS`, `VIEW_LIFETIME_S`.
- `packages/mcp-server/src/superset/sign-in.ts`: `isSupersetWebhook`, `offersBrowserSignIn`, `effectiveAuthorization`, `SUPERSET_WEBHOOK_USER`, `SUPERSET_WEBHOOK_SURFACE`, `BASIC_CHALLENGE`.
- `packages/mcp-server/src/superset/fake-superset.test-support.ts`: `fakeSuperset`, `READ_ONLY_DATABASE` — test support only in the shown source.
- `packages/mcp-server/src/t0-provenance.ts`: `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, `authorizeT0Supersede`, `isT0Kind`, `T0_KINDS`.
- `packages/mcp-server/src/tailnet-tei-config.ts`: `parseTailnetTeiConfig`, `tailnetToTeiConfig`, `isTailnetIpv4`, `TAILNET_EMBED_MODEL`, `TAILNET_EMBED_DIM`.
- No callers outside this slice are shown except internal wiring: the run entry wires `PresenceMirror` to the CLI and JetStream ports, and the subscribe entry polls via the `spacetime` CLI.

## Contracts

- Presence: `cycle` writes file records before mirroring, wraps its body in try/catch and returns `mirrorOk:false` instead of propagating; `emit` throws on a null ack before state advances. `closeAfterMisses` defaults to 2; quarantined unsafe DB ids are persisted and not retried, capped at 1024. State and records are written via `.tmp` + `renameSync` with mode `0600`; `_mirror.json` `known` is rebuilt null-prototype.
- Discovery accepts a `/proc` candidate only if the path contains `/.omp/agent/` and `/sessions/`, ends `.jsonl`, the file exists and `isFile()`, `stat.uid` equals both the referencing pid owner and `ownUid` when known, and the first 8 header lines contain a parseable `{"type":"session"}` record whose `id` matches; results are deduped, sorted, capped at 512.
- `endpointFromUrl` returns null for non-`nats:`/`tls:`/`nats+tls:` schemes, missing hostname, invalid port, or plaintext non-loopback host (`localhost`, `127.0.0.1`, `::1`). `infoEntitlesCredential` returns true for TLS or credential-free endpoints, otherwise requires parsed INFO with `auth_required===true` and non-empty `server_id`/`id` and `server_name`/`name`. `publishJetStream` resolves null on error, close, `-ERR`, oversize inbound (`MAX_INBOUND_BYTES`), malformed MSG, bad ack shape, or timeout (3s connect + 3s ack); it destroys the socket on settle.
- `resolveEndpoint` reads only `PRESENCE_NATS_URL`; `createEventPort` returns `DISABLED_EVENTS_ACK` when `PRESENCE_EVENTS==="0"` and adds `dedupe_key` to the JSON payload. The CLI port throws on `!isSafeSessionId` before invoking `register_session`/`close_session`.
- `assertAppendOnly` checks both `backslashEscapes` readings of `sqlStructure`, rejects any interior `;` after stripping one trailing `;`, and allows only `select|insert|create|show|describe|explain|with` as the leading verb, throwing `AppendOnlyViolation`. `quote` returns `NULL` for null/non-finite numbers, doubles `'` and optionally doubles `\`.
- `computeStateFreshnessLag` returns `lagSeconds:null, stale:false, reason:"unknown:…"` when no finite candidate or `nowMs` exists, clamps negative lag to 0, and marks stale only above 300s; its try/catch returns the same unknown shape.
- `ingestStateReflectDocument` validates T0 provenance (`context`) and non-blank name/content before upload, retries 409s with `BUSY_BACKOFF_MS` (1s–16s), deletes only the document found under `doc.name`, stamps `last_attempt` on every exit, replaces `last_good_state_reflect` only after upload, track resolution, scan and parse poll all succeed, and returns `{ok:false,…}` rather than throwing; `busy:true` is set only for parse-timeout/track-no-documents style reasons coded in the function.
- `buildStateReflectEvent` returns structured `{ok:false, code}` for non-trigger path, blank lineage fields, or empty body; on success it hashes the unredacted body, redacts, and caps at 8192 chars plus a truncation marker. `isStateReflectPath` matches `.planning/STATE.md` or `.planning/phases/…/<​N>-SUMMARY.md` only.
- Steering: `MessageIndex` evicts LRU beyond 2000 and `firstDelivery` returns true once per known id. `buildReceipts` keeps the earliest timestamp per kind, adds `applied`/`declined` only from an acknowledged record with `reason===undefined`, and sorts by fixed kind order. `parseBoundary`/`parseRequires` reject unknown fields/values; `framedBody` checks byte cap and agent hazard regex after framing; `PhaseBoard` refuses duplicates, 500 board-wide, 10 per target; `evaluatePreconditions` treats `PAUSED`/`CONTEXT_REFRESH` and `nodeState==="unavailable"` as unmet. `foldPhaseNotes` ignores malformed rows and lets a close note precede its staged note.
- Subgraph: `foldLibrary` keeps the newest entry per name, skips entries with 0 or >200 nodes or >500 edges; `instantiateTemplate` rewrites only ids prefixed `${source_graph}/` and resets node states to null.
- Superset: `supersetAlertPayload` returns only `{alerts:1, chart_id, dashboard_id}` with positive safe-integer ids or null. `SupersetAlertBridge.deliver` returns `malformed`/`nats-off`/`not-published`/`repeat`/`published`, dedupes by body sha256 for 5 minutes (max 1000 entries, oldest evicted), shares one in-flight publish per digest, and derives the broker dedupe key from digest prefix plus first-seen window bucket. Routes return 404 when `plane===null`, 401 for null/empty/`anonymous` surface; `viewRoute` allows only `OPS_DASHBOARDS` keys and http(s) embed origins. `isSupersetWebhook` binds method+path and compares sha256 digests with `timingSafeEqual`.
- T0: `validateT0Provenance` rejects unknown kinds and lists every missing field (`worktree`, `project`, `agent/session`, `event`, non-64-hex `content_hash`); cross-scope reads deny unless `sharedScope===true`; supersede requires `supersedes===currentHash`.
- Tailnet TEI: both URL and key unset yields `disabled`, exactly one yields `refused`; http requires `isTailnetIpv4` (100.64.0.0/10 literal), loopback on port 8080 yields `refused-overlap`, bad dimension pins are ignored rather than refusing.

## Connections

- Node builtins: `node:net`, `node:tls`, `node:crypto`, `node:fs`/`node:fs/promises`, `node:child_process`, `node:os`, `node:path`.
- Internal: `spacetime-presence-run.ts` → `spacetime-presence.ts`, `spacetime-presence-events.ts`; `state-ingest.ts` → `planes/lightrag.ts`, `redact.ts`, `t0-provenance.ts`, `config.ts`; `state-reflect.ts` → `redact.ts`; `steering-phase.ts` → `env-flag.ts`, `loop-event.ts`, `loop-graph.ts`, `loop-graph-query.ts`, `planning/steering.ts`, `redact.ts`, `repo-scope.ts`; `steering-messaging.ts` → `env-flag.ts`, `planning/steering.ts`; `sql-literal.ts` → `greptime-errors.ts`; `superset/alert-bridge.ts` and `superset/routes.ts`/`sign-in.ts` → `planes/nats.ts`, `planes/superset.ts` (types only in shown code); `tailnet-tei-config.ts` → `config.ts`; `subgraph-library.ts` → `env-flag.ts`, `types.ts`.
- External processes/services invoked in shown code: `spacetime` CLI via `execFile`, NATS/JetStream over raw socket, `/proc` filesystem, Bun's `Bun.serve`/`Bun.sleep` in test support and ingest sleep default.

## Review notes

- Check dedupe-key stability across retries and restarts in `PresenceMirror` (`closeStamp`, `markCloseEmitted`, `resetFirstSeenOnClose`, fallback/resync episode keys) and in `SupersetAlertBridge` (window bucket from first-seen time).
- Check any change to `isSafeSessionId`/`SAFE_SESSION_ID_RE` against all uses: file paths, CLI arguments, DB-row quarantine, and `readFileRecord` traversal guard.
- Check ordering in `cycle`: file-record write, emit-before-state-advance, `saveState` failure restoring outage state, zombie `open:false` reconcile, and startup reconcile running once per process.
- Check `publishJetStream` framing: MSG header parsing, `MAX_INBOUND_BYTES` on both buffer and advertised size, phase gating (`info`→`pong`→`ack`), and that credentials are written only after `infoEntitlesCredential` passes.
- Check `sqlStructure`/`skipQuoted` under both backslash readings for comment, doubled-quote, and unterminated-literal inputs; check `quote` callers pass the probed dialect flag.
- Check `framedBody` caps after redaction+prefix, `foldPhaseNotes` close-before-stage tolerance, and `listView` never exposing body or `requires` values.
- Check Superset route changes keep the numbers-only alert payload, dashboard allowlist, parsed-origin CSP `frame-src`, and `scriptJson` `<​` escaping; check `fake-superset.test-support.ts` still mirrors the real client's auth/CSRF expectations it encodes.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/spacetime-presence-events.ts`
- `packages/mcp-server/src/spacetime-presence-run.ts`
- `packages/mcp-server/src/spacetime-presence-subscribe.ts`
- `packages/mcp-server/src/spacetime-presence.ts`
- `packages/mcp-server/src/sql-literal.ts`
- `packages/mcp-server/src/state-freshness.ts`
- `packages/mcp-server/src/state-ingest.ts`
- `packages/mcp-server/src/state-reflect.ts`
- `packages/mcp-server/src/steering-messaging.ts`
- `packages/mcp-server/src/steering-phase.ts`
- `packages/mcp-server/src/subgraph-library.ts`
- `packages/mcp-server/src/superset/alert-bridge.ts`
- `packages/mcp-server/src/superset/fake-superset.test-support.ts`
- `packages/mcp-server/src/superset/roles.ts`
- `packages/mcp-server/src/superset/routes.ts`
- `packages/mcp-server/src/superset/sign-in.ts`
- `packages/mcp-server/src/t0-provenance.ts`
- `packages/mcp-server/src/tailnet-tei-config.ts`
