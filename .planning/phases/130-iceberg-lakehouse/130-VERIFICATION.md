---
phase: 130-iceberg-lakehouse
verified: 2026-12-24T00:00:00Z
status: human_needed
score: 9/10 must-haves verified
behavior_unverified: 1
behavior_unverified_items:
  - truth: "XFD-16: Databend read over Iceberg matches the local warehouse view (row counts and hashes)"
    test: "Start infra/iceberg-twin with the engines profile, set SUBSTRATE_TEST_DATABEND_URL, run packages/mcp-server/src/iceberg-lakehouse.twin.test.ts"
    expected: "Databend chain-parity cases pass, none skipped"
    why_human: "The twin cases skip when the variables are unset; this verification read them but did not execute them. XFD-16 has no other behavioural proof."
overrides_applied: 0
human_verification:
  - test: "Start infra/iceberg-twin with the engines profile, set SUBSTRATE_TEST_ICEBERG_CATALOG_URL, SUBSTRATE_TEST_ICEBERG_S3_URL and SUBSTRATE_TEST_DATABEND_URL, run packages/mcp-server/src/iceberg-lakehouse.twin.test.ts"
    expected: "All cases pass, none skipped (health, snapshot hashes, drill, Databend chain parity, ClickHouse aggregates, maintenance)"
    why_human: "The cases skip when the variables are unset; this verification read them but did not execute them. XFD-16 has no other behavioural proof."
  - test: "With the owner's Cloudflare account, bucket and tokens, follow docs/runbooks/iceberg-lakehouse.md against real R2, R2 Data Catalog and the bucket lock API (XFD-11, XFD-12, XFD-18)"
    expected: "Archive reads and writes succeed, health answers, TTL is refused without a lock and proceeds with one"
    why_human: "Parked: needs the owner's account and tokens (milestone audit, line 211)"
---

# Phase 130: Iceberg lakehouse over R2 - Verification Report

**Goal:** features XFD-11..20, default off.
**Status:** human_needed. No gaps.
**Re-verification:** No.

## Method and limits

- Static verification only. No test, script or twin was run.
- The policy gate refused one shell command, then `_read` (two source files, then an unrelated fixture), `status`, `write` and a bash heredoc. Evidence after the read refusals comes from targeted `_grep` searches, including in the two files first refused (`scripts/iceberg-lakehouse.ts`, the catalogue, via its CSV copy). Assertions and wiring were read as matching lines, not as whole files.
- `covered_files` / `covered_digest` are omitted: `gsd-tools` is off limits.

Paths below are relative to `packages/mcp-server/src/` unless they start with `scripts/`, `infra/`, `fixtures/` or `docs/`.

## Features

| Feature | Verdict | Code and wiring | Behaviour test |
| --- | --- | --- | --- |
| XFD-11 R2 wiring | satisfied (real R2 parked) | config.ts:2635; ledger-period-archive-s3.ts:101; service.ts:2642; flag-registry.ts:577-579 (unset) | r2.test.ts:29-40 (refusal by name), 72-81 (write, verify, secret not in auth), 90-95 |
| XFD-12 catalog ADR and twin | satisfied (real catalog parked) | docs/adr/0026-iceberg-catalog-and-writer.md; infra/iceberg-twin/compose.yml; planes/iceberg.ts:349 `health`; scripts/iceberg-lakehouse.ts:127-128; flag off at flag-registry.ts:516 | planes/iceberg.test.ts:37-44; iceberg-lakehouse.twin.test.ts:57 (skips when unset) |
| XFD-13 ledger_periods | satisfied | iceberg-lakehouse.ts:42 `writePeriod`; scripts/iceberg-lakehouse.ts:130-131 | iceberg-lakehouse.test.ts:37-48 (rows, hashes, one snapshot, repeat is a no-op), 62-64; twin:61-67 |
| XFD-14 additive schema gate | satisfied | planes/iceberg.ts:384 applies `schemaDiffProblem` to the live table; baseline fixtures/iceberg-schemas.json | planes/iceberg-schema.test.ts:17-20, 22-26 (additive passes), 28-36 (drop, retype and others fail) |
| XFD-15 maintenance, dry run first | satisfied | planes/iceberg.ts:538-539, 575-594; scripts/iceberg-lakehouse.ts:66, 149; infra/vps/substrate-iceberg-maintain.service:15 (`--dry-run`), .timer:6-7 (staged) | planes/iceberg.test.ts:126-171; iceberg-lakehouse.test.ts:190, 195-196; scripts/doctor-units.test.ts:466-472 |
| XFD-16 Databend read | present, behavior unverified (see human item 1) | iceberg-lakehouse.ts:108-118 (`ledgerChainSql` over both sources); scripts/iceberg-lakehouse.ts:143-146; external catalog DDL at docs/runbooks/iceberg-lakehouse.md:50 (operator step) | twin:91-95 (match, and an edited hash is found); skips without SUBSTRATE_TEST_DATABEND_URL |
| XFD-17 ClickHouse read | satisfied | iceberg-lakehouse.ts:70 `exportRecallDay`; scripts/iceberg-lakehouse.ts:118-120, 135-137; recall-telemetry.ts:18; table DDL at runbook:59 | iceberg-lakehouse.test.ts:150-165 (aggregates; DDL/DML refused unsent); twin:114-125 |
| XFD-18 retention lock gate | satisfied (real lock API parked) | ledger-period-archive-live.ts:185; ledger-period-archive.ts:458-462; no token refuses (flag-registry.ts:580) | r2.test.ts:128-153 (locked, unlocked, unreadable, non-R2 unchanged), 158-168 |
| XFD-19 counters and alert | satisfied | config.ts:2636; service.ts:2279, 2644, 17275; fabric/status.ts:25, 336; flag-registry.ts:581 (off) | r2.test.ts:173-209 (counts, flag off and on, 80 percent threshold, no bucket or key) |
| XFD-20 restore drill | satisfied | iceberg-lakehouse.ts:153 `restoreDrill`; scripts/iceberg-lakehouse.ts:161-164; record docs/iceberg-restore-drill-timings.md | iceberg-lakehouse.test.ts:94-97 (index equals manifests, no manifest.json read), 106-113, 200; twin:72 |

## Gaps

None.

## Notes (not gaps)

- docs/data-planes.md:341-342 is stale: it says `SUBSTRATE_ICEBERG` accepts only `off` and that the writer is still to come. planes/iceberg.ts:49 parses a plane mode (off, shadow, enforce).
- fabric/consistency-live.ts:130 says the Iceberg leg stays absent until phase 130 builds the plane and gives it a reader. Whoever owns that consistency leg should check whether it should now read the plane.
- XFD-16: the catalogue lists `SUBSTRATE_DATABEND + SUBSTRATE_ICEBERG`. The command is gated by `SUBSTRATE_ICEBERG` and `DATABEND_URL` (the local warehouse). `SUBSTRATE_DATABEND` governs the hosted twin only, so this meets the acceptance text.
- The counters are per process, so the status row excludes calls made by operator commands.
- The parked "XFD-13 altering a live table" item still holds as far as the code shows: the writer refuses the mismatch (planes/iceberg.ts:384).

---
_Verifier: Claude (gsd-verifier)_
