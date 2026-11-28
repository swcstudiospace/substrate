# Traceability Discovery — Outstanding Scope and Identity Chain

**Source policy:** host artifacts only. Allowed reads: `.planning/ROADMAP.md`, `.planning/STATE.md`, `.planning/state.json`, `.planning/MILESTONES.md`, `gsd-tools.cjs query init.manager`. No Linear or Notion lookup was performed, so every Linear / Notion identifier below is `UNKNOWN`. Nothing in this file mutates Linear, Notion, `.planning/`, or any service.

## 1. Outstanding milestones / phases (host artifacts only)

### v1.7 — Docs Atlas, Self-Improving Context, Live Steering GA and Worktree Fleet (Phases 63–70)
ROADMAP.md describes Phases 63–70 as shipped (PRs #177–#186) with **Phases 66, 67, 68 PARTIAL** and the milestone **not complete** (`.planning/ROADMAP.md:13`). The `gsd-tools` query confirms none of 66/67/68 is complete, and none has a passing verification:

| GSD Phase | GSD name (ROADMAP) | `phase_complete` | `implementation_complete` | `verification_status` | Outstanding |
|---|---|---|---|---|---|
| 66 | Docs Reflect | false | false | unparseable | plane-score capture, live reflect, migration rehearsal operator-gated; per-process state bound by design |
| 67 | Live Steering GA | false | false | gaps_found | host hook install + live delivery operator-gated; long-poll admission slot needs a contract decision (`admission.ts`) |
| 68 | Worktree Fleet | false | false | stale | guard has no caller (wiring would refuse every worktree); merge-back check-then-note race needs an external lock |

All three rows are `[EVIDENCE: gsd-tools query init.manager, observed 2026-11-23]`; the PARTIAL prose is `[EVIDENCE: .planning/ROADMAP.md:13]`. `state.json` still lists Phases 63–70 as `pending` (`.planning/state.json:242-280`), which conflicts with the ROADMAP shipped status — see §4.

### v1.8 — Hardening: Multi-Session, Ledger Integrity, Degradation and Reconciliation (Phases 71–78)
ROADMAP.md records v1.8 as closed 2026-11-22 with **71/74/76/77/78 `human_needed`** on operator-gated live proofs (`.planning/ROADMAP.md:14`) and Phase 71, 74, 78 as unchecked in the phase list (`.planning/ROADMAP.md:142-149`). The deferred-verification table in STATE.md is identical:

> | 71 | verification_deferred_human | /gsd:verify-work 71 |
> | 74 | verification_deferred_human | /gsd:verify-work 74 |
> | 76 | verification_deferred_human | /gsd:verify-work 76 |
> | 77 | verification_deferred_human | /gsd:verify-work 77 |
> | 78 | verification_deferred_human | /gsd:verify-work 78 |

`[EVIDENCE: .planning/STATE.md:23-31]`

| GSD Phase | GSD name (ROADMAP) | `phase_complete` | `implementation_complete` | `verification_status` | Outstanding |
|---|---|---|---|---|---|
| 71 | Multi-Session boundary | false | true | stale | human verification (resume `/gsd:verify-work 71`) |
| 74 | Cross-repo compensating actions | false | true | stale | migration step 43 rehearsal operator-gated; human verification (resume `/gsd:verify-work 74`) |
| 76 | Telemetry buffer and dead-letter | false | false | phase_dir_not_found | human verification (resume `/gsd:verify-work 76`); `state.json` says `complete` (`.planning/state.json:306-310`) — conflict, see §4 |
| 77 | Steering idempotency and ordering | false | false | phase_dir_not_found | human verification (resume `/gsd:verify-work 77`); `state.json` says `complete` (`.planning/state.json:311-315`) — conflict, see §4 |
| 78 | Cross-layer reconciliation | false | false | stale | scheduler unwired; human verification (resume `/gsd:verify-work 78`) |

### Scoped phases: 46, 61
- **Phase 46 (v1.5, LightRAG hybrid RAG):** unchecked in ROADMAP (`.planning/ROADMAP.md:105`), `state.json` = `pending` (`.planning/state.json:156-160`), `phase_complete=false`, `verification_status=missing`. SOTA-02 unsatisfied (criteria 2, 4, 5, 6 accepted as debt 2026-10-28) `[EVIDENCE: .planning/MILESTONES.md:36]`.
- **Phase 61 (v1.6, session rollback):** unchecked in ROADMAP (`.planning/ROADMAP.md:123`), `state.json` = `pending` (`.planning/state.json:231-235`), `phase_complete=false`, `verification_status=stale`. Criterion 3 PARTIAL (host hook install operator-gated) `[EVIDENCE: .planning/MILESTONES.md:19]`.

**Total scoped outstanding set: 10 phases** — 46, 61, 66, 67, 68, 71, 74, 76, 77, 78.

## 2. Traceability chain

```
Milestone (version prefix, e.g. v1.8)
  └── GSD Phase (stable integer; e.g. phase 74)
        └── Linear Issue (external ID, e.g. SPE-<n>)
              └── Linear Sub Issue (external ID, e.g. SPE-<n> with parent_issue_id)
                    └── Notion row (derived, references the Linear external ID)
```

**Authority (Q2 default):** Linear is the **authoritative source**; Notion is **derived**. Sync direction is **Linear → Notion** only. A Notion row never creates or edits a Linear issue.

| Chain level | Stable ID (composite key) | External ID field | Source of truth | Value in this audit |
|---|---|---|---|---|
| Milestone | `substrate:m<version>` (e.g. `substrate:v1.8`) | ROADMAP version string | `.planning/ROADMAP.md` | known (v1.7, v1.8, v1.5, v1.6) |
| GSD Phase | `substrate:m<version>:p<number>` (e.g. `substrate:v1.8:p74`) | GSD phase number | ROADMAP + `init.manager` | known (46, 61, 66, 67, 68, 71, 74, 76, 77, 78) |
| Linear Issue | `<composite key>` + `parent_linear_issue_id` | Linear `external_id` (e.g. `SPE-<n>`) | Linear | **UNKNOWN** — not looked up |
| Linear Sub Issue | `<composite key>` + `parent_external_id` | Linear `external_id` | Linear | **UNKNOWN** — not looked up |
| Notion row | `<composite key>` + `notion_page_id` | Linear `external_id` echoed as `linear_ref` | Notion (derived) | **UNKNOWN** — not looked up |

Any ID that cannot be located in an allowed artifact is recorded as `UNKNOWN`; it is never invented or inferred from another phase.

## 3. Sync rules (identity, dedup, validation, retries, audit)

These rules govern the Linear → Notion sync. Durable idempotency keys, lease fencing and hash-chain anchoring follow the existing substrate patterns (STATE.md "Idempotent Operations" — key + payload replay returns the prior result with zero duplicate side-effects; changed payload under a reused key is refused). `[EVIDENCE: .planning/STATE.md:130-138]`

1. **Idempotency / dedup:** each sync record is keyed by `(composite_key, linear_external_id)`. The idempotency key is `sha256(composite_key | linear_external_id | normalized payload)`. A repeat with the same key and same payload returns the prior result (`skipped`, zero side-effects); the same key with a **changed** payload is refused and logged as `failed` (contract violation), never silently overwritten.
2. **Required-field validation:** a Linear issue must carry `external_id`, `composite_key` linkage, `milestone`, `phase_number`, `title`, and `status` before it is eligible for sync. A missing required field yields `failed` + reason `missing_required_field` and the record is **not** created in Notion.
3. **Partial-failure / bounded-retry:** a sync run may partially succeed; each record is independent. Retries are bounded (3 attempts, exponential backoff, no blind storm); a breaker-open or `BreakerOpenError` defers the record rather than duplicating it. Each record must reach exactly one terminal state per run: `created`, `updated`, `skipped`, or `failed`.
4. **Audit trail:** every sync attempt appends an audit event (`created` / `updated` / `skipped` / `failed`, with composite key, external ID, idempotency key, and reason) to the append-only ledger, hash-chained like every other accepted exchange. `[EVIDENCE: .planning/STATE.md:99-104]` The audit row, not the Notion row, is the evidence of outcome.
5. **Directionality:** Linear → Notion only. Any Notion-only change is reported as drift, never written back to Linear.

## 4. Blocker: `phase_complete` vs `state.json` / ROADMAP mismatch

`gsd-tools query init.manager` reports `phase_complete=false` for **all 10 scoped phases**, while the ROADMAP marks the work shipped/closed (`ROADMAP.md:13-14`) and `state.json` marks Phases 76 and 77 `complete` (`state.json:306-315`). The verifier verdicts are not passing: 46 = `missing`, 66 = `unparseable`, 67 = `gaps_found`, 61 / 68 / 71 / 74 / 78 = `stale`, 76 / 77 = `phase_dir_not_found`.

`[EVIDENCE: gsd-tools query init.manager, observed 2026-11-23]` — e.g. Phase 16 is `unparseable` ("the `*-VERIFICATION.md` frontmatter is not parseable YAML — fix the syntax error in the report itself") and Phase 17 is `stale` ("re-run execute-phase … verify-work alone cannot refresh a stale report"). **Blocker for autonomous re-run:** while verifications are stale / unparseable / missing, a fresh autonomous run cannot safely re-verify these phases; `verify-work` alone cannot refresh a stale report. Remediation is `gsd-execute-phase` to regenerate `VERIFICATION.md` and its digest; until that lands, the scoped outstanding set (46, 61, 66, 67, 68, 71, 74, 76, 77, 78) stays open.

## 5. Verification record

- This file is the only artifact written; no Linear, Notion, or `.planning/` write occurred.
- Accept command: `test -f audit/03-traceability-discovery.md && grep -q Linear audit/03-traceability-discovery.md` — expected to pass (the word *Linear* appears above).
- All IDs not evidenced by the allowed artifacts are `UNKNOWN` (see §2).
