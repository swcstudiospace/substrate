# Phase 112 PLAN — v1.17 Dataplane foundations

- **Contract:** `.planning/phases/112-dataplane-foundations/CONTEXT.md` (MF1–MF5, locked HITL decisions: NATS JetStream plane, code-only rollout, Muse 5/5 gate with hold on infra failure)
- **Source:** `local://V117-CATALOG.md` §"Phase 112", §"Non-negotiable rules", §"Verification and gates"
- **Branch / PR:** `gsd/v117-p112-dataplane-foundations` into `main`, one PR
- **Linear / Notion:** not yet created; mapping recorded in `local://V117-TRACKING.md` when created
- **Predecessors:** none in v1.17. The base is `origin/main` `dff4802d`.

Shared file targets across lanes (confirm-at-join where noted): `packages/mcp-server/src/fabric/types.ts` (plane contract types), `packages/mcp-server/src/flag-registry.ts` and `.env.example` (one `SUBSTRATE_NATS` row, from the registry lane only), `packages/mcp-server/src/migrations/0043-fabric-dataplane.sql` (single expand-only file for MF2 and MF3, confirm-at-join that 0043 is still free). Lanes edit only their own Target files and never the full gate, formatters or lint.

## Test map

Every item names the test file that verifies it. Tests are co-located with their source, as in the rest of `packages/mcp-server/src`.

| Item | Source (new or extended) | Verifying test file |
|---|---|---|
| MF1 NATS plane | `planes/nats.ts` (new) | `planes/nats.test.ts` (new) |
| MF2 Outbox | `fabric/outbox.ts` (new), graph lease writer enqueue (confirm-at-join) | `fabric/outbox.test.ts` (new) |
| MF3 Consumer kit | `fabric/consumer.ts` (new) | `fabric/consumer.test.ts` (new) |
| MF4 Cold archive | `ledger-archive.ts` (extend) | `ledger-archive.test.ts` (extend) |
| MF5 Status rows | `fabric/status.ts` (extend) | `fabric/status.test.ts` (extend) |
| MF5 Docs and ADR | `docs/data-planes.md` section, `docs/adr/0021-nats-jetstream-plane.md` (new) | none; verified by the a09 review gate (a unit test that greps docs is a source-text test and is not allowed) |

## Decisions fixed in planning

- **Flag-gated enqueue.** The outbox enqueue runs only when `SUBSTRATE_NATS` is `shadow` or `enforce`. With `off`, the lease writer's SQL and bytes are unchanged.
- **Port injection.** The NATS client, the Timescale connection and the blob store are injected ports. Unit tests use in-memory fakes and open no socket. Live tests are gated on `SUBSTRATE_TEST_NATS_URL` and `SUBSTRATE_TEST_PG_URL` and are otherwise skipped with the reason stated.
- **Effect-once at the consumer.** Broker delivery is at-least-once after a crash. MF2 and MF3 together guarantee one side effect per dedupe key.
- **Retry bound.** The consumer kit's attempt count N is a code constant with a default of 5. It is not an env flag in this phase.
- **Idempotent DLQ.** `fabric_dlq` is unique on `(consumer, dedupe_key)`. A key that fails again does not add a second DLQ row.
- **Archive gate.** `SUBSTRATE_LEDGER_TTL` is applied only when every period in the window has a verified manifest. A mismatch refuses the TTL step and names the period.

---

## MF1 (lane NATS) — NATS JetStream plane

Files: `packages/mcp-server/src/planes/nats.ts` (new), `packages/mcp-server/src/planes/nats.test.ts` (new), `flag-registry.ts` row and `.env.example` line for `SUBSTRATE_NATS` (registry lane), `package.json` and `bun.lock` if a client package is added.

Tasks:

1. Implement the fabric plane contract (status, breaker, detail) in `planes/nats.ts` over an injected port. Stream `FABRIC`, subjects `fabric.>`.
2. Publish with the `Nats-Msg-Id` header set from the dedupe key.
3. Enforce a deadline on every call to the port.
4. Parse `SUBSTRATE_NATS` as `off|shadow|enforce`, default `off`. An invalid value follows the enum-flag rule in `flag-registry.ts` (confirm-at-join).
5. Add the `SUBSTRATE_NATS` row to the flag registry and the `.env.example` line.
6. Pass the dependency audit (`scripts/audit-gate.ts`) if a client package is added, and update `bun.lock` with `bun install`.

Acceptance:

- **AC-MF1-1 (off, zero effect).** Given `SUBSTRATE_NATS` is unset or `off`, When any fabric publish is requested, Then no connection is opened and the injected port records zero calls. (`planes/nats.test.ts`)
- **AC-MF1-2 (shadow records).** Given `SUBSTRATE_NATS=shadow` and an in-memory port, When a `fabric.*` event is published, Then the port receives one publish to stream `FABRIC` with a subject under `fabric.`, `Nats-Msg-Id` equal to the dedupe key, the attempt is recorded, and the caller's result is unchanged. (`planes/nats.test.ts`)
- **AC-MF1-3 (enforce never blocks).** Given `SUBSTRATE_NATS=enforce` and a port whose publish fails or exceeds its deadline, When the publish is requested, Then the call returns within its deadline with a fallback outcome and does not throw into the request path. (`planes/nats.test.ts`)
- **AC-MF1-4 (live, gated).** Given `SUBSTRATE_TEST_NATS_URL` is set, When the same dedupe key is published twice, Then JetStream stores one message. Given the variable is unset, Then the live case is skipped with that reason stated. (`planes/nats.test.ts`, live block)

Tests to run (lane, fast feedback only): `bun test packages/mcp-server/src/planes/nats.test.ts`.

---

## MF2 (lane Outbox/Consumer) — Transactional outbox in TimescaleDB

Files: `packages/mcp-server/src/migrations/0043-fabric-dataplane.sql` (new; `fabric_outbox` section, shared with MF3), `packages/mcp-server/src/fabric/outbox.ts` (new), `packages/mcp-server/src/fabric/outbox.test.ts` (new), graph lease writer enqueue call (existing module, confirm-at-join), relay wiring at boot behind `SUBSTRATE_NATS`.

Tasks:

1. Expand-only migration for `fabric_outbox(id, dedupe_key UNIQUE, subject, payload jsonb, created_at, published_at, attempts, last_error)`. Owned by a07.
2. `enqueue(tx, {dedupe_key, subject, payload})` runs inside the caller's Timescale transaction and is idempotent on `dedupe_key`.
3. The relay drains unpublished rows with `FOR UPDATE SKIP LOCKED`, publishes through the MF1 port, and sets `published_at`. On failure it increments `attempts` and records `last_error`.
4. Wire the enqueue into the graph lease writer only. Enqueue runs only when `SUBSTRATE_NATS` is `shadow` or `enforce`.

Deferred by catalog, not wired here: enqueue from memory receipts (MF21), recall feedback (MF6) and divergence (MF19). Each belongs to its owning phase. See CONTEXT.md open item 3.

Acceptance:

- **AC-MF2-1 (crash re-delivers once to consumers).** Given a graph lease change is committed to `fabric_outbox` with `published_at` NULL and the process crashes before publish, When the relay drains after restart, Then the event is published and marked published, and a consumer using the MF3 kit runs its side effect exactly once even when the event is delivered twice. (`fabric/outbox.test.ts`, with the consumer from `fabric/consumer.ts`)
- **AC-MF2-2 (no double publish across relays, live).** Given two relay workers and `SUBSTRATE_TEST_PG_URL` set, When both drain concurrently, Then each row is published by at most one worker. Given the variable is unset, Then the live case is skipped with that reason stated. (`fabric/outbox.test.ts`, live block)
- **AC-MF2-3 (flag off, parity).** Given `SUBSTRATE_NATS=off`, When a graph lease change commits, Then no `fabric_outbox` row is written and the lease write is unchanged. (`fabric/outbox.test.ts`)

Tests to run (lane): `bun test packages/mcp-server/src/fabric/outbox.test.ts`.

---

## MF3 (lane Outbox/Consumer) — Idempotent consumer kit

Files: `packages/mcp-server/src/migrations/0043-fabric-dataplane.sql` (`fabric_consumed` and `fabric_dlq` sections, shared with MF2), `packages/mcp-server/src/fabric/consumer.ts` (new), `packages/mcp-server/src/fabric/consumer.test.ts` (new).

Tasks:

1. `fabric_consumed(consumer, dedupe_key, consumed_at, PRIMARY KEY(consumer, dedupe_key))` and `fabric_dlq` with a unique key on `(consumer, dedupe_key)` and an error payload column.
2. `consume(consumer, key, handler)` checks `fabric_consumed` first. If the key is present it returns without calling the handler.
3. On a handler failure, retry with bounded exponential backoff, up to N attempts (default 5). The clock and sleep are injected so tests are deterministic.
4. After N failed attempts, insert one `fabric_dlq` row with the last error payload.

Acceptance:

- **AC-MF3-1 (duplicate delivery, one side effect).** Given key K is already recorded in `fabric_consumed` for consumer C, When `consume(C, K, handler)` is called again, Then the handler is invoked zero times and the side effect has occurred exactly once across both deliveries. (`fabric/consumer.test.ts`)
- **AC-MF3-2 (N+1 failure, one DLQ row).** Given a handler that throws on every attempt, When it has failed N attempts, Then exactly one `fabric_dlq` row exists for `(consumer, key)` carrying the last error payload, and a second delivery of the same key adds no second row. (`fabric/consumer.test.ts`)

Tests to run (lane): `bun test packages/mcp-server/src/fabric/consumer.test.ts`.

---

## MF4 (lane Archive) — Verifiable cold archive for ledger exports

Files: `packages/mcp-server/src/ledger-archive.ts` (extend), `packages/mcp-server/src/ledger-archive.test.ts` (extend). Uses existing `packages/mcp-server/src/blob-store-s3.ts` and `packages/ledger/src/heads.ts` without changing them. `docs/greptime-ledger.md` §Retention is updated to describe the verified-manifest gate.

Tasks:

1. The existing export step writes each period's NDJSON to the S3-compatible blob store under a period key, with a SHA-256 manifest recording the period, the line count, the file SHA-256, and the first and last chain heads from `heads.ts`.
2. A verify step re-reads the blob and compares its SHA-256 and chain head with the manifest, and marks the period verified only when both match.
3. The TTL step for `SUBSTRATE_LEDGER_TTL` runs only when every period in the window is verified. Otherwise it is refused and names the period.
4. Restore re-reads the NDJSON, recomputes the hash chain, and rejects any period whose chain does not verify.

Acceptance:

- **AC-MF4-1 (verify passes on clean export).** Given a period's NDJSON and manifest were written, When the verify step re-reads the blob, Then the SHA-256 and chain-head checks pass and the period is marked verified. (`ledger-archive.test.ts`)
- **AC-MF4-2 (mismatch blocks TTL).** Given a manifest whose SHA-256 does not match the stored NDJSON, When the TTL step runs for `SUBSTRATE_LEDGER_TTL=180d`, Then the TTL is not applied and the refusal names the mismatched period. (`ledger-archive.test.ts`)
- **AC-MF4-3 (restore re-verifies chain).** Given a verified period with one line altered after export, When restore runs, Then the chain re-verification fails and the period is not restored as valid. (`ledger-archive.test.ts`)

Tests to run (lane): `bun test packages/mcp-server/src/ledger-archive.test.ts`.

---

## MF5 (lanes Status and ADR) — Dataplane contract and status rows

Files: `packages/mcp-server/src/fabric/status.ts` (extend), `packages/mcp-server/src/fabric/status.test.ts` (extend), `packages/mcp-server/src/fabric/types.ts` (row types, if needed), `docs/data-planes.md` (new section), `docs/adr/0021-nats-jetstream-plane.md` (new). ADR 0021 is owned by a03; `docs/data-planes.md` by a15; status rows by a05.

Tasks:

1. Add status rows: `nats` (status, breaker, detail from the MF1 port), `outbox` (lag as unpublished row count, oldest unpublished age), and `archive` (last verified period and its age).
2. Each row reports `unknown` when its plane is off or has not been probed, and never `healthy`.
3. ADR 0021 records the NATS plane decision, the rollback (`SUBSTRATE_NATS=off`, zero truth loss) and its consequences.
4. `docs/data-planes.md` gets a section covering the three rows and the flags.

Acceptance:

- **AC-MF5-1 (off reports unknown).** Given `SUBSTRATE_NATS=off`, When fabric status is read, Then the `nats` row reports `unknown` and not `healthy`. (`fabric/status.test.ts`)
- **AC-MF5-2 (unprobed reports unknown).** Given `SUBSTRATE_NATS=shadow` and no probe has run, When fabric status is read, Then the `nats` row reports `unknown` and not `healthy`. (`fabric/status.test.ts`)
- **AC-MF5-3 (outbox lag).** Given `fabric_outbox` has 3 unpublished rows with the oldest created 90 s before the read, When the `outbox` row is read, Then it reports lag 3 and oldest unpublished age of about 90 s. Given the relay has not yet reported a drain, Then the `outbox` row reports `unknown`. (`fabric/status.test.ts`)
- **AC-MF5-4 (archive last verified).** Given a verified period exists, When the `archive` row is read, Then it reports that period and its age. Given no period is verified, Then it reports `unknown`. (`fabric/status.test.ts`)
- **AC-MF5-5 (docs and ADR, reviewed).** Given ADR 0021 and the `docs/data-planes.md` section exist, Then they state the decision, the rollback, and the flags. Verified by the a09 review gate; no unit test covers docs text.

Tests to run (lane): `bun test packages/mcp-server/src/fabric/status.test.ts`.

---

## Cross-cutting

- **Parity.** With every new flag off, default bytes and behavior are unchanged. The parity cases are AC-MF1-1 and AC-MF2-3. The integration owner confirms no other default changes.
- **Dependency audit.** Any new NATS client passes `scripts/audit-gate.ts`, and `bun.lock` is updated with `bun install`. This runs once at join, not per lane.
- **Store-lock and secrets.** No secret value appears in code, logs or tests. Only env var names are referenced. No live URL is committed.

## Ship gate (in order)

1. Lanes finish their targeted `bun test` runs on their own files. Lanes do not run the full gate.
2. The integration owner (a08) merges the lanes and runs `bun run verify` once: `install --frozen-lockfile`, `tsc`, `biome lint`, `bun test`, python suites, `check:phase-close`. Any failure goes to a fix-up lane and the run repeats.
3. a09 reviews the diff. a10 checks NATS credential handling, blob archive access, SQL injection in the outbox and consumer, and the status rows. The Solana cluster guard is untouched by this phase.
4. Draft PR → ready after the gate → Muse Review (Code Action) → 5/5 verdict → all checks green → merge.
5. If Muse infra-fails, the PR is held and the failure is reported. No score is fabricated and no merge happens.
6. Record the Muse verdict and check URLs in SUMMARY.md.

## Rollback

- Set `SUBSTRATE_NATS=off` (the default). With it off: no outbox enqueue, no relay, no NATS connection, and the `nats` status row reads `unknown`.
- Leave `SUBSTRATE_LEDGER_TTL` unset (the default). Nothing is altered at boot.
- The migration is expand-only. Its tables may remain in place with no rows written; removal is not required for rollback.
- No deploy happens in this phase, so there is no deploy rollback to perform.

## Close-out

- SUMMARY.md scores MF1–MF5 against their Given/When/Then acceptance, with the test file and result for each.
- SUMMARY.md records the Muse verdict, check URLs, and the open items: the three deferred enqueue call sites (MF6, MF19, MF21), and QR items untouched in this phase.
- `.planning/ROADMAP.md` carries the v1.17 Phase 112 entry as 🚧 until merged, then ✅ with the PR link.
- Sub-issues are marked Done only after the phase PR merges with a green gate and a 5/5 Muse verdict.
