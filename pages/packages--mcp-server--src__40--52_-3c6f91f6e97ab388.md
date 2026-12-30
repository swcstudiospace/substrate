<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/52)","sourcesHash":"992ad18dca77045e7fb724885626ba51af718c56b48ebede60857bbd34c464dc","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts","packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/nudges/engine.ts","packages/mcp-server/src/nudges/ledger.ts","packages/mcp-server/src/nudges/types.ts"]} -->
# packages/mcp-server/src (40/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides read-only migration diagnostics, a bounded MinIO evidence store with its CLI and event emission, Linear/Notion mirroring of lease and edge state, a node artifact projection, and a nudge ranking and follow-through ledger.

## Interface

- `packages/mcp-server/src/migration-health.ts` exports `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, and `formatMigrationHealth`, with `MigrationDrift`, `PendingMigration`, `MigrationHealthReport`, and `MigrationHealthInputs` types. Within the shown code no caller invokes them.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` creates the `workbooks` table and `workbooks_created_at_idx` index if absent.
- `packages/mcp-server/src/minio-evidence.ts` exports `MinioEvidencePair`, `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, bucket and endpoint constants, and `S3Like`, `MinioPairDeps`, `OpResult`, `BucketEnsure`, `EventOutcome` types. `packages/mcp-server/src/minio-evidence-run.ts` is a CLI entry point calling `parseMinioSettings`, `MinioEvidencePair.fromSettings`, `resolveMinioNatsEndpoint`, and `makeMinioEventPublisher` for `ensure`, `health`, `put`, `get`, `verify`, and `list`.
- `packages/mcp-server/src/minio-evidence-events.ts` exports `resolveMinioNatsEndpoint`, `buildMinioEvent`, `makeMinioEventPublisher`, and `MinioEvent`, `MinioEventOp`, `MinioEventPublisher` types, called by `packages/mcp-server/src/minio-evidence.ts` and `packages/mcp-server/src/minio-evidence-run.ts`.
- `packages/mcp-server/src/minio-s3.ts` exports `MinioS3Client`, `S3Error`, `signRequest`, `encodeKey`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, `sha256Hex`, and `xmlEscape`, used via the `S3Like` surface in `packages/mcp-server/src/minio-evidence.ts`.
- `packages/mcp-server/src/mirror.ts` exports `Mirror`, `createMirror`, `transitionComment`, `edgeSides`, and `MirrorOp`, `MirrorContext`, `MirrorFailure`, `MirrorSuccess`, `EdgeRelation`, `EdgeOutcome`, `RelationRemoval` types. Its public methods are `claim`, `steal`, `release`, `expire`, `force`, `review`, `done`, `close`, `linearState`, `issueText`, `relateEdges`, `removeEdges`, and `describe`.
- `packages/mcp-server/src/node-artifact.ts` exports `nodeArtifact` and `ArtifactEvent`, `NodeArtifact`, `MirrorStatus` types.
- `packages/mcp-server/src/notion.ts` exports `NotionClient`, `NotionError`, `notionPageId`, `buildProperty`, `NOTION_WRITABLE`, `NOTION_VERSION`, and `NOTION_API_URL`, called by `packages/mcp-server/src/mirror.ts` via `writeShaped` and `notionPageId`.
- `packages/mcp-server/src/nudges/engine.ts` exports `proposeNudges`, `rankPeers`, and `NUDGE_LIMIT`; `packages/mcp-server/src/nudges/ledger.ts` exports `NudgeLedger`, `NUDGE_FOLLOW_WINDOW_MS`, and `NUDGE_PENDING_MAX`; `packages/mcp-server/src/nudges/types.ts` exports `parseNudgeMode`, `NUDGE_MODES`, and the `Nudge`, `NudgeSignals`, `NudgePeer`, `NudgeTool`, `NudgeMode` types.

## Contracts

- `analyzeMigrationHealth` in `packages/mcp-server/src/migration-health.ts` computes `healthy` from empty `drift` and empty `unknown_applied` only; `pending` does not affect it. A `null` fixture skips drift comparison and appends an `unavailable` entry; a `null` ledger yields empty `pending`, `unknown_applied`, and `applied_versions`, zero `applied_count`, and an `unavailable` entry unless one starting with `index:` is already present. `parseMigrationDigests` throws unless the input is a non-array object whose keys are digits and values are 64-character lowercase hex. `migrationStepDigest` splits `sql` on `;`, trims, drops empties, joins with `\n`, and returns SHA-256 hex.
- `parseMinioSettings` in `packages/mcp-server/src/minio-evidence.ts` returns `{ok:false}` for a non-URL endpoint, a non-http(s) endpoint, plaintext http to a non-loopback host, or missing access or secret keys. `put`, `get`, `verify`, and `list` on `MinioEvidencePair` return `{ok:false}` for a bucket outside `wave-evidence`/`build-artefacts` or an invalid key, and convert caught S3 errors to `{ok:false}`; `ensure` does the same after partial bucket work. `verify` sets `match` true only when a recorded metadata hash exists and equals the recomputed hash, and also equals a supplied local copy's hash when present. Publisher exceptions in `emit` are caught and reported as `{seq:null, duplicate:false}`; a null endpoint in `makeMinioEventPublisher` returns a publisher resolving `null`.
- `MinioS3Client.request` in `packages/mcp-server/src/minio-s3.ts` throws `S3Error` with status `0` and code `TransportError` on fetch failure, and with the parsed S3 code on non-2xx responses. `headBucket` returns `false` only on a 404 `S3Error` and rethrows otherwise. Requests use `AbortSignal.timeout` with the configured timeout.
- `Mirror` methods in `packages/mcp-server/src/mirror.ts` serialize per `graphId`/`nodeId` through `serialized`, which deletes its chain entry only when it is still the tail. Tracker failures are collected as `MirrorFailure[]` with reasons truncated to 300 characters. Swarm holders take `swarmOnly`, which attempts only a Linear comment. `linearState` returns `null` when Linear is off or no reference exists and otherwise returns the client's result uncaught. `issueText` catches failures and returns `{ok:false}` with a redacted, truncated reason.
- `NotionClient.updatePage` and `writeShaped` in `packages/mcp-server/src/notion.ts` throw `NotionError` before any request when a property is outside `NOTION_WRITABLE`, and `taskGraphPage` throws when the page id is unparseable or the page parent is not the configured data source. `writeShaped` still sends writable, shapable properties and returns one skip description per missing or unshapable property. `buildProperty` returns `null` for unwritable types and for clearing a `status` property.
- `proposeNudges` in `packages/mcp-server/src/nudges/engine.ts` sorts candidates by descending priority, keeps at most one per tool, and caps output at `min(limit, NUDGE_LIMIT)` with `NUDGE_LIMIT` 3. `rankPeers` drops peers whose `session_id` fails `PEEK_INPUT.shape.target_session_id` parsing. `NudgeLedger` in `packages/mcp-server/src/nudges/ledger.ts` keeps one pending entry per surface and tool, counts a repeat delivery only once while pending, counts overflow and window expiry as expired, and `observeCall` counts a follow only within `NUDGE_FOLLOW_WINDOW_MS` and not before delivery.
- `nodeArtifact` in `packages/mcp-server/src/node-artifact.ts` includes only events whose `node_id` matches, classifies lease actions from a fixed set, and orders same-timestamp events by `prev`/`hash` chain links, falling back to input order on a cycle or broken link.
- The CLI in `packages/mcp-server/src/minio-evidence-run.ts` prints one JSON line per command and returns exit 1 for usage and operation failures and exit 2 only for a completed `verify` with `match:false`.

## Connections

- `packages/mcp-server/src/migration-health.ts` depends on `node:crypto`, `node:fs`, `node:path`, and types from `packages/mcp-server/src/index-migrations.ts`; it reads `index-store.migrations.digests.json` beside the module in `readMigrationDigests`.
- `packages/mcp-server/src/minio-evidence.ts` depends on `packages/mcp-server/src/minio-s3.ts` for `MinioS3Client`, `S3Error`, `sha256Hex`, and lifecycle XML, on `packages/mcp-server/src/minio-evidence-events.ts` for event construction, and on a `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts`.
- `packages/mcp-server/src/minio-evidence-events.ts` depends on `endpointFromUrl`, `publishJetStream`, and types from `packages/mcp-server/src/chain-bridge-publisher.ts`, reading only `MINIO_NATS_URL` from the supplied env.
- `packages/mcp-server/src/minio-s3.ts` depends only on `node:crypto` and an injectable fetch function defaulting to global `fetch`.
- `packages/mcp-server/src/mirror.ts` depends on `LinearClient` and state helpers from `packages/mcp-server/src/linear.ts`, `NotionClient` and `notionPageId` from `packages/mcp-server/src/notion.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and types from `packages/mcp-server/src/types.ts` and `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/notion.ts` calls the Notion REST API at the configured base URL with `Authorization` and `Notion-Version` headers and a default 5000 ms timeout.
- `packages/mcp-server/src/nudges/engine.ts` depends on `PEEK_INPUT` from `packages/mcp-server/src/context-window/peek.ts` and `redact` from `packages/mcp-server/src/redact.ts`; `packages/mcp-server/src/nudges/types.ts` depends on `PlaneConfigError` from `packages/mcp-server/src/planes/plane-kit.ts`.

## Review notes

- Changing any migration step's SQL text, including whitespace or comments, changes `migrationStepDigest` output; check fixture regeneration and `drift` kinds `edited`, `missing_fixture_digest`, and `unknown_step` together.
- Check `healthy` still ignores `pending`, and that null fixture or ledger inputs surface in `unavailable` rather than reading as agreement.
- Check bucket scope and key validation stay enforced in `MinioEvidencePair` itself, not only in the CLI, and that `verify` exit code 2 in `packages/mcp-server/src/minio-evidence-run.ts` still requires a completed operation.
- Changing `signRequest` canonicalisation, `encodeKey`, or XML scanning in `packages/mcp-server/src/minio-s3.ts` affects every S3 call; check the error path still exposes only status, code, and parsed message.
- In `packages/mcp-server/src/mirror.ts`, check per-node serialization cleanup, the `ClaimCommentFailed` path that still reports the Linear state to Notion, and that `relateEdges`/`removeEdges` keep per-edge failure isolation.
- In `packages/mcp-server/src/notion.ts`, check `NOTION_WRITABLE` refusals happen before any request and the data-source parent check runs before every write.
- In the nudges modules, check the peer filter, one-per-tool cap, priority ordering, and the ledger's expiry loop, which stops at the first unexpired pending entry.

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

- `packages/mcp-server/src/migration-health.ts`
- `packages/mcp-server/src/migrations/0042-workbooks.sql`
- `packages/mcp-server/src/minio-evidence-events.ts`
- `packages/mcp-server/src/minio-evidence-run.ts`
- `packages/mcp-server/src/minio-evidence.ts`
- `packages/mcp-server/src/minio-s3.ts`
- `packages/mcp-server/src/mirror.ts`
- `packages/mcp-server/src/node-artifact.ts`
- `packages/mcp-server/src/notion.ts`
- `packages/mcp-server/src/nudges/engine.ts`
- `packages/mcp-server/src/nudges/ledger.ts`
- `packages/mcp-server/src/nudges/types.ts`
