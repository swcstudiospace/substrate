# Phase 112 CONTEXT — v1.17 Dataplane foundations (NATS JetStream, outbox, idempotency, cold archive)

- **Status:** Locked planning (code lanes outstanding; the integration owner verifies once at join)
- **Date:** 2026-12-15
- **Milestone:** v1.17 — Memory fabric intelligence (30 enhancements, MF1–MF30) plus whole-project quality baseline (QR1–QR5). This phase delivers **MF1–MF5** only.
- **Branch:** `gsd/v117-p112-dataplane-foundations` from `origin/main` (`dff4802d`). One PR into `main`.
- **Worktree:** `/root/src/worktrees/as-v117-p112`
- **Linear:** parent issue and MF1–MF5 sub-issues not yet created; the mapping is written to `local://V117-TRACKING.md` once created.
- **Source of truth:** `local://V117-CATALOG.md` §"Phase 112", plus §"Non-negotiable rules" and §"Verification and gates".
- **Plan:** `.planning/phases/112-dataplane-foundations/PLAN.md`

Per-item acceptance is written as Given/When/Then in PLAN.md and is scored at phase close (SUMMARY.md), not in this file. No live-proof claim is made here.

## Goal

Give the memory fabric a durable, deduplicated event path and a verifiable cold archive, with no change to behavior while every new flag is off:

1. A NATS JetStream plane (stream `FABRIC`, subjects `fabric.>`) as the new event and queue plane (MF1).
2. A transactional outbox in TimescaleDB that is the only enqueue path for Timescale-backed writers, drained into the NATS plane (MF2).
3. An idempotent consumer kit with a dead-letter queue, so one event causes one side effect (MF3).
4. A verifiable cold archive for ledger exports, gating the retention TTL on a verified manifest (MF4).
5. Dataplane status rows (`nats`, `outbox`, `archive`) and the contract docs and ADR 0021 (MF5).

## Locked decisions (owner HITL answers)

- **NATS JetStream is the new event/queue plane.** Dragonfly stays a cache only, never a queue (owner decision 2026-09-26).
- **Rollout is code only.** No deploy, no live ingest, no devnet send, no live LLM route, no Railway writes, no VPS changes. Those are operator-gated (ADR 0015 §7). The root disk is 98% full: do not add containers to the host.
- **Merge gate = Muse Review.** Greptile is `SUBSTRATE_INACTIVE` (not usable). A PR merges only when Muse returns a real 5/5 verdict and every CI check is green. If Muse infra-fails, the PR is **held** and the failure is reported. A score is never fabricated.
- **Merge authority = merge to `main` via PR** after that gate. Record the Muse verdict and check URLs in SUMMARY.md.

## Scope

In scope: MF1, MF2, MF3, MF4, MF5 (catalog Phase 112), with their docs (`docs/data-planes.md` section, ADR 0021).

Out of scope for this phase:

- MF6 onward (recall feedback, causality, contradictions, admission, decay, scorecard, anomaly detection, self-learning) and phases 113–118, including QR1–QR5.
- Any enqueue call site other than graph lease changes (see Open items).
- Any deploy, live NATS, live Timescale migration against a real estate, devnet Solana send.

## Non-negotiable rules that apply here

- **Flags default off.** `SUBSTRATE_NATS=off|shadow|enforce`, default `off`. With flags off, default bytes and behavior are unchanged; a parity test is required.
- **Fail-open on read paths, deadline on every network call.** The NATS publish path never blocks the request path. Writers are fail-closed only where the ledger requires it.
- **Append-only ledger.** Never DELETE events; supersede instead. The outbox row is marked `published_at`; it is never deleted by this phase.
- **Dragonfly is cache only. Greptime is the single ledger writer.** The Timescale outbox never dual-writes into Greptime.
- **No secret values** in code, logs, tests or PR text. Reference env var NAMES only (for example `SUBSTRATE_TEST_NATS_URL`).
- **Tests are deterministic, isolated, no network.** Live tests run only when their `SUBSTRATE_TEST_*_URL` env is set and are otherwise skipped with that reason stated. Tests assert consumer-visible behavior, never source text or wiring echoes.
- **New dependencies** (the NATS client) must pass `scripts/audit-gate.ts` and update `bun.lock` through `bun install`.
- **Expand-only migrations** (A07). No destructive schema change.

## Existing modules to extend, not duplicate

- `packages/mcp-server/src/fabric/types.ts` — fabric plane contract (status, breaker, detail).
- `packages/mcp-server/src/fabric/status.ts` and `status.test.ts` — status rows (MF5).
- `packages/mcp-server/src/ledger-archive.ts` and `ledger-archive.test.ts` — the existing export step (MF4).
- `packages/mcp-server/src/greptime.ts`, `packages/ledger/src/heads.ts` — chain-head check (MF4).
- `packages/mcp-server/src/blob-store-s3.ts` — S3-compatible blob store (MF4).
- `packages/mcp-server/src/flag-registry.ts` — env flag rows; `SUBSTRATE_LEDGER_TTL` already has a row (MF4 gates it).
- `packages/mcp-server/src/planes/` — plane clients follow the existing pattern (`anda.ts`, `hindsight.ts`, `tei.ts`), port-injected with in-memory fakes for unit tests.
- `docs/data-planes.md`, `docs/greptime-ledger.md` (§Retention), `docs/adr/` (next free number is **0021**; 0020 is the latest).

## Decisions made in planning

- **Port injection everywhere.** The NATS client, the Timescale connection and the blob store are injected ports. Unit tests use in-memory fakes; no test opens a socket.
- **Migration numbering.** The latest migration on the base is `0042-workbooks.sql`. The new expand-only migration is planned as `0043`; confirm at join against `origin/main`.
- **Exactly-once means effect-once.** Delivery to the broker is at-least-once after a crash; the consumer kit makes the side effect happen once. MF2's acceptance is judged at the consumer, not at the broker.
- **Archive gating is absolute.** `SUBSTRATE_LEDGER_TTL` is applied only after a manifest verifies. A mismatch blocks the TTL step; it never proceeds with a warning.

## Lane ownership

- Lane NATS (MF1): a05-backend — `planes/nats.ts`, `planes/nats.test.ts`, flag row.
- Lane Outbox/Consumer (MF2, MF3): a07-data for the migration and tables, a05-backend for the relay and consumer code.
- Lane Archive (MF4): a05-backend — `ledger-archive.ts`, `ledger-archive.test.ts`.
- Lane ADR/Contract (MF5 docs): a03-architect for ADR 0021; a15-docs for `docs/data-planes.md`. Status rows are a05-backend.

Lanes edit only their own Target files. They run targeted `bun test <own file>` for fast feedback and never the full gate, formatters or lint. The integration owner (a08) runs `bun run verify` once after merging lanes.

## Open items and risks

1. **Flag registry and env example.** `SUBSTRATE_NATS` needs a row in `flag-registry.ts` and a line in `.env.example`, owned by the registry lane. `SUBSTRATE_TEST_NATS_URL` is a test-only env and follows the `SUBSTRATE_TEST_*_URL` pattern; confirm at join whether it needs a registry row.
2. **NATS client dependency.** The client package must pass `scripts/audit-gate.ts`; `bun.lock` is updated by `bun install`. The version is not pinned in this planning phase and is decided by the MF1 lane, subject to the audit gate.
3. **Outbox enqueue call sites.** MF2 lists four Timescale-backed writers: graph lease changes, memory receipts (MF21), recall feedback (MF6), divergence (MF19). This phase wires only **graph lease changes** and defines the enqueue contract. The other three call sites belong to their own phases and are not wired here. This is an explicit deferral against the catalog, to be confirmed by the phase owner before the PR is marked ready.
4. **ADR 0022 is not written here.** The catalog reserves 0022 for fabric intelligence (v1.17 later phases).
5. **Dead-letter retention.** `fabric_dlq` rows are kept indefinitely in this phase; a retention policy is not in the catalog and is not invented here.
6. **Host capacity.** The root disk is 98% full. Local NATS for live tests runs only when an operator provides `SUBSTRATE_TEST_NATS_URL`; no container is started on the host.
7. **Docs verification.** The MF5 docs (ADR 0021, `docs/data-planes.md`) are verified by the a09 review gate, not by a unit test. A test that greps docs text would violate the no-source-text-tests rule.
