# Requirements: Agent Substrate v1.12 Live Fabric Hardening (Wave 10)

**Defined:** 2026-11-28
**Core Value:** The live Fabric stays correct, fast, and trustworthy across worktrees, projects, and machines — every recall provenanced, every steer audited, every outage degraded explicitly.

## v1 Requirements

### F8 Cross-machine state sync

- [ ] **F8-01**: Pair/link/unlink/status/list/revoke flows work with expiry and revocation
- [ ] **F8-02**: Push/pull snapshots with deterministic conflict resolution; offline queue replays on reconnect; disconnected mode explicit

### F9 Ledgered intelligence

- [ ] **F9-01**: Explicit promote action records receipt (tx id, timestamp, verification status); duplicates spend nothing
- [ ] **F9-02**: Recall surfaces verified/untrusted/pending badges; outage queues with replay, never silent trust

### F10 Temporal analytics

- [ ] **F10-01**: Windowed counts and recency ranking correct; late/out-of-order events reconcile without dupes
- [ ] **F10-02**: Stale-state detector fires past threshold; retention archives explicitly, never silently drops

### F11 Ephemeral cache

- [ ] **F11-01**: Version-keyed hits preserve provenance and version correctness; invalidation on state-version bump verified
- [ ] **F11-02**: Single-flight refresh; oversized entries chunked by reference; outage still serves correct results

### F12 Steering auto-apply

- [ ] **F12-01**: Per-session consent modes (propose-only / gated auto-apply); allowlisted TODO mutations with size limits
- [ ] **F12-02**: Every applied steer audited with revert; kill-switch halts auto-apply immediately; no self-trigger loops

### F13 Recall eval

- [ ] **F13-01**: Eval set with graded queries; judge scores relevance + provenance; regressions fail the gate
- [ ] **F13-02**: Coverage matrix per plane (LightRAG/Hindsight/cache/temporal) tracked over time

### F14 Self-improvement

- [ ] **F14-01**: Scheduler re-scores edges on new evidence; contradictions keep both with lineage, never delete audit history
- [ ] **F14-02**: Disproven relations decay; traversal bounded (depth limit + visited set) with empty-graph fallback

## v2 Requirements

Deferred.

- **F15**: Multi-project corpus governance (ingest policies, redaction audit for new repos)

## Out of Scope

| Feature | Reason |
|---|---|
| Hypertable conversion of non-time-series tables | Adopt-gate not met |
| Reversible LightRAG→RAG cutback | Owner decision 2026-11-16: not reversible |
| Mainnet ledgering | Devnet only, per hard constraint |
| History rewrite for secrets | Never without explicit HITL approval |
| Greptile review | Skipped per explicit operator approval (merge-no-greptile) |

## Traceability

| Requirement | Phase | Status |
|---|---|---|
| F8-01, F8-02 | Phase 110 | Pending |
| F9-01, F9-02 | Phase 111 | Pending |
| F10-01, F10-02 | Phase 112 | Pending |
| F11-01, F11-02 | Phase 113 | Pending |
| F12-01, F12-02 | Phase 114 | Pending |
| F13-01, F13-02 | Phase 115 | Pending |
| F14-01, F14-02 | Phase 116 | Pending |

**Coverage:**
- v1 requirements: 14 total
- Mapped to phases: 14
- Unmapped: 0 ✓

---
*Requirements defined: 2026-11-28*
*Last updated: 2026-11-28 after v1.12 milestone creation*
