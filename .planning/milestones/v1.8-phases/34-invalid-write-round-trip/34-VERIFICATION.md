---
phase: 34-invalid-write-round-trip
verified: 2026-11-28T00:00:00Z
status: human_needed
score: 1/2 truths verified (1 present and wired, behavior not exercised at HEAD)
behavior_unverified: 1
overrides_applied: 0
covered_files: [".planning/milestones/v1.8-phases/34-invalid-write-round-trip/34-CONTEXT.md", ".planning/milestones/v1.8-phases/34-invalid-write-round-trip/34-PLAN.md", ".planning/milestones/v1.8-phases/34-invalid-write-round-trip/SUMMARY.md", "docs/memory-governance.md", "packages/mcp-server/src/invalid-write-roundtrip.test.ts", "packages/mcp-server/src/server.ts", "packages/mcp-server/src/skills/request.ts"]
covered_digest: "sha256:e606e3ad5f89d6661314140a76a7d70c66c3e785c3e3d5b957c282109557f099,c6d9078d4fde2e1d7f9019fa689b896e5cda2bd1bb88b9647f3c4e2ecd7c90da"
behavior_unverified_items:
  - truth: "Before-and-after content checks prove nothing was persisted or mutated on a refusal, for memory records and skills registry rows (Postgres-backed suites)"
    test: "SUBSTRATE_TEST_PG_URL=<throwaway postgres:16 URL> bun test src/invalid-write-roundtrip.test.ts, run alone in packages/mcp-server"
    expected: "All memory and skills refusal cases pass with storedState digests and registryState unchanged on every refusal; the file reports 0 fail, 0 skip"
    why_human: "The memory and skills suites skip without a Postgres URL, and no Postgres server runs on this host. The only live pass is the 2026-10-21 run on an earlier commit (be7bcfe); the test file has changed since (LightRAG case, ClientTransport harness, now 1017 lines / 79 tests), so HEAD has not been observed passing"
human_verification:
  - test: "Run the round-trip suite at HEAD (cafc58e6) against a throwaway Postgres 16 with SUBSTRATE_TEST_PG_URL set, from packages/mcp-server: bun test src/invalid-write-roundtrip.test.ts"
    expected: "0 fail, 0 skip. Memory refusals return 403 (shape, policy) or 400 (non-object body) with storedState unchanged; skills propose and approve refusals return 400 with storedState and registryState unchanged"
    why_human: "Needs a live Postgres. This verifier had none and does not run the live stack"
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-28
  status: human_needed
---

# Phase 34: Invalid-write round trip Verification Report

**Phase Goal:** Every client-input write surface refuses an invalid payload, and nothing is persisted when it does.
**Verified:** 2026-11-28T00:00:00Z
**Status:** human_needed
**HEAD:** cafc58e6
**Re-verification:** Yes (re-verified at HEAD cafc58e6; prior record 2026-11-18 at 357d6b15)

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| --- | ----- | ------ | -------- |
| 1 | Memory, skill, and docs writes refuse an invalid payload with the surface's documented error status | ✓ VERIFIED | Route code re-anchored by symbol at HEAD: `POST /memory` answers 400 for a non-object body before audit/gate (`packages/mcp-server/src/server.ts:1549-1557`) and 403 via `memoryWriteStatus` when the gate denies a bad shape (`server.ts:607-620`; `docs/memory-governance.md:467-469` lists 403 "denied by policy" and 400 "body is not a JSON object"). `POST /skills/propose` answers 400 from `proposalBodyProblem`/`proposalBatchProblem` (`server.ts:2332-2357`). `POST /skills/approve` answers 400 from `approvalBodyProblem` (`server.ts:2385-2402`), after 401/403 surface/operator gates. `POST /docs/ingest` answers 400 for non-object body, missing dataset, or invalid page (`server.ts:1801-1839`). The test file asserts each of these: memory 200 control, 403, 400; skills propose/approve 400; docs 400 (REST + MCP). |
| 2 | Before-and-after checks of stored content prove nothing was persisted or mutated on a refusal; row counts are an extra check; isolated namespace per surface | ⚠️ PRESENT_BEHAVIOR_UNVERIFIED (memory and skills); ✓ VERIFIED (docs) | Harness is substantive: `storedState` compares per-table row count and md5 digest of every row (`invalid-write-roundtrip.test.ts:432`); `registryState` reads `pr_number, state, decided_by, decided_at` (`:442`); `storedDocs` deep-copies uploads with metadata, plane documents and the state file (`:862`). Every refusal in the memory, skills propose, and skills approve sections calls these before and after. Namespace is `ut-iwr-<RUN>` marker, cleaned in `afterAll`. Transport: `ClientTransport` (`:194`), `startHttp` (`:227`), `refuses()` (`:278`). The docs section passed here: 21 tests. File is now 1017 lines / 79 tests (was ~940 lines / 72). |

**Score:** 1/2 truths verified (1 present-behavior-unverified)

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/mcp-server/src/invalid-write-roundtrip.test.ts` | Round-trip suite for memory, skills, docs (REST and MCP) | ✓ VERIFIED | 1017 lines, 79 tests. Memory describe at `:473`, `POST /memory` at `:489`, MCP memory_write at `:542`, skills propose `:630`/`:696`, approve `:794`/`:830`, docs describe at `:866` with LightRAG case. Substantive, not a stub |
| `packages/mcp-server/src/server.ts` | REST and MCP refusal routes with statuses | ✓ VERIFIED | Refusal branches at `:1549-1572` (memory), `:1801-1839` (docs ingest), `:2332-2382` (skills propose), `:2385-2407` (skills approve); `memoryWriteStatus` at `:607-620`; audit ordering as the test comments describe |
| `packages/mcp-server/src/skills/request.ts` | Skill request validation | ✓ VERIFIED | Present (imported `proposalBodyProblem` at `server.ts:120`); semantics unchanged |
| `docs/memory-governance.md` | Documented `POST /memory` status table | ✓ VERIFIED | Table at `:465-469` lists 200, 202, 409, 422, 403, 503, 400 |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| round-trip test | `POST /memory`, `/skills/propose`, `/skills/approve`, `/docs/ingest` | `http.send` over real `createHttpServer` on an ephemeral port (`startHttp`, `:227`) | ✓ WIRED | Test drives the production door, not an in-process stub |
| round-trip test | MCP tools `memory_write`, `skills_propose`, `skills_approve`, `docs_ingest` | `ClientTransport` over `StreamableHTTPClientTransport` to `POST /mcp` (`ClientTransport` at `:194`, `mcp()` at `:253`) | ✓ WIRED | `refuses()` (`:278`) accepts the SDK input-validation error or a refusal body, and throws on anything else |
| docs refusals | RAGFlow fake and state file | `seeded()` stores one page, then `storedDocs` compares before and after (`:862-921`) | ✓ WIRED | Docs describe ran green here |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Docs refusals (REST and MCP, invalid pages, LightRAG batch) leave uploads, documents and state file unchanged | `cd packages/mcp-server && bun test src/invalid-write-roundtrip.test.ts -t "docs ingest"` | 21 pass, 51 skip, 0 fail, 112 expect() calls (2.87 s) | ✓ PASS |
| Memory and skills refusals leave Postgres rows and digests unchanged | Same file with `SUBSTRATE_TEST_PG_URL` unset | 21 pass, 58 skip, 0 fail (79 total); skipped by `describeLive`; no Postgres server on this host; `SUBSTRATE_TEST_PG_URL` unset | ? SKIP (routed to human verification) |

### Probe Execution

No `scripts/*/tests/probe-*.sh` probes are declared for this phase. Skipped.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ----------- | ----------- | ------ | -------- |
| uplift-7 row 23: "Invalid writes are rejected, with nothing partially persisted" | 34 (PLAN.md) | Refusals of invalid writes persist nothing | ? NEEDS HUMAN | Docs part verified by a green run here (21/0). Memory and skills part needs the Postgres run listed in human verification |

### Anti-Patterns Found

None found in `invalid-write-roundtrip.test.ts`. The skipped-without-PG `describeLive` is a documented guard, not a stub.

### Human Verification Required

### 1. Round-trip suite at HEAD against live Postgres

**Test:** Start a throwaway Postgres 16, export `SUBSTRATE_TEST_PG_URL` to a URL for it, then run `bun test src/invalid-write-roundtrip.test.ts` from `packages/mcp-server` at commit cafc58e6.
**Expected:** 0 fail, 0 skip (≈79 pass). Memory refusals return 403 or 400 with `storedState` unchanged. Skills propose and approve refusals return 400 with `storedState` and `registryState` unchanged.
**Why human:** Needs a live Postgres, which this verifier does not run. The 2026-10-21 pass was on an earlier commit.

## Gaps Summary

No gaps. Nothing the code or test files show is missing or stubbed. Both criteria have implementation and assertions in place. The status is `human_needed` because the Postgres-backed half of criterion 2 is not observed passing at HEAD. This is not a defect report. The docs half of criterion 2 and all the status-code checks are either observed passing here or confirmed by reading the route code.

---

_Verified: 2026-11-28T00:00:00Z_
_Verifier: Claude (gsd-verifier)_
_HEAD: cafc58e6_
