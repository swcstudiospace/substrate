---
phase: 129-xfd-event-backbone
verified: 2026-12-24T00:00:00Z
status: gaps_found
score: 8/10 must-haves verified
gaps:
  - truth: "XFD-03: a poison message lands on fabric.dlq.> once max deliveries are exhausted"
    status: partial
    reason: "handleDelivery (fabric/dlq.ts:144) and fabricConsumerConfig (:78) are tested library code with no production caller: the service runs no pull consumer (SUMMARY.md:33, service.ts:8697). Closing it needs a consumer, or an owner override accepting library-only delivery."
  - truth: "XFD-10: a publish consults the registry snapshot and reports degraded when it is stale or unreachable"
    status: failed
    reason: "SubjectRegistryCache (fabric/subjects.ts:196) has no production user; no publish path or status row consults it."
---

# Phase 129: NATS JetStream and outbox (XFD-01..10) Verification Report

Static reading; nothing run. The verifier's source reads were refused by host policy part-way through, so the
orchestrator completed XFD-02 and XFD-04..09 from test names and call sites. Paths are under
packages/mcp-server/src/.

| Feature | Verdict | Evidence |
|---|---|---|
| XFD-01 | satisfied | index.ts:162, service.ts:8489-8492, planes/nats.ts:561; planes/nats-stream.test.ts:61-117 |
| XFD-02 | satisfied | relay wired service.ts:8509; fabric-outbox.recovery.test.ts:59-91 (every row republishes once under its key; marked rows never republish) |
| XFD-03 | gap (major) | library only, see above |
| XFD-04 | satisfied | scripts/fabric-subject-scan.ts run by fabric/subjects.test.ts:18 (in verify) |
| XFD-05 | satisfied | fabric.alert.sequence.gap registered (subjects.ts:62); fed from relay publish and flushed (service.ts:8692-8735); fabric/sequence-gap.test.ts |
| XFD-06 | satisfied | nats row probe-backed (fabric/status.test.ts:70-74); runbook docs/runbooks/nats-promotion.md; fabric/nats-promotion.test.ts |
| XFD-07 | satisfied | outboxShedGate service.ts:2284; depth gauge (observability plane-telemetry.ts:48,73); SLO row docs/fabric-event-backbone.md:47-51; fabric/outbox-shed.test.ts |
| XFD-08 | satisfied | scripts/fabric-replay.ts via cli events replay; fabric/replay.test.ts (counts only, no payload, nothing published) |
| XFD-09 | satisfied | FanOutPublisher wired service.ts:8681; fabric/fanout.test.ts:49 (per-plane verdict, count-only shadow compare) |
| XFD-10 | gap (major) | SubjectRegistryCache unused |

Note: natsPromotion (the runbook's verdict function) has no command an operator can run.
