# N3 — Provenance, freshness & trace designs (planning only)

Scope: designs for provenance / freshness / drift trace work. No code changes in this doc.
Node: SPE-41239 n3 · Notion `427bc1a0c7ae81ceaa77ed005b130206`.
Constraints honored throughout: fail-open reads, fail-closed writes,
redaction allowlist (ids / counts / checksums / enums only — never content),
no second reconciler, no dashboard fork (reuse `GET /metrics` gauges, `GET /slo`, `GET /healthz`, existing brief headers).

Anchors read (shapes only): `packages/mcp-server/src/corpus/ingest.ts`
(`ingestLock`, `REFUSAL_REASONS`, `GATE_REASONS`, `chunkByLimit`, three-phase
`runIngest`), `packages/mcp-server/src/recall-snapshot.ts` (`RecallSnapshot`,
`parseRecallSnapshot`, `snapshotState`, `recallSection`, `RECALL_TITLE_PREFIX`,
`FUTURE_SKEW_MS`, `withRecallEnvelope` / `recallEnvelopeKey` precedent),
`packages/mcp-server/src/brief.ts` (`composeBriefSections`, `BRIEF_SOURCES`,
fail-open `start()`/`failOpen()`), `packages/mcp-server/src/service.ts`
(brief fast path, `X-Substrate-Brief*`, `structuredContent`, `not_modified`),
`packages/mcp-server/src/mcp.ts` (`memory_brief`, `memory_recall`, `docs_search`
tools), `packages/mcp-server/src/corpus/store.ts` (`ManifestRow`,
`RecordedDocument`), `packages/mcp-server/src/corpus/anchor.ts`,
`packages/mcp-server/src/reconcile.ts` (sole ordering/dedup owner),
`packages/mcp-server/src/docs-freshness.ts` (existing freshness gauges),
`docs/observability.md` (instruments, brief headers, SLOs),
`docs/redaction.md` (shared `redact()` only), `docs/data-planes.md`
(recall-in-brief), `.substrate/BRIEF.md` (current brief surface).

---

## (a) P1 — Tolerant provenance header reader

**Problem.** Ingested docs may carry a provenance header (or not, for legacy
rows). The read path must accept both without ever blocking a read.

**Header fields (all optional on read):**

| Field | Type | Notes |
|---|---|---|
| `runtimeId` | opaque id string, ≤64 chars | allowlist-safe (id) |
| `seq` | safe integer ≥ 0 | allowlist-safe (count) |
| `checksum` | hex string (sha256 of canonical bytes) | allowlist-safe (checksum) |
| `generated-at` | ISO-8601 instant | compared against reader clock |
| `correlation-id` | opaque id string, ≤64 chars | traces ingest → brief; id only |

**Reader verdicts (enum, allowlist-safe):** `verified` · `legacy-unverified` ·
reason codes: `missing-header` · `malformed-field` (names field, never value) ·
`future-dated` (generated-at beyond `FUTURE_SKEW_MS`-style skew bound, cf.
`recall-snapshot.ts:145-146` precedent) · `checksum-mismatch`.

**Rules.**

- Missing header → `legacy-unverified` + `missing-header`. Never an error.
- Malformed field → that field ignored, verdict carries `malformed-field:<name>`.
  Never throws; total function like `parseRecallSnapshot`
  (`recall-snapshot.ts:224-228`).
- Future-dated → `legacy-unverified` + `future-dated`, same as the recall
  snapshot future rule (`snapshotState` → cold).
- Reader lives next to `redact.ts` ownership model: one parser module, no
  second copy; `redact-lock.test.ts`-style single-source discipline.

**Files it will touch.**

- New: `packages/mcp-server/src/corpus/provenance-header.ts` (parser + verdict
  enum; pure, no I/O).
- New tests: `packages/mcp-server/src/corpus/provenance-header.test.ts`.
- Callers (later phases, not this design): `corpus/ingest.ts`
  (`prepareDocument`, fail-closed write keeps refusing on secret/shape as today),
  `corpus/store.ts` (`ManifestRow` gains nullable provenance columns — additive
  only).

**Fail-open / fail-closed.** Reads: fail-open (verdict degrades, content still
serves). Writes: fail-closed unchanged (`REFUSAL_REASONS` / `GATE_REASONS`
closed vocabularies untouched).

---

## (b) Per-file provenance sidecar fields + recall-inline carry

**Problem.** Provenance must travel with the file and surface in recall without
a new plane.

**Sidecar (per `(repo, path)`, stored alongside manifest — not in doc text):**

```ts
interface FileProvenance {
  runtimeId: string | null;
  seq: number | null;
  checksum: string | null;      // hex, of canonical bytes at ingest
  generatedAt: string | null;   // ISO instant, as written
  correlationId: string | null;
  verdict: "verified" | "legacy-unverified";
  reason: string | null;        // closed reason-code enum from (a), never free text
}
```

- All-null row = legacy file, reads as `legacy-unverified/missing-header`.
- Sidecar holds ids/counts/checksums/enums only — redaction allowlist holds by
  construction; no doc text, subjects, or bodies copied in.

**Recall-inline carry.** When `recallSection` (`recall-snapshot.ts:310-328`)
renders hits, each line already carries bank + age. Provenance appends only a
compact tag from the sidecar, e.g.
`[prov runtimeId:seq:short-checksum:verdict]` (ids truncated like
`MAX_GRAPH_LABEL_CHARS` precedent, `recall-snapshot.ts:134-137`).
No new section, no new cache class: the existing `recall-snapshot` entry gains
an optional parallel `prov: (FileProvenance | null)[]` aligned to lines;
absent = old entry, still renders (tolerant read, cf. `stripBadRecallEnvelope`).

**Files it will touch.**

- `packages/mcp-server/src/corpus/store.ts` — additive nullable columns +
  `FileProvenance` type; `rowsForRepos`/`rowFor` return it.
- `packages/mcp-server/src/corpus/ingest.ts` — `recordOutcome` writes sidecar
  from the (a) reader verdict, in the same row write (no extra phase).
- `packages/mcp-server/src/recall-snapshot.ts` — `RecallLine` gains optional
  `prov` tag; `recallSection` renders it; `parseRecallSnapshot` tolerates
  absence.
- `packages/mcp-server/src/brief.ts` — no logic change; recall section carries
  the tags through `composeBriefSections` as today.

**Fail-open / fail-closed.** Sidecar read failure → tag omitted, line stays.
Ingest write of sidecar rides the existing fail-closed row write; a sidecar
encode failure fails the document exactly as any record failure does today.

---

## (c) Recompute-and-compare drift check (prefix-only findings, no reconciler)

**Problem.** Detect plane-vs-manifest drift at read time without building a
second ordering, dedup, or repair loop. `reconcile.ts` stays the sole
ordering/dedup/replay owner (wave-3 sole-fabric rule, `reconcile.ts:15-17`).

**Check (read-time, bounded, total):**

1. Recompute `sha256` over canonical bytes of a sampled/paged active row set
   (reuse `ActiveRows`/`ActiveLeaves` paging in `corpus/store.ts`; never full
   scan — page limit + existing `LIMIT` discipline).
2. Compare recomputed digest vs `ManifestRow.sha256` vs plane `documentId`
   presence.
3. Emit **prefix-only findings**: `{ repo, path-prefix, kind: mismatch-kind,
   count }` — a path *prefix* (first 1–2 segments) plus a count, never full
   paths at scale, never content. Prefix + count + enum are allowlist-safe.

**Finding kinds (closed enum):** `digest-mismatch` · `plane-missing` ·
`manifest-missing` · `superseded-stale`.

**Feeding the brief surface.** Findings travel as a brief section (see (e)),
composed from an injected read exactly like the recall read in
`brief.ts:313-315` (`boundedRecall` pattern: own cap, failure = omitted
section). The check never writes, never repairs, never reorders — repair stays
with `reconcile-read.ts` / `reconcile-repair.ts` inputs.

**Files it will touch.**

- New: `packages/mcp-server/src/corpus/drift-check.ts` (pure compare over
  injected rows + digests; total, never throws).
- `packages/mcp-server/src/corpus/store.ts` — paged active-row read already
  exists; only a bounded sampler wrapper if needed.
- `packages/mcp-server/src/service.ts` — brief handler injects the drift read
  (same seam as the recall read), own cap, fail-open.
- `packages/mcp-server/src/brief.ts` — new `drift` section renderer only.

**Explicit non-goals.** No new envelope/doc-id scheme (recall envelope
`withRecallEnvelope` and reconcile `RECONCILE_RUN_DOC_ID` are the only ones);
no new refusal vocabulary; no background loop.

---

## (d) P2 — Lag metrics on existing surfaces + SLO proposal + brief header + stale label/withhold

**Metrics (existing surfaces only — no dashboard fork).**

- Reuse gauge pattern of `docs-freshness.ts:38-39`
  (`GAUGE_FRESHNESS_SECONDS`, `GAUGE_TRIGGER_LAG_SECONDS`, served on
  `GET /metrics` under `gauges`, not OTLP — `docs/observability.md:73-74`).
- Add: `substrate.docs.provenance_lag_seconds` (gauge, `dataset` attr): age of
  newest sidecar-stamped ingest per dataset; `null` until a stamped row exists
  (same null-until-read rule as the corpus SLO row,
  `docs/observability.md:≈1022`).
- Add: `substrate.docs.drift_open` (gauge, `dataset` attr): count from the (c)
  check's last run; `null` when never run. No new label keys beyond `dataset`.

**SLO proposal (judged on `GET /slo`, same shape as the corpus row).**

| Objective | Statement | Default threshold |
|---|---|---|
| `docs.provenance_lag` | `provenance_lag_seconds` ≤ limit | `SUBSTRATE_DOCS_SLO_PROVENANCE_LAG_S` (default 3600) |
| `docs.drift` | `drift_open` = 0 | breach when > 0 for > N polls (suggest 3) |

Row is `unconfigured` while the dataset has no stamped row; a reading of `null`
is never a breach (follows the golden-recall/ingest-rate null rule). Breach
detail names `source: corpus.slo: breached provenance_lag[,drift]`.

**Brief header format.** Extend the existing header contract
(`docs/observability.md:208-215`, `service.ts` `X-Substrate-Brief*`), no new
door:

- `X-Substrate-Brief-Provenance: fresh | stale | unknown` — `unknown` when no
  stamped row yet; never blocks.
- `X-Substrate-Brief-Drift: none | <count> | unknown` — count only.
- MCP `memory_brief` `structuredContent` gains the same two fields next to
  `etag/state/failed_sources/snapshot_at` (uplift-3 N7 contract); REST and MCP
  stay identical.

**Stale label / withhold semantics.**

- `stale`: `provenance_lag_seconds` past the SLO limit, or drift count > 0 →
  brief sections carrying provenance/drift tags append `(stale)`; headers say
  `stale`/count. Text still serves (fail-open read).
- `withhold`: only the *tag* is withheld, never the underlying line: if a
  sidecar or drift payload fails to decode, the recall/doc line renders without
  its `[prov …]` tag rather than being dropped — same discipline as
  `stripBadRecallEnvelope` (corrupt envelope reads as absent, never as error).
- Fail-closed writes unaffected: ingest refusals still refuse whole.

**Files it will touch.**

- `packages/mcp-server/src/docs-freshness.ts` — two new gauge computations +
  row judges (same file, no new module).
- `packages/mcp-server/src/config.ts:674` — two new `SUBSTRATE_DOCS_SLO_*` env
  entries (bounded numbers, documented defaults).
- `packages/mcp-server/src/service.ts` — two headers + `structuredContent`
  fields; `/slo` corpus-row extension.
- `packages/mcp-server/src/brief.ts` — `(stale)` label rendering.
- `docs/observability.md` — SLO table + header table rows (docs follow code).

---

## (e) P7 — Id passthrough + documented follow queries + always-present brief drift section

**Id passthrough.** `correlation-id` (from (a)) flows unmodified through
ingest → manifest/sidecar → recall tag → brief header surface. Rules:

- Opaque string, ≤64 chars; validated by shape only (length/charset), never
  dereferenced or joined against.
- Redaction: id-class, always safe to log/emit (cf. `boundValue` digest-suffix
  discipline, `docs/observability.md:115-117` — if over cap, prefix + digest,
  never truncate-into-collision).
- Files: `corpus/ingest.ts` (accept + store), `corpus/store.ts` (column),
  `recall-snapshot.ts` (carry), `service.ts`/`brief.ts` (surface). No other
  module may mint or rewrite it.

**Documented follow queries (runbook entries, no new endpoints).**
Against existing surfaces only:

1. `GET /metrics` gauges `substrate.docs.provenance_lag_seconds{dataset}` —
   confirm lag reading and dataset attribution.
2. `GET /slo` corpus/provenance row — breach vs `unconfigured` vs `null`.
3. `GET /corpus/anchor?root=HEX64` (`corpus/anchor.ts`) — root anchoring for a
   drifted version, using the sidecar checksum as the leaf hint.
4. `memory_recall` on the owning bank + `recallEnvelopeKey`
   (`recall-snapshot.ts:541-544`) — is a stale recall line a replay
   (`isRecallReplay`) or genuinely late (`isLateRecallSnapshot`)?

**Always-present brief drift section.** A `drift` section renders in every
full brief (even when empty), after recall, before the empty check in
`composeBriefSections` (`brief.ts:416-436` region):

- With findings: `- Drift: <count> prefix-level finding(s) (<kinds>; worst
  prefix <p>)` — prefix + kinds + count only.
- Without findings / never run: `- Drift: none observed (checked <iso> | not
  yet checked)` — the parenthetical keeps "absent" distinguishable from "clean".
- Compact profile: folds to a count line (same `unlisted`-count discipline as
  nodes, `brief.ts:343-347`); never drops silently.
- Fail-open: check throws/times out → section reads `not yet checked`, headers
  `unknown`; brief still 200 / `complete|degraded` as today.

**Files it will touch.**

- `packages/mcp-server/src/brief.ts` — always-present section + compact fold.
- `packages/mcp-server/src/recall-snapshot.ts` — correlation-id carry field
  (optional, tolerated absent).
- `packages/mcp-server/src/service.ts` — pass-through wiring only.
- `docs/data-planes.md` — recall-in-brief § gains drift subsection; runbook
  queries documented there (docs follow code).

---

## Cross-cutting invariants (all five designs)

1. One parser (a), one sidecar shape (b), one comparer (c) — no second
   reconciler, no second redactor (`docs/redaction.md` lock respected; new code
   imports shared `redact`, never defines patterns).
2. Reads fail open (omit tag/section, label `stale`/`unknown`); writes fail
   closed (existing refusal vocabularies only).
3. Emitted values limited to ids / counts / checksums / enums / ISO instants;
   path detail capped at prefixes; no content, subjects, or bodies in any new
   field.
4. No new doors: metrics via `GET /metrics` gauges, objectives via `GET /slo`,
   health via `GET /healthz`, text via the existing brief + `memory_brief`
   `structuredContent`. No dashboard fork.
