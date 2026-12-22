# Phase 129 summary (v1.19 XFD): event backbone, NATS JetStream and outbox

Catalogue: `.planning/issue-programming/cross-resource-fabric-100.md` §5, Phase 129 (XFD-01…XFD-10). Linear: SWC-671 (phase), SWC-681…SWC-690 (features). Tracking from here is local, per the owner (2026-12-21): this file, `STATE.md` and `ROADMAP.md`.

Operator doc: `docs/fabric-event-backbone.md`. Runbook: `docs/runbooks/nats-promotion.md`.

## Standing constraints

- `SUBSTRATE_NATS` stays `off` by default; no new environment variable is added. Production is unchanged until an operator sets shadow (host read-back 2026-12-21: unset).
- No live flip, broker install or unit change in this phase. Live proofs run against a throwaway loopback broker only.

## Features

| ID | Delivered | Proof |
| --- | --- | --- |
| XFD-01 | `planes/nats-stream.ts`: FABRIC template (file storage, limits retention, discard old, 7 d, 1 GiB, 1 MiB message cap, 2 min duplicate window, 1 replica), applied idempotently on connect; immutable drift reported. `connectNatsPort` uses it. | `nats-stream.test.ts` (fake admin) + live twin smoke |
| XFD-02 | Kill-and-resume relay proof over the real outbox and relay. | `fabric-outbox.recovery.test.ts` (broker dedupe on and off; row counts before and after) |
| XFD-03 | `fabric/dlq.ts`: `fabricConsumerConfig` (explicit acks, max_deliver 5, backoff), `handleDelivery` (ack, nak with backoff, one dead letter on `fabric.dlq.>` with a reason enum, term). `NatsDelivery` gains optional `deliveryCount`, `nak`, `term`; the live adapter fills them. | `dlq.test.ts` (failing consumer double; sentinel never leaks) |
| XFD-04 | `fabric/subjects.ts`: registry with class and legacy marks; `scanSubjectLiterals` lint gate over non-test source. | `subjects.test.ts` (whole-repo scan + planted fixture) |
| XFD-05 | `fabric/sequence-gap.ts`: per-aggregate detector, bounded memory, counts-only `fabric.alert.sequence.gap`. | `sequence-gap.test.ts` (gap injection) |
| XFD-06 | `fabric/nats-promotion.ts`: ladder verdicts from the probe-backed row and a soak count comparison; runbook. | `nats-promotion.test.ts`; no live flip in CI |
| XFD-07 | `fabric/outbox-shed.ts`: depth SLO 5,000 (resume 2,500) and breaker-aware shedding of derived subjects; wired into `FabricRelay` (`shed` option) and the service's relay. | `outbox-shed.test.ts` (real outbox drain and relay) + SLO row in the doc |
| XFD-08 | `fabric/replay.ts`, `scripts/fabric-replay.ts`, `substrate events replay` (dry run only, counts per family). | `replay.test.ts`, `cli/src/events.test.ts`; live dry run against the twin |
| XFD-09 | `fabric/fanout.ts`: per-plane verdicts and shadow count comparison for NATS + Redpanda, wired into the service relay's CDC sink (`withCdcSink` builds a `FanOutPublisher` when the CDC relay and Redpanda plane are on). | `fanout.test.ts` (two live-shaped fakes through the outbox) |
| XFD-10 | `SubjectRegistryCache`: versioned snapshot, fail-open to the static registry with status degraded. | `subjects.test.ts` (expiry, unreachable, invalid) |

## Fix found on the way

The live NATS test on main failed on a fresh broker for two reasons: it added a consumer before the stream existed, and a pull returning a partial batch always lost the race against its own deadline (the broker holds the fetch for the full wait). `NatsPlane.pull` now allows `NATS_PULL_GRACE_MS` (500 ms) past the broker's wait, and the test connects first. The live test passes against a fresh broker.

## Not in this phase

- `FanOutPublisher` is wired into the CDC sink (XFD-09 row). `SequenceGapDetector` is fed from the relay publish path when a payload carries an aggregate id plus a sequence number, and its counts-only alert flushes through the same sink. `handleDelivery` remains the consumer-side library: there is no in-process pull consumer in the service yet, so no production loop calls it — each external consumer adopts it when it moves to the plane.
- Remote registry snapshot source (a JetStream KV bucket): the cache takes any loader.
- A replay that publishes.
