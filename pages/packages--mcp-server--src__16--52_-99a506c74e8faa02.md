<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/52)","sourcesHash":"6d693a099e02b4267cc9d6d3ac5e5a5b97e5a737b04824540dc7fc8acf3f6894","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/events-stream.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (16/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` normalises and hash-chains events, streams them to clients, anchors and verifies hourly roots on an EVM chain, controls optional data planes and analytics, verifies fabric credentials, and provides idempotent message consumption.

## Interface

- `packages/mcp-server/src/event.ts` exports `normalizeEvent`, `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `deriveEventId`, `deriveBatchEventId`, `StoredEvent`, `parseStoredLine`, `normalizeIdentifier`, `stampCorrelation`, `checkIdempotencyKey`, `checkReplayTs`, `validateLoopTransition`, `loopTransitionOrdering`, `inChainOrder`, `verifyChain`, `orderedLeaves`, `headRecordsFromLeaves`, `compareToAnchoredHead`, `isUnchainedHtilEmission`, steering-session helpers, and planning-ingest helpers. `normalizeEvent` is the shown entry point that validates, cleans, optionally promotes typed fields, assigns an id, and computes `hash`.
- `packages/mcp-server/src/events-stream.ts` exports `streamRefusal`, `StreamSlots`, `openEventStream`, and stream bound constants. `openEventStream` receives a response, ledger client, cursor id, bounds, optional event bus, and shutdown signal.
- `packages/mcp-server/src/evm-anchor.ts` exports `guardChain`, `evmToggleWarning`, `preflightAutoEvm`, `runEvmAnchorJob`, and `verifyEvmAnchor`, plus their config, dependency, result, and evidence types.
- `packages/mcp-server/src/extra-planes.ts` exports `composePublish` and `ExtraPlanes`; `packages/mcp-server/src/extra-planes-analytics.ts` exports `Analytics`. `ExtraPlanes.start` constructs planes and an `Analytics` instance, and `Analytics.record`/`recordTool` are called with telemetry events.
- `packages/mcp-server/src/fabric-auth.ts` exports `buildFabricView`, `verifyCertification`, `verifyFabricCredential`, `FabricViewCache`, `loadBiscuitModule`, `resolveFabricAuth`, and mode/config/result types. `resolveFabricAuth` calls `verifyFabricCredential` when a view and bearer token are present.
- `packages/mcp-server/src/fabric-consumer.ts` exports `FabricConsumer`, `originalMessageId`, retry defaults, and `REDRIVE_ID`. `FabricConsumer.consume` invokes a caller handler inside a store transaction.

## Contracts

`canonicalJson` sorts object keys recursively, drops `undefined` object values, and preserves array order. `eventHash` hashes every field except `hash`, including `prev`. `normalizeEvent` rejects non-object input, unknown surface or kind, empty summary, and unparseable `ts`; it truncates `step` to an integer or stores `null`, coerces `actor` to `human` only for exact `"human"`, redacts and caps text, redacts and caps payload strings, and replaces payloads over `MAX_PAYLOAD_BYTES` with a `_dropped` marker. Reserved `_ik` input is stripped before a validated idempotency key is appended as the last payload key. Without `typedFields`, a caller-supplied `_typed_v2` key is removed; with it, the marker and typed fields are added after deterministic-id derivation from explicit fields.

`checkIdempotencyKey` accepts only 8–128 characters matching `IDEMPOTENCY_KEY_PATTERN`; `checkReplayTs` refuses missing `ts` for keyed replays and timestamps more than `REPLAY_MAX_FUTURE_MS` ahead. Loop transitions must name required string fields, a known phase, non-negative integer `seq`, parseable `wall_ts`, and schema version `1`, otherwise `LoopTransitionRefusal` is thrown. `verifyChain` recomputes each hash and compares each `prev` with the preceding hash; `inChainOrder` follows `prev` links and appends unlinked events. `orderedLeaves` returns `null` for empty event ids, non-64-hex hashes, conflicting duplicates, or sequences other than `0…n-1`.

`streamRefusal` returns 401 without a surface, then 403 for non-loopback or proxied callers. `StreamSlots` caps streams at 8 per surface and 64 total. `openEventStream` throws before headers if cursor resolution fails, skips failed ticks after headers, ends after the idle bound, and destroys connections exceeding the backlog bound. EVM anchoring writes an intent row before sending, reuses a nonce only in the shown unused case, adopts only transactions matching sender, nonce, self-recipient, zero value, and memo calldata, and counts reverted or pending outcomes separately. `verifyEvmAnchor` returns status objects instead of throwing for the shown configuration, ledger, and chain-read failures.

Fabric view building rejects root-pin, certification, signature, window, metadata, registry, and duplicate-principal failures with `FabricViewError`. Credential verification checks snapshot age before parsing, then revocation id presence, facts, expiry, authorizer success, principal status, revocation, surface, operation, and scope ceiling, in that order. `resolveFabricAuth` leaves legacy results unchanged when fabric is off, audits in shadow mode, prefers fabric attribution in dual mode on acceptance, and refuses in enforce mode for missing credentials, unavailable views, verifier errors, and fabric-class refusals. `FabricConsumer.consume` claims and runs the handler in one transaction, retries with capped exponential backoff, and after the final failure writes one dead-letter record and returns `dead-lettered`.

## Connections

`packages/mcp-server/src/event.ts` depends on `@​substrate/ledger`, `zod`, `node:crypto`, `./env-flag.ts`, `./redact.ts`, `./event-seq.ts`, and `./types.ts`. `packages/mcp-server/src/events-stream.ts` depends on ledger access through `./greptime.ts`, admission slots, an event bus, and HTTP helpers. `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger` EVM helpers, the Greptime client interface, a plane breaker, and a command runner. The plane files depend on Qdrant, Redpanda, ClickHouse, embedding sync/drift, telemetry, and fabric outbox types. `packages/mcp-server/src/fabric-auth.ts` uses Node crypto/filesystem/module APIs and the Biscuit WASM package. `packages/mcp-server/src/fabric-consumer.ts` depends only on the fabric store types and `./redact.ts` in the shown source.

## Review notes

Check hash and id stability when changing canonicalisation, field order, typed-field promotion, reserved payload keys, or `prev` handling. Check that identifier cleaning stays identical on write and lookup paths, and that payload replacement still preserves an idempotency key. Review stream changes for listener, timer, subscription, cursor, idle, and backlog cleanup on every exit path. Review EVM changes around adopt-before-send ordering, nonce reuse, receipt polling, genesis checks, and witness agreement. Review fabric changes for verification order, reason codes, registry binding, snapshot-version monotonicity, and mode-specific refusal behaviour. Review consumer changes for transaction atomicity, redrive-id parsing, retry counts, and dead-letter updates.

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

- `packages/mcp-server/src/event.ts`
- `packages/mcp-server/src/events-stream.ts`
- `packages/mcp-server/src/evm-anchor.ts`
- `packages/mcp-server/src/extra-planes-analytics.ts`
- `packages/mcp-server/src/extra-planes.ts`
- `packages/mcp-server/src/fabric-auth.ts`
- `packages/mcp-server/src/fabric-consumer.ts`
