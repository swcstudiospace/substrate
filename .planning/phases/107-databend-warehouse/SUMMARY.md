# Phase 107 SUMMARY — Databend derived warehouse (v1.12)

**Status:** implemented + live-proven on VPS; PR/review/CI gate pending at write time (see Ship evidence appended after PR).
**Linear:** parent SPE-47693; W1 SPE-47694, W2 SPE-47695, W3 SPE-47696, W4 SPE-47697, W5 SPE-47698, W6 SPE-47699. Ultrathink graph ut-c8c19c0cb3-00ac2493: SPE-47700..SPE-47706.
**Notion:** https://app.notion.com/p/433bc1a0c7ae8130ae40ff59a4dc976e (under Agent Substrate — Build Plan)

## HITL decisions applied (2026-12-11)

- Databend = derived warehouse only; authoritative stores unchanged (Greptime ledger/events, Timescale index/graph/memory, Dragonfly cache, LightRAG, Hindsight, Anda/KIP, TEI, Solana devnet anchors). Losing Databend loses no truth: drop DB + resync rebuilds it.
- Live loopback spin-up now; ingest everything except secrets (shared `redact` first; no credentials/transcripts); review via Qwen/OpenRouter code review + green CI before merge to main; outstanding GSD 46/61/66/67/68/71/74/78 repo gaps in scope, operator-gated live proofs never faked.
- Ultrathink uplift clarifications q1–q3 settled by the above + live evidence (existing VPS access, loopback-only, broad ingest). q4 backup bar: derived ⇒ on-VPS volume backup + resync-rebuild; off-host backup remains an operator decision (recorded risk, disk 92% full).

## Live evidence (observed, this VPS)

- Container `substrate-prod-databend`: `datafuselabs/databend@sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8` (Databend Query v1.2.881), 3 GiB cap (memory=swap), loopback 127.0.0.1:18000→8000, 13307→3307, 18080→8080, volume `databend-data:/var/lib/databend`. `SELECT version()` Succeeded via HTTP API (root, loopback only).
- Sync (scripts/databend-sync.ts): files run seen=207 written=207; second run written=0 skipped=207 (idempotent by content_hash). All-sources run seen=1437 written=1030 skipped=407 failed=0. Post-fix module re-run seen=837 written=39 skipped=798 failed=0.
- Warehouse rows after syncs: wh_events=500, wh_memory=147, wh_graph_nodes=500, wh_resources=42 (skills/tools/lessons catalog files), wh_docs=165, wh_anchors=83, + wh_sync_runs per run.
- Restart drill: `docker restart substrate-prod-databend` → SELECT counts persisted (volume-backed).
- Plane client live probe: probe ok (version + latency), coverage returned all 7 tables, search returned hits, dead-endpoint probe failed closed (ok=false).

## Code landed (working tree → PR)

- `packages/mcp-server/src/planes/databend.ts` fail-open client (query/probe/search/coverage, breaker reasons closed set, escaped SQL builders) + tests; `planes/databend-sources.ts` authoritative reads (moved inside mcp-server to satisfy store-lock; script carries no GREPTIME_/memory-SQL text).
- Fabric: `databend` aux plane (breaker AUX_PLANES), 10th FABRIC_RESOURCES row after tei, gather/status/compliance/optimize wiring, dashboards named-gap entry (null series, no invented metric).
- Config: `databendFromEnv` (DATABEND_URL/USER/PASSWORD, SUBSTRATE_DATABEND_DB, SUBSTRATE_DATABEND_TIMEOUT_MS), endpoint-policy class, flag-registry rows, .env.example, config-reference regenerated.
- MCP: warehouse_status / warehouse_search / warehouse_coverage (read-only, admission read, audit fail-open, route-policy + observe wiring).
- ETL: scripts/databend-sync.ts (+23 tests), infra/vps substrate-prod-databend.service (staged, live-parity), substrate-databend-sync.service/.timer (staged).
- Docs: ADR 0016, docs/runbooks/databend-warehouse.md, data-planes warehouse section, ROADMAP/STATE entries.

## Verification (orchestrator-run after last edit)

- `bunx tsc --noEmit` — clean.
- `bunx biome lint .` — 0 errors (1 pre-existing info).
- `bun run check:phase-close` — PASS (240/240 lock tests; EVENT_KINDS unchanged).
- Targeted bun test (databend plane, fabric units, dashboards, service, policy, breaker, sync): 654 pass / 0 fail.
- `fabric-mcp.test.ts`: 5 failures — proven pre-existing: identical 22 pass/5 fail at clean Wave H HEAD (487995ee) in a separated worktree without this change. Not introduced here; recorded, not fixed (unrelated Wave H fabric timing). CI result on the PR is the merge authority.

## Honest remainders (not done, not faked)

- Prod deploy of new substrate-mcp code (systemd release) is operator-gated; live container + sync are proven, MCP tools go live on deploy. Per-surface live token proofs (W5) follow deploy; parity today is by construction (41 registered surfaces in infra/identity/clients.json all reach the same admission/fabric path; no surface receives Databend credentials).
- Staged systemd units (prod-databend, sync service/timer) are text in repo; installing them is operator-gated (container already runs detached with identical args; ExecStartPre rm -f prevents double-run).
- Outstanding GSD phases 46/61/66/67/68/71/74/78: unchanged operator-gated live proofs remain gated. Warehouse coverage now provides a databend→authoritative reconciliation read (counts + newest ingested_at per table) usable by phase 78 cross-layer work; no phase verdict changed.
- Off-host backup of the Databend volume: runbook procedure written, not yet scheduled (operator decision; derived data is rebuildable by resync).
- Root password on Databend: empty on loopback-only bind; must set before any non-loopback exposure (runbook).

## Ship evidence (appended after PR)

- PR: https://github.com/swcstudiospace/substrate/pull/333 (base main; branch also carries Wave H 487995ee, since merged to main as PR #330 — merge conflict resolved by union in gather.ts/status.ts). Mergeable: MERGEABLE.
- CI on 3b161a1477: GREEN — run 48712235015 (Typecheck ✓, Lint ✓, Tests ✓, Python ✓, Repo locks ✓). First CI run had 11 fails, all this PR's new units/registry/ratchet/redaction items; fixed in 3b161a14 (sandbox drop-ins measured 5.8<=6.0 and 4.7<=5.0, env-registry rows, cast-free parses, scrub renames) and re-verified locally before push.
- Code Review: NOT obtained (no score claimed). Muse leg quota-exhausted until 2026-12-14; Qwen leg E2BIG in CI and backend-empty locally; OpenRouter omp leg E2BIG in CI; Codex local 401; Greptile repo unconnected. Evidence posted on PR #333 (comment 7609806383). Orchestrator did not merge: gate requires recorded 5/5 + green CI, and today's HITL chose Qwen/OpenRouter review over the STATE quota-window green-CI-only note; operator may merge manually under that note or after a review leg runs.
- Trackers: Linear SPE-47693 + nodes SPE-47700..47706 linked to PR #333 and moved In Review; Notion graph Task row PR fields set (PR State Open, Checks Blocked—review legs infra); v1.12 Notion page created. Sub-issues close on merge, not before.
