<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/events","sourcesHash":"7326362ef0cf7c1b1094168de056a6f542eeed27476ee5a28f551feb7e938327","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/events/broker.ts","packages/mcp-server/src/dataplane/features/events/causality.ts","packages/mcp-server/src/dataplane/features/events/dead-letter.ts","packages/mcp-server/src/dataplane/features/events/fake-broker.testkit.ts","packages/mcp-server/src/dataplane/features/events/fixtures.testkit.ts","packages/mcp-server/src/dataplane/features/events/gap.ts","packages/mcp-server/src/dataplane/features/events/health.ts","packages/mcp-server/src/dataplane/features/events/index.ts","packages/mcp-server/src/dataplane/features/events/replay.ts","packages/mcp-server/src/dataplane/features/events/schema.ts","packages/mcp-server/src/dataplane/features/events/triggers.ts","packages/mcp-server/src/dataplane/features/events/upcast.ts","packages/mcp-server/src/dataplane/features/events/util.ts","packages/mcp-server/src/dataplane/features/events/views.ts"]} -->
# packages/mcp-server/src/dataplane/features/events

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the Continuum data plane events features CF-EVENTS-01 to CF-EVENTS-10 over a NATS JetStream stream, covering schema, gap repair, replay, dead letters, policy, causality, upcast, lag, views and triggers.

## Interface

`packages/mcp-server/src/dataplane/features/events/index.ts` exports `eventsModules(broker, admission?)`, `EVENTS_ADMISSION` and `EVENTS_MODULES`; the latter is built with `liveBroker()` from `packages/mcp-server/src/dataplane/features/events/broker.ts`. It returns, in order, modules from `schemaModule`, `gapModule`, `replayModule`, `deadLetterModule`, `policyModule`, `causalityModule`, `policyModule`'s sibling `lagModule`, `upcastModule`, `viewModule` and `triggerModule` in their respective files. Most factories take a `BrokerSource`; `causalityModule()` and `triggerModule()` take none, `lagModule` and `viewModule` also take a `LagAdmission`, and `deadLetterModule` optionally takes `FabricLetters`.

`packages/mcp-server/src/dataplane/features/events/broker.ts` exports `EventBroker`, `BrokerSource`, `StreamState`, `ConsumerState`, `StreamMessage`, `MaxDeliveryAdvisory` and `liveBroker()`. `EventBroker` covers `epoch`, `streamState`, `publish`, `message`, `announcedIds`, `consumer(s)`, `copyConsumer`, `deleteConsumer`, `pauseConsumer`, `pull`, `advisories` and `requeue`. Other helpers include `orderChain`, `envelopeOf` and `causalKey` in `packages/mcp-server/src/dataplane/features/events/causality.ts`; `parkDelivery` in `packages/mcp-server/src/dataplane/features/events/dead-letter.ts`; `policyDrift` and `lagAdmission` in `packages/mcp-server/src/dataplane/features/events/health.ts`; `durableOf` in `packages/mcp-server/src/dataplane/features/events/replay.ts`; `schemasOf`, `payloadProblems` and `typeOfValue` in `packages/mcp-server/src/dataplane/features/events/schema.ts`; `convert` in `packages/mcp-server/src/dataplane/features/events/upcast.ts`; `project` and `viewSubject` in `packages/mcp-server/src/dataplane/features/events/views.ts`; and `digest`, `parseObject`, `isObject`, `subjectMatches`, `messageOf`, `NONE` and `consumerName` in `packages/mcp-server/src/dataplane/features/events/util.ts`. `packages/mcp-server/src/dataplane/features/events/fake-broker.testkit.ts` provides `FakeBroker`, and `packages/mcp-server/src/dataplane/features/events/fixtures.testkit.ts` provides `world`, `ledgerEvent`, `record`, `read`, `OPERATOR`, `OMP`, `START`, `SUBJECT` and `config` for tests.

## Contracts

In `packages/mcp-server/src/dataplane/features/events/broker.ts`, `liveBroker()` rejects when NATS is off or has no URL, caches one open promise per server and stream, and drops the cache after a failed connect. `message` returns null for JetStream code 10037, `consumer` returns null for 10014, and other API errors propagate. `announcedIds` throws if a fetch round reads zero while pending messages remain. `copyConsumer` is a no-op when the target exists; `pull` creates a missing durable with explicit ack and new-only delivery.

In `packages/mcp-server/src/dataplane/features/events/schema.ts`, a version already present in draft, checking or active state is rejected, `check` refuses removal or retyping of required fields from the active predecessor, and `retire` refuses while matching consumers remain, including undeclared consumers when the version is latest. In `packages/mcp-server/src/dataplane/features/events/causality.ts`, self-causation is rejected, `resolve` requires the cause in the same correlation, and `orphan` requires the 60 second grace to have elapsed with the cause still absent. `orderChain` puts a cause before its effects and orders siblings by producer-local sequence, then timestamp, then event id.

In `packages/mcp-server/src/dataplane/features/events/gap.ts`, scanning skips events younger than 30 seconds and guest surfaces, requires the outbox to be enabled, and `repair` publishes from the guard so a refused publish leaves the state unmoved; `give_up` needs three consecutive refused passes. In `packages/mcp-server/src/dataplane/features/events/replay.ts`, generations must be sequential with no other open replay, the consumer must declare `replay_safe`, `fromSeq` must not have aged out, handover needs the old durable drained before copying and then deletes it, and completion needs zero pending and ack-pending.

In `packages/mcp-server/src/dataplane/features/events/dead-letter.ts`, creating a stream letter requires the consumer to exist, its delivery limit to be reached, the sequence unacknowledged and the message present; server redrive is limited to transient letters under `POLICY_REDRIVES`, and discard rejects server actors. `parkDelivery` naks for 30 seconds when parking fails, otherwise terms or acks. In `packages/mcp-server/src/dataplane/features/events/health.ts`, essential budgets never shed, shedding needs 120 seconds of lag, and `neverShed` subjects and error paths admit traffic. In `packages/mcp-server/src/dataplane/features/events/upcast.ts`, a missing intermediate version or an underivable or mistyped required field fails conversion, payloads over 16000 bytes are rejected, and stream sources are operator or server only. In `packages/mcp-server/src/dataplane/features/events/views.ts`, approval rejects the subscriber and the server, and publishing filters granted records by expiry, graph and subject before projecting fields. In `packages/mcp-server/src/dataplane/features/events/triggers.ts`, `time_out` refuses until the ledger fold is caught up to the window end.

## Connections

These files depend on `@​nats-io/jetstream` and `@​nats-io/transport-node` in `packages/mcp-server/src/dataplane/features/events/broker.ts`, on `zod` for inputs, and on the feature engine in `packages/mcp-server/src/dataplane/features/events/index.ts`'s imports from `../../engine/types.ts`. They use catalogue types from `../../catalogue/events.ts`, outbox helpers from `../../../event-outbox.ts`, NATS settings from `../../../planes/nats.ts`, and, per file, `../../../fabric-consumer.ts`, `../../../fabric-outbox.ts`, `../../../fabric/subjects.ts`, `../../../redact.ts`, `../../../event.ts` and ledger access through `walkLedger`, `walkRecords` and `context.deps.substrate`.

## Review notes

Check reconnect handling through `epoch()` in `packages/mcp-server/src/dataplane/features/events/broker.ts`, the 1000-entry advisory buffer, and any change to message-id formats in `packages/mcp-server/src/dataplane/features/events/dead-letter.ts` and `packages/mcp-server/src/dataplane/features/events/gap.ts`, since redrive and repark matching parse them. Check that guards still perform broker or ledger reads before state moves in `packages/mcp-server/src/dataplane/features/events/replay.ts`, `packages/mcp-server/src/dataplane/features/events/dead-letter.ts` and `packages/mcp-server/src/dataplane/features/events/health.ts`. Check cursor, checkpoint and scan-cache state kept in module closures in `packages/mcp-server/src/dataplane/features/events/gap.ts`, `packages/mcp-server/src/dataplane/features/events/triggers.ts` and `packages/mcp-server/src/dataplane/features/events/dead-letter.ts`, and verify `packages/mcp-server/src/dataplane/features/events/fake-broker.testkit.ts` still mirrors dedupe, filter matching, pause and ack-floor behaviour when the `EventBroker` surface changes.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/events/broker.ts`
- `packages/mcp-server/src/dataplane/features/events/causality.ts`
- `packages/mcp-server/src/dataplane/features/events/dead-letter.ts`
- `packages/mcp-server/src/dataplane/features/events/fake-broker.testkit.ts`
- `packages/mcp-server/src/dataplane/features/events/fixtures.testkit.ts`
- `packages/mcp-server/src/dataplane/features/events/gap.ts`
- `packages/mcp-server/src/dataplane/features/events/health.ts`
- `packages/mcp-server/src/dataplane/features/events/index.ts`
- `packages/mcp-server/src/dataplane/features/events/replay.ts`
- `packages/mcp-server/src/dataplane/features/events/schema.ts`
- `packages/mcp-server/src/dataplane/features/events/triggers.ts`
- `packages/mcp-server/src/dataplane/features/events/upcast.ts`
- `packages/mcp-server/src/dataplane/features/events/util.ts`
- `packages/mcp-server/src/dataplane/features/events/views.ts`
