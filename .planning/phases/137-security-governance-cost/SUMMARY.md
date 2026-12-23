# Phase 137 — Security, governance and cost (XFD-81…90) — SUMMARY

Unblocked, report-only subset implemented on `gsd/v119-p137-security-gov-cost`
(SW C-679). Parked items are recorded, not built.

## Implemented

| Item | What landed | Proof |
| --- | --- | --- |
| XFD-85 | `ShowbackReading`/`ShowbackRow` in `packages/mcp-server/src/fabric/governance.ts`: per-plane request/byte counts, `priced: false` literal, unmeasured counts are `null`; `showbackRowFromSnapshot` reads the counts a `PlaneSnapshot` already keeps (bytes stay `null` on the wired gather path — snapshots measure none; byte values appear only where a caller supplies a `ShowbackReading`); `FabricStatus.showback` added beside the plane rows | `bun test packages/mcp-server/src/fabric/governance.test.ts` (showback describe) |
| XFD-87 | `scripts/digest-pin.test.ts`: static scan of every image reference under `infra/` plus `scripts/substrate-install.sh` (the unit parity source). Databend is digest-pinned (the precedent); eight further references are dated 2026-12-22 exceptions — no digest for them is recorded anywhere in the repo, so none was invented | `bun test scripts/digest-pin.test.ts` |
| XFD-88 | `AUDIT_OUTCOMES` closed vocabulary + `auditRecordForResult`: a record is `{plane, outcome}` only, so no URL, key, payload or error text can reach it. Conformance over the real fakes (Qdrant, Redpanda, ClickHouse, NATS): succeeded / failed-error / failed-timeout / probed-ok / skipped-off each leave a record; the off plane's port is called zero times. CI secret scan: **searched, not present** — `scripts/verify.ts` GATE_STEPS and `.github/workflows/ci.yml` run install/tsc/biome/tests/python/locks/audit (dependency audit), with no secret-scan step; recorded as evidence, none added | `bun test packages/mcp-server/src/fabric/governance.test.ts` (audit describe) |
| XFD-89 | `RETENTION_TABLE` per plane that exists (ledger `180d` behind `ledger-archive`, index behind `per-plane-flag`, others `null`/`none`) + `dryRunExpiry(candidates, plan)`: ledger candidates are `blocked-archive-gate` unless the reused `planRetention` (`loop-retention.ts`) proposes the TTL; every row carries `deletes: false`; no delete path exists | `bun test packages/mcp-server/src/fabric/governance.test.ts` (retention describe, incl. archive-gate refusal) |
| XFD-90 | `docs/runbooks/fabric-plane-outages.md` for the planes that exist on main (Qdrant, Redpanda, ClickHouse, NATS, Databend, Hindsight, LightRAG, TEI, Dragonfly, ledger, index): exact fabric status rows to read (`planes[]`, `nats`, `resources[]`, `archive`), flag-off rollback per plane (`SUBSTRATE_QDRANT=off` etc.; URL unset for Databend/Hindsight/LightRAG); linked from `docs/runbooks/substrate-red.md`; coverage asserted in `scripts/docs-lint.test.ts` | `bun test scripts/docs-lint.test.ts` |
| XFD-86 (minimal) | `STORE_CLASSIFICATION` over the existing `FABRIC_RESOURCES` registry (greptime + timescaledb-index authoritative; all else derived) + `residencyInventory(facts)`: egress per class from the endpoint classes boot already gathers (`none-loopback`/`tailscale`/`direct-internet`/`unconfigured`). Router-matrix leg parked (below) | `bun test packages/mcp-server/src/fabric/governance.test.ts` (residency describe) |

## Parked (HITL / dependencies — do not build here)

| Item | Why parked |
| --- | --- |
| XFD-81 cloud egress allowlist + placement boot warnings | Needs the XFD-22 placement policy and Q2 cloud accounts |
| XFD-82 cloud credential rotation rehearsal in twin | Operator-run, Q2/Q3 |
| XFD-83 per-plane R2 keys as code | Q3; no R2 plane exists on main |
| XFD-84 Superset/Spacetime auth = substrate identity | Q4; neither service exists on main |
| XFD-86 router-matrix leg | XFD-22 (phase 131) parked; inventory reads existing endpoint classes instead |

## Proof commands (this branch)

- `bun test packages/mcp-server/src/fabric/governance.test.ts packages/mcp-server/src/fabric/status.test.ts scripts/digest-pin.test.ts scripts/code-ratchet.test.ts` — results in the PR body.
- `bun test scripts/docs-lint.test.ts`
- `bunx tsc --noEmit`
- `bunx biome lint` on touched files
- `bun run check:phase-close`

## Principles applied

Smallest change meeting acceptance; name the data shape first (`ShowbackRow`,
`PlaneAuditRecord`, `ExpiryRow` are the shapes, the builders are trivial);
deletion before addition (no new surface in `buildFabricStatus` output —
`showback` is absent unless gathered); never invent a digest, a price or a
classification the registry does not support; prove against the real fakes
and the real units.
