# Fabric event backbone (v1.19 phase 129)

Phase 129 hardens the NATS JetStream event plane that v1.17 (MF1, MF2, MF5) shipped behind `SUBSTRATE_NATS` (default `off`). Nothing in this phase turns the plane on: every behaviour below runs only when an operator sets `SUBSTRATE_NATS` to `shadow` or `enforce` and `SUBSTRATE_FABRIC_OUTBOX` to on. With the plane off, no socket opens and the outbox relay does not run.

| Feature | What it does | Where |
| --- | --- | --- |
| XFD-01 | The FABRIC stream is applied from one template on connect: created when absent, mutable limits kept in step, a drifted storage type or retention policy reported rather than recreated. | `planes/nats-stream.ts` |
| XFD-02 | A relay killed mid-drain resumes: every row publishes again under its own dedupe key, and the broker's duplicate window plus the consumer's dedupe apply it once. | `fabric-outbox.recovery.test.ts` |
| XFD-03 | Fabric consumers run with explicit acks, a bounded `max_deliver` and backoff; a poison message lands once on `fabric.dlq.<subject>` with a reason enum and is terminated. | `fabric/dlq.ts` |
| XFD-04 | Every subject is in one registry with its data class; a lint test fails on any unregistered `fabric.` literal in non-test source. | `fabric/subjects.ts` |
| XFD-05 | Per-aggregate sequence gaps are detected without holding events back, and summarised as one counts-only `fabric.alert.sequence.gap`. | `fabric/sequence-gap.ts` |
| XFD-06 | The shadow-to-enforce ladder is judged from the probe-backed status row and a soak count comparison; the flip and the rollback are one env change each. | `fabric/nats-promotion.ts`, [runbook](runbooks/nats-promotion.md) |
| XFD-07 | Past the outbox-depth SLO, or with the breaker not closed, derived subjects are deferred (never dropped) and authoritative ones publish first. | `fabric/outbox-shed.ts`, `FabricRelay` |
| XFD-08 | `substrate events replay --from N --to M` reports what a replay would carry, counts per subject family only, and publishes nothing. | `fabric/replay.ts`, `scripts/fabric-replay.ts` |
| XFD-09 | One publish fans out to NATS and Redpanda with a verdict per plane; shadow planes are compared by counts, never payloads. | `fabric/fanout.ts` |
| XFD-10 | A versioned registry snapshot can be loaded from a remote store; stale or unreachable, the static registry applies and the status reads degraded. | `fabric/subjects.ts` (`SubjectRegistryCache`) |

## FABRIC stream template

| Field | Value | Why |
| --- | --- | --- |
| subjects | `fabric.>` | One stream for every fabric subject. |
| storage | file | A broker restart keeps the backlog. Cannot be changed in place. |
| retention | limits | Consumers do not own deletion. Cannot be changed in place. |
| discard | old | A full stream drops its oldest messages instead of refusing new ones. |
| max_age | 7 days | Bounded history. |
| max_bytes | 1 GiB | An unbounded stream cannot fill the root disk. |
| max_msg_size | 1 MiB | Fabric payloads carry counts and ids, never bodies. |
| duplicate_window | 2 minutes | `Nats-Msg-Id` dedupe across a relay restart (XFD-02). |
| num_replicas | 1 | Single broker. |

When connect reports `drift` for storage or retention, recreate the stream on purpose (it drops its stored messages): stop substrate-mcp, delete the FABRIC stream with the `nats` CLI, start substrate-mcp. The outbox still holds every unpublished row, so nothing that had not reached the broker is lost.

## Subject registry

The registry (`FABRIC_SUBJECTS`) names every subject with its class. New subjects follow `fabric.<domain>.<entity>.<verb>`; subjects that shipped before the taxonomy keep their names and are marked `legacy`, because renaming a subject breaks the durable consumers bound to it.

- `authoritative`: announces a change to state of record (leases, ledger events). Never shed.
- `derived`: rebuildable data (alerts, prefetch hints, feedback, dead letters). Shed first under pressure.

To add a subject, add a row to `FABRIC_SUBJECTS`, bump `FABRIC_SUBJECTS_VERSION`, and publish it. `subjects.test.ts` fails, naming the file and line, if a literal is published without a row.

## Dead letters

`fabricConsumerConfig(name)` gives every durable consumer explicit acks, `max_deliver` 5, a 30-second ack wait and backoff of 1 s, 5 s, 30 s, 120 s. `handleDelivery` acks on success, naks with the backoff on failure, and on the last delivery publishes one dead letter to `fabric.dlq.<rest of subject>` with `{ reason, deliveries, family }` and terminates the original. A payload that is not JSON is dead-lettered on its first delivery, since a retry cannot decode it. When the dead-letter publish fails, the message is nak'd, never terminated.

## Outbox-depth SLO

| Signal | Threshold | Gated | Action |
| --- | ---: | --- | --- |
| Authoritative unpublished outbox rows (`OUTBOX_DEPTH_SLO_ROWS`) | 5,000 [PROPOSED] | relay shedding | Derived subjects deferred until authoritative depth falls to 2,500 (`OUTBOX_DEPTH_RESUME_ROWS`); shed derived rows still pending do not hold the gate shut, so total depth can remain above 2,500. With no per-subject split available (both built-in stores supply one), total depth is the fallback metric and shedding resumes once total falls below 5,000. |
| NATS breaker | not closed | relay shedding | Derived subjects deferred until the breaker closes. |

The relay reads the backlog every tenth drain (about every ten seconds). A backlog read that fails keeps the last decision; it never reads as an empty backlog. The thresholds are proposals, not measured SLOs.

## Replay (dry run)

```sh
substrate events replay --from 1200 --to 1800            # human summary
substrate events replay --from 1200 --to 1800 --json     # { mode, from, to, total, bySubject, missing, published: 0 }
```

Reads `SUBSTRATE_NATS_URL` by name and never prints it. At most 100,000 sequence numbers per run. Exit 0 report, 1 broker unreadable, 2 usage or configuration. A replay that publishes is not part of this phase.

## Tests

Unit tests run on fakes and need no broker. The live twin tests run only when `SUBSTRATE_TEST_NATS_URL` names a JetStream broker, and are reported as skipped otherwise:

```sh
SUBSTRATE_TEST_NATS_URL=nats://127.0.0.1:4222 bun test planes/nats planes/nats-stream
```
