# Notion ↔ Linear Mapping Spec (Wave 3, n6 critique + n7 mapping) — 2026-11-23

_Status: LOCAL SPEC ONLY — no sync authorised, no Linear/Notion creates._

## 0. Authority and direction

- **Linear is authoritative; Notion is derived** (`audit/FINAL-REPORT.md` §4).
  Sync direction is Linear → Notion for issue state; Notion → Linear is
  link/status-correction only (see §5), never a competing source of truth.
- Trace spine: Milestone → GSD Phase → Linear Issue → Sub-Issue → Notion row.
- Outstanding phases in scope (`.planning/audit/outstanding-phases.md`):
  46 (LightRAG hybrid RAG, `gaps_found`), 61 (Session rollback,
  `human_needed`), 66 (Docs Reflect, `human_needed`), 67 (Live Steering GA,
  `gaps_found`), 68 (Worktree Fleet, `human_needed`),
  71 (Multi-Session boundary, `human_needed`),
  74 (Cross-repo compensating, `human_needed`),
  76 (Telemetry buffer, `human_needed`),
  77 (Steering idempotency, `human_needed`),
  78 (Cross-layer reconciliation, `human_needed`).
  6 phases `passed` (44, 55, 56, 57, 58, 60); v1.8 closed 2026-11-22.

## 1. Stable composite key

Every syncable unit carries one immutable key, generated locally (never
derived from a Linear/Notion auto-ID):

```
substrate:m<milestone-version>:p<phase-number>
```

- `<milestone-version>` = GSD milestone version, e.g. `v1.8`; `<phase-number>`
  = zero-padded phase number, e.g. `p046`. Example: `substrate:mv1.8:p046`.
- The same key is stored verbatim in: Linear issue title prefix and/or
  description field `substrate_key`, Notion row property `Substrate Key`,
  and every ledger audit event (`audit/FINAL-REPORT.md` §4).
- Human-readable identifiers (`LIN-123`, Notion page URLs) are attributes
  of the key, never the key itself, so re-creation after deletion reuses
  the same key instead of forking identity.

## 2. Field mapping Linear ↔ Notion

| Linear | Notion (Task Graph DB) | Rule |
|---|---|---|
| `substrate_key` (description field, required) | `Substrate Key` (rich_text, required, unique) | Must equal `substrate:m<ver>:p<num>`; mismatch = sync error, no write |
| Issue title | `Title` (title property) | Linear title is canonical; Notion title is a copy, prefixed `[<key>] ` for human scan |
| Issue description (body) | `Description` (rich_text, capped) + `Source URL` (url → Linear issue) | Full body stays in Linear; Notion holds a capped summary + backlink |
| Issue state → status enum (§3) | `Status` (select) | Mapped via §3 only; free-text status is forbidden |
| Team + project | `Team` (rich_text) + `Project` (rich_text) | Copied verbatim; values UNVERIFIED until team/key confirmed (§7) |
| Parent issue (sub-issue link) | `Parent` (relation, self) | Sub-issues must carry the parent's key in their own `substrate_key` |
| Labels | `Labels` (multi-select, mapped subset) | Only labels in the approved allow-list sync; unknown labels stay Linear-only |
| Assignee | `Assignee` (rich_text, display name) | Display-only; no permission sync |
| Due date / estimate | `Due` (date) / `Estimate` (number) | Linear wins on conflict |
| Comments | — (not synced) | Discussion stays in Linear; Notion stores `Last Linear Update` (date) only |
| Attachments | `Attachments` (url list, capped) | Links only, never file binaries |
| Created / updated timestamps | `Linear Created` / `Linear Updated` (date) | Server timestamps, not client clocks |
| Notion page URL (derived) | `Notion URL` (url) | Written back to Linear description as `Notion: <url>` (derived → authoritative link) |
| Content hash (§4) | `Content Hash` (rich_text, sha256 hex) | Hash of the last successfully synced payload |

Unmapped Linear fields (e.g. workflow automation triggers, cycle scopes)
are explicitly out of scope and must not be approximated in Notion.

## 3. Status enum

Single canonical enum, used identically on both surfaces:

```
Planned | ready | in-progress | blocked | in-review | done | verified | stale
```

| Canonical value | Meaning | Linear state mapping | Notion `Status` |
|---|---|---|---|
| `Planned` | Scoped, not yet ready to start | Backlog / Triage | `Planned` |
| `ready` | Spec/acceptance complete, unblocked | Ready (or Todo with complete criteria) | `ready` |
| `in-progress` | Work started | In Progress | `in-progress` |
| `blocked` | Waiting on a named dependency/decision | Blocked (label or state) + blocker link | `blocked` |
| `in-review` | Code/artifact review open | In Review | `in-review` |
| `done` | Implementation complete, verification pending | Done | `done` |
| `verified` | Acceptance/verification passed | Done + `verified` label, or Verified state | `verified` |
| `stale` | No state change beyond the freshness threshold, or source data displaced (e.g. corpus lag) | Auto-flagged; never a human-set terminal state | `stale` |

Rules: `stale` is computed, never hand-set as a final verdict; a row can
be `done` in code yet `stale` as data (cf. corpus freshness, §7). Any state
outside this enum on either surface is a sync error until remapped.

## 4. Idempotency (sha256)

- Payload hash: `sha256(canonical_json(mapped_fields))` — canonical JSON
  means sorted keys, UTF-8, no insignificant whitespace, enum values as in §3.
- Before any write, compute the hash of the outgoing payload and compare
  with the stored `Content Hash` on the target row:
  - Equal → skip the write entirely (idempotent no-op), still emit a
    `sync.skipped` ledger event.
  - Different → perform the write, then store the new hash.
- `Content Hash` and `substrate_key` are written in the same atomic update
  as the payload, so a crash cannot leave a new payload with a stale hash.
- Duplicate creation is prevented by key uniqueness: create is always
  "get-or-create by `substrate_key`", never blind insert.

## 5. Bidirectional links

- **Linear → Notion:** every Linear issue created from a GSD phase carries
  `substrate_key` in its description; the corresponding Notion row carries
  the Linear issue URL in `Source URL`.
- **Notion → Linear:** after Notion row creation, its URL is written back
  into the Linear description (`Notion: <url>`) via the same idempotent
  path; the backlink is required before the row counts as synced.
- Link integrity is checked on every sync run: orphan links (URL present on
  one side only) raise a `sync.link_orphan` ledger event and block the
  phase from `verified`.

## 6. Retry and ledger audit

- Bounded retry: **3 attempts max** per write, exponential backoff
  (1s → 2s → 4s), no jitter-free hammering; after the 3rd failure the unit
  is parked as `blocked` with the last error recorded — never retried
  unboundedly in a sync run.
- Every attempt (including skips and failures) appends a ledger event:
  `sync.attempt { key, direction, attempt, hash, result }`.
- Ledger events are the audit trail for this mapping; the sync is not
  considered complete until every unit has a terminal ledger event:
  `sync.applied`, `sync.skipped`, or `sync.failed` (with `blocked` status).
- No secret values, tokens, or full issue bodies are written to the ledger;
  keys are referenced by name only.

## 7. Critique clarifications (n6)

Baselines (`.planning/audit/substrates-databases-inventory.md`,
`audit/FINAL-REPORT.md`): corpus **21 rows** (21 active / 0 tombstoned,
manifest v21, `programming-desk` only), freshness lag **~559k s**
(559784 s vs 86400 s, `degraded`), dry-run reconcile **432 orphans + 35 adds**
(operator-gated, not run).

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| 1 | 5 substrate resources | **CONFIRMED** — Hindsight 0.9.1, DragonflyDB v2.1.0, GreptimeDB 1.1.4, TimescaleDB PG 16.15 + ext 2.32.0, LightRAG v1.5.7, all `RUNNING_HEALTHY` on loopback | `audit/FINAL-REPORT.md` §1; `substrates-databases-inventory.md` §1 |
| 2 | TEI embeddings | **CONFIRMED (extra, outside the 5)** — `ok`, BAAI/bge-small-en-v1.5, ~2 ms, loopback 8080 | inventory §1; FINAL-REPORT §2b |
| 3 | 15 projects | **CONFIRMED — overall PARTIALLY** | `markdown-verification-15.md` (below) |
| 4 | Notion / Linear surfaces | **UNVERIFIED** — env holds `NOTION_TASK_GRAPH_DS` + `LINEAR_API_KEY` in `/etc/substrate`; team/project keys unverified; local spec only, **no sync authorised** | FINAL-REPORT §4–5 (`UNKNOWN_BLOCKED`) |
| 5 | Non-Notion DB schemas | **CONFIRMED** — Timescale (graph/memory/governance), Greptime (events/ledger, 180d), Dragonfly (cache, TTL brief 300s / search 600s / graph 60s), LightRAG PGTableGraphStorage, Hindsight banks (`sub-<surface>`) | inventory §2 |

**15 projects** (`.planning/audit/markdown-verification-15.md`, overall
**PARTIALLY** — all 15 `completed` in dry-run, but only `programming-desk`
present in the live corpus manifest, 21 rows):

`agent-realm`, `agent-substrate`, `agent-swarm`, `auctioning`,
`autonogrammer`, `claude-ultrathink`, `ClippyOS`, `desklanes`,
`hypergrok`, `motion-playbook`, `programming-desk`, `purpleteam`,
`spectrumwebco-marketing`, `token-optimisation`, `trading-desk`.

12 `ingested-current` (docs > 0 with samples); 3 `ingested-empty`
(`desklanes`, `token-optimisation`, `trading-desk` — completed, 0 docs,
not graphed). Dry-run evidence does **not** equal live corpus content
for 14 of 15 repos — the same caution applies to any future Notion/Linear
sync claim until live rows are observed.

## 8. BLOCKED — Wave 3 sync gate

**BLOCKED.** No Wave 3 sync (create, update, or backlink) may run until
the user confirms all three of:

1. **Notion DB ID** — the exact Task Graph database behind
   `NOTION_TASK_GRAPH_DS` (the env var name alone does not confirm the
   target database, its property schema, or write permission).
2. **Linear team/key** — the exact Linear team and project key(s) the
   `LINEAR_API_KEY` in `/etc/substrate` may write to (credential presence
   ≠ authorisation).
3. **Mapping approval** — explicit approval of §1–§6 of this spec
   (composite keys, field/status mapping, sha256 idempotency, 3-retry,
   ledger audit, bidirectional links).

Until then this document is a local spec only: no Linear or Notion
create/update calls, no credential use beyond reading env var names.
The 5 resources and non-Notion DB schemas are confirmed enough to design
against, but they do not unblock the sync — the Notion/Linear surface
confirmation is the missing gate.
