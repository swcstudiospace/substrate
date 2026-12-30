# Requirements: Agent Substrate v1.11 Live Fabric Interop (Wave 9)

**Defined:** 2026-11-28
**Core Value:** Substrate states stay live — FSM states-as-docs reflected in LightRAG in realtime, relationships learned, events refreshing docs, state shared across sessions, steering injected live, recall available mid-session.

## v1 Requirements

### F1 Live STATE reflection

- [ ] **F1-01**: Post-write hook ingests STATE.md + phase SUMMARY transitions to LightRAG with run lineage
- [ ] **F1-02**: Freshness SLI reports ingest lag; stale states detectable, never silently served

### F2 Hindsight relationships

- [ ] **F2-01**: Relation extractor records file/markdown relations (imports, refs, phase deps) with provenance
- [ ] **F2-02**: Recall returns relationship context; loop updates relations on new evidence

### F3 Event-driven doc refresh

- [ ] **F3-01**: File/change events in Greptime map to debounced, coalesced LightRAG re-ingest
- [ ] **F3-02**: Failed refreshes surface to dead-letter; no event loss on restarts

### F4 State sharing

- [ ] **F4-01**: SessionRegistry snapshot read API keyed by session/graph/worktree with freshness metadata
- [ ] **F4-02**: Cross-project reads work without credential leaks; degraded reads labeled

### F5 Steering injection v2

- [ ] **F5-01**: Subscription filters select steering-worthy events; injections idempotent + ordered per session
- [ ] **F5-02**: Injection failures visible with retry; never duplicates a TODO

### F6 In-session recall

- [ ] **F6-01**: On-demand recall path serves brief + ad-hoc queries with provenance in budget
- [ ] **F6-02**: Misses degrade gracefully with explicit provenance gaps (never fabricated)

### F7 Ingest + steering test

- [ ] **F7-01**: All 15 repos ingested to live LightRAG with per-repo evidence (operator live window)
- [ ] **F7-02**: End-to-end test proves doc edit → event → refresh → state update → steering injection

## v2 Requirements

Deferred.

- **F8**: Cross-machine state sync over linked machines (linking exists; state sync future)

## Out of Scope

| Feature | Reason |
|---|---|
| Hypertable conversion of non-time-series tables | Adopt-gate not met (baseline guardrail) |
| Reversible LightRAG→RAG cutover | Owner decision 2026-11-16: not reversible |
| Solana anchor changes | No anchor work in this milestone; ledger as-is |
| History rewrite for secrets | Never without explicit HITL approval |
| Greptile review | Skipped per explicit operator approval (merge-no-greptile) |

## Traceability

| Requirement | Phase | Status |
|---|---|---|
| F1-01, F1-02 | Phase 100 | Pending |
| F2-01, F2-02 | Phase 101 | Pending |
| F3-01, F3-02 | Phase 102 | Pending |
| F4-01, F4-02 | Phase 103 | Pending |
| F5-01, F5-02 | Phase 104 | Pending |
| F6-01, F6-02 | Phase 105 | Pending |
| F7-01, F7-02 | Phase 106 | Pending |

**Coverage:**
- v1 requirements: 14 total
- Mapped to phases: 14
- Unmapped: 0 ✓

---
*Requirements defined: 2026-11-28*
*Last updated: 2026-11-28 after v1.11 milestone creation*

## v1.23 Continuum data plane v2 traceability

Requirement definitions are in each phase's `CONTEXT.md`; evidence is in its VERIFICATION file and
`v1.23-MILESTONE-AUDIT.md`. "Built" means the code exists (on `main` or in a pull request the audit names); nothing here
is verified live.

| Requirement | Phase | Status |
|---|---|---|
| CDP-156-01 | Phase 156 | Built, human_needed |
| CDP-156-02 | Phase 156 | Built, human_needed |
| CDP-156-03 | Phase 156 | Built, human_needed |
| CDP-156-04 | Phase 156 | Built, human_needed |
| CDP-156-05 | Phase 156 | Built, human_needed |
| CDP-157-01 | Phase 157 | Built, human_needed |
| CDP-157-02 | Phase 157 | Built, human_needed |
| CDP-157-03 | Phase 157 | Built, human_needed (override) |
| CDP-157-04 | Phase 157 | Built, human_needed |
| CDP-157-05 | Phase 157 | Built, human_needed |
| CDP-157-06 | Phase 157 | Built, human_needed |
| CDP-158-01 | Phase 158 | Built, human_needed |
| CDP-158-02 | Phase 158 | Built, human_needed |
| CDP-158-03 | Phase 158 | Built, human_needed |
| CDP-158-04 | Phase 158 | Built, human_needed |
| CDP-158-05 | Phase 158 | Built, human_needed (Swarm part in swarm#276, not merged) |
| CDP-158-06 | Phase 158 | Built, human_needed |
| CDP-159-01 | Phase 159 | Built, human_needed |
| CDP-159-02 | Phase 159 | Built, human_needed |
| CDP-159-03 | Phase 159 | Superseded by ADR 0034 |
| CDP-159-04 | Phase 159 | Built, human_needed |
| CDP-159-05 | Phase 159 | Built, human_needed (offline spike) |
| CDP-160-01 | Phase 160 | Built, human_needed |
| CDP-160-02 | Phase 160 | Built, human_needed |
| CDP-160-03 | Phase 160 | Built, human_needed |
| CDP-160-04 | Phase 160 | Built, human_needed |
| CDP-160-05 | Phase 160 | Built, human_needed |
| CDP-161-01 | Phase 161 | Built, human_needed |
| CDP-161-02 | Phase 161 | Built, human_needed |
| CDP-161-03 | Phase 161 | Built, human_needed |
| CDP-161-04 | Phase 161 | Built, human_needed |
| CDP-161-05 | Phase 161 | Built, human_needed |
| CDP-161-06 | Phase 161 | Built, human_needed |
| CDP-162-01 | Phase 162 | Built, human_needed (Swarm part in swarm#276, not merged) |
| CDP-162-02 | Phase 162 | Built, human_needed |
| CDP-162-03 | Phase 162 | Built, human_needed (Swarm part in swarm#276, not merged) |
| CDP-162-04 | Phase 162 | Built, human_needed (Swarm part in swarm#276, not merged) |
| CDP-162-05 | Phase 162 | Built, human_needed |
| CDP-163-01 | Phase 163 | Built, human_needed |
| CDP-163-02 | Phase 163 | Built, human_needed |
| CDP-163-03 | Phase 163 | Built, human_needed |
| CDP-163-04 | Phase 163 | Built, human_needed |
| CDP-164-01 | Phase 164 | Built, human_needed |
| CDP-164-02 | Phase 164 | Built, human_needed |
| CDP-164-03 | Phase 164 | Built, human_needed |
| CDP-164-04 | Phase 164 | Built, human_needed |
| CDP-165-01 | Phase 165 | Built, human_needed |
| CDP-165-02 | Phase 165 | Built, human_needed |
| CDP-165-03 | Phase 165 | Built, human_needed |
| CDP-165-04 | Phase 165 | Built, human_needed |
| CDP-166-01 | Phase 166 | Built, human_needed |
| CDP-166-02 | Phase 166 | Built, human_needed |
| CDP-166-03 | Phase 166 | Built, human_needed |
| CDP-166-04 | Phase 166 | Built, human_needed |

**Coverage:**
- v1.23 requirements: 54 total
- Mapped to phases: 54
- Unmapped: 0 ✓

## v1.24 Consolidated data mesh traceability

Requirement definitions are in each phase's `CONTEXT.md`; evidence is in its VERIFICATION file and
`milestones/v1.24-MILESTONE-AUDIT.md`. All 18 are met; phases 170 and 171 passed live, 167–169 passed on the owner's
reported owner checks of 2026-12-30.

| Requirement | Phase | Status |
|---|---|---|
| DM-167-01 | Phase 167 | Met, passed |
| DM-167-02 | Phase 167 | Met, passed |
| DM-167-03 | Phase 167 | Met, passed |
| DM-167-04 | Phase 167 | Met, passed |
| DM-167-05 | Phase 167 | Met, passed |
| AW-168-01 | Phase 168 | Met, passed |
| AW-168-02 | Phase 168 | Met, passed |
| AW-168-03 | Phase 168 | Met, passed |
| AW-168-04 | Phase 168 | Met, passed |
| NG-169-01 | Phase 169 | Met, passed |
| NG-169-02 | Phase 169 | Met, passed |
| NG-169-03 | Phase 169 | Met, passed |
| NG-169-04 | Phase 169 | Met, passed |
| MS-170-01 | Phase 170 | Met, passed |
| MS-170-02 | Phase 170 | Met, passed |
| BD-171-01 | Phase 171 | Met, passed |
| BD-171-02 | Phase 171 | Met, passed |
| BD-171-03 | Phase 171 | Met, passed |

**Coverage:**
- v1.24 requirements: 18 total
- Mapped to phases: 18
- Unmapped: 0 ✓
