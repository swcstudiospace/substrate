# Projection contract (frozen, Wave A)

Linked issue: SPE-41827.

Verified against `origin/main` code. This file freezes the read shapes only;
it changes no emitter, writer, or reader.

## 1. Provenance classes and per-node fields

Header parse: `parseProjectionHeader` in
`packages/mcp-server/src/corpus/ingest.ts`.

- Verdicts on the wire: `PROVENANCE_VERDICTS = ["verified",
  "legacy-unverified"]`. `verified` needs a well-formed, present-tense,
  matching header; anything else (missing header, malformed field,
  future-dated, checksum mismatch, unreadable header) is
  `legacy-unverified` and still ingests (fail-open).
- Closed reason codes: `PROVENANCE_REASONS = ["missing-header",
  "malformed-field", "future-dated", "checksum-mismatch",
  "unreadable-header"]`; `malformed-field` always carries `:<field>` naming
  the field (`runtimeId`, `seq`, `checksum`, `generated-at`,
  `correlation-id`), never its value.
- Header wire format (first body line only):
  `<!-- substrate:projection runtimeId="..." seq="..." checksum="..."
  generated-at="..." correlation-id="..." -->`. All five fields optional on
  read; unknown attributes ignored. `checksum` is the SHA-256 hex of the
  canonical bytes (body minus header line and its break);
  `canonicalProjectionBody` and the parse share one split so both hash the
  same bytes.

Recall-inline class (`FileProvenanceClass` in
`packages/mcp-server/src/index-store.ts`): `"verified" | "legacy" |
"drifted"`. `legacy-unverified` on the wire persists as `legacy` in the
store. Writers: ingest stores `verified`/`legacy` at write; only a drift
transition stores `drifted`.

Sidecar (migration step 53 `corpus_documents_provenance_sidecar` in
`packages/mcp-server/src/index-store.ts`): two nullable columns only,
`prov_generated_at timestamptz` and `prov_class text` with
`check (prov_class is null or prov_class in ('verified', 'legacy',
'drifted'))`. `sha256`, `manifest_seq`, `ingested_at` already carry the
checksum, sequence, and ingested-at, so they are reused, not duplicated. A
row written before step 53 reads as `legacy`, never `verified`. Additive
and idempotent.

Per-node recall shape (`toFileProvenance`, same file; no second lookup):

| Field | Source |
| --- | --- |
| `checksum` | row `sha256`, else null |
| `seq` | row `manifest_seq` (non-negative safe integer, truncated), else null |
| `generated-at` | `prov_generated_at` as ISO instant, else null |
| `ingested-at` | `ingested_at`, falling back to `updated_at`, else null |
| `class` | stored `prov_class` when in the closed list, else `legacy` (the reader never upgrades to `verified` on its own) |

## 2. Drift finding schema

Kernel: `packages/mcp-server/src/corpus/drift.ts`; wiring:
`projectionDriftFindings` in `packages/mcp-server/src/corpus/ingest.ts`.

```ts
interface DriftFinding { ids: { repo: string; path: string }; field: DriftField; expectedPrefix: string; actualPrefix: string; }
```

- Closed dimension set: `DRIFT_FIELDS = ["checksum", "transition-seq"]`.
  A new comparison dimension is a contract change. Kernel order is fixed:
  `checksum` before `transition-seq`.
- Prefixes: at most 12 characters (`CHECKSUM_PREFIX_LENGTH = 12`,
  `checksumPrefix`); a full SHA-256 hex digest never leaves the kernel.
  Sequence dimensions contribute the decimal counter form only.
- Headerless files (no claim and no sequence) are never judged and carry no
  findings. Fail-open: a drifted file still ingests; a clean re-ingest
  clears the drifted mark. Only drifted files are graphed; clean files leave
  no entry (`driftedFiles`, `driftStatusOf`, `driftedFilesFor`, cap
  `DRIFT_GRAPH_MAX_FILES = 5000`).

## 3. Ingest lag

Source: `packages/observability/src/ingest-lag.ts` (`IngestLagTracker`,
`readIngestLag`).

- Per-project lag: `now` minus `generated-at` of the newest *unreflected*
  projection change (a change noted with a `generated-at` newer than
  anything ingest has reflected for that project). Read from Phase 92
  provenance instants; never re-derived from checksums, sequences, or the
  store.
- End-to-end file-change-to-graph latency: `ingested-at` minus
  `generated-at` of one reflected change, recorded on the latency histogram
  whose edge is the SLO (`INGEST_LATENCY_BUCKETS_MS` includes
  `INGEST_P95_SLO_MS = 5 min`; p95 objective decided at or below its own
  edge). `project` is a configured repo name, never a caller-minted id.
- Read shape:

```ts
interface IngestLagReading { lagMs: number | null; asOf: string | null; degraded: boolean; }
```

`lagMs` null means nothing waiting (or unknown project); `asOf` is the
newest unreflected `generated-at` as written, else null; `degraded` is the
stale label (true once lag reaches `INGEST_STALE_MS = 15 min`). Standalone
reader: `readIngestLag(tracker, project, nowMs)`. Null = unknown,
fail-open: unknown projects, bad clocks, and any internal fault read
`{ lagMs: null, asOf: null, degraded: false }`; nothing here ever throws,
and a stale reading never refuses an answer (withhold default off).

## 4. Brief header, drift lines, trace chain

Sources: `freshnessHeaderLines` and `chainBriefTrace` in
`packages/mcp-server/src/brief.ts`; `formatDriftSnapshot` in
`packages/mcp-server/src/drift-snapshot.ts`.

- Freshness header (Phase 93, opt-in via `BriefOptions.freshness`; absent =
  byte-identical text). Read through the lag-read contract
  (`FreshnessReader`: `(project, nowMs) => FreshnessReading`); a throwing or
  misshapen reader fails open to `unknown`. Fixed lines in order:
  `generated-at: <ISO>` (brief compose time), `graph-as-of: <asOf |
  unknown>`, `ingest-lag-ms: <ms | unknown>`, plus one human line
  (`Freshness: no unreflected changes…` / `… STALE — …` / `… within
  budget …`). Coarse age buckets so adjacent composes print the same text.
- Drift snapshot (Phase 98, opt-in via `BriefOptions.drift`; all-unknown =
  section omitted). Exactly `MAX_DRIFT_SNAPSHOT_LINES = 5` lines in order:
  `drift-journal: <depth/cap | unknown>`,
  `drift-unsynced: <n | unknown>`,
  `drift-last-sync: <age ago (as of ISO) | unknown>`,
  `drift-ledger: <behind | current | unknown>`, plus one human line
  (`Drift: none detected …` / `Drift: <concerns>.` / `Drift: unknown …`).
  Every probe is sync-cheap and shape-checked; any fault degrades that
  signal to `unknown` (null), never to a consistency claim.
- Trace chain: `trace_id` matches `BRIEF_TRACE_ID_RE =
  /^tr_[0-9a-z]{26}$/` (`tr_` + 26 base-36 chars), minted fresh per answer
  from randomness, never derived from the text. `past_trace_ids` carries
  the caller's linkage sanitised (well-formed ids only, order kept,
  de-duplicated, `last_trace_id` appended) and trimmed to the last
  `MAX_BRIEF_TRACE_PAST = 5`. No linkage offered (or none well-formed) is a
  fresh chain: new id, empty past.

## 5. Correlation id

Projection header `correlation-id` (`PROJECTION_ID_PATTERN =
/^[A-Za-z0-9._:/-]{1,64}$/` in `packages/mcp-server/src/corpus/ingest.ts`):
an opaque string, at most 64 characters, shape-validated only. No semantics,
no issuer, no ordering, no uniqueness beyond the shape test; a bad shape
degrades the header to `legacy-unverified` (`malformed-field:correlation-id`)
and the document still ingests.

TBD: any richer format or lifecycle is pending the claude-ultrathink Phase-4
spec. This file invents no format.

Distinct per-bind id: the swarm `graph_bind` binding
(`CORRELATION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/` in
`packages/mcp-server/src/service.ts`; contract in
`docs/swarm-correlation.md`) is a different field on a different path: 1..200
characters of `[A-Za-z0-9._:-]`, one swarm `correlation_id` bound to exactly
one Graph ID (atomic insert-or-get; `created`/`existing`/`unbound`). Do not
conflate the two patterns.

## 6. The five-layer loop trace (FSM Program SB-5, F4)

Sources: `packages/mcp-server/src/loop-trace.ts` (assembly), wired as the
`graph_trace` / `graph_node_trace` read tools in
`packages/mcp-server/src/mcp.ts`, beside the graph queries of §1–§2.

- Layers are Swarm X10's taxonomy (`swarm/loop_trace.py`), one trace
  concept across the stack: `ultrathink`, `swarm`, `workbook`, `realm`,
  `pstack`, in that canonical order. Classification is by ledger payload
  shape: an F1 contract event (`kind: "transition"` with a string
  `table`) belongs to the layer its table's prefix names, except
  `swarm.workbook`, which is the workbook layer; a substrate envelope
  transition (`payload.action: "loop.transition"`) is the ultrathink
  layer, or pstack when a state carries the `pstack:` prefix the
  loop-pstack mapper preserves. An F1 table with any other prefix is
  **unclassified**: counted, and named by table in the answer — never
  forced into a layer.
- Ordering is the ledger stream position (`ledger_pos`). An entry also
  carries its native `seq` with its `seq_space` (`envelope` or
  `f1:<table>`): the two seq spaces are never merged into one numbering.
- A layer with no transition entries for the node (or graph) reads
  `marker-only` or `absent`, with a reason — never a synthesised entry.
  Today's known marker case: Swarm's tee (`substrate_tee.py`) does not
  carry F1 fields into the substrate payload, so a tee'd transition
  evidences the swarm layer without detail until the tee carries them.
- Every answer carries the drift section of §2 (the same computation
  the graph queries use), the row window (`returned` / `cap` /
  `cap_reached` — the fetch is capped and says so), and a `latency`
  block: the measured assembly time against the brief budget
  (`DEFAULT_GRAPH_BRIEF_BUDGET_MS`). The measured p95 for the pure
  assembly is recorded in the SB-5 phase VERIFICATION, not asserted
  here.
- Redaction follows the note below: ids, states, phases, tables,
  counters and instants only.

## 7. The cross-project graph corpus (FSM Program SB-7)

Sources: `packages/mcp-server/src/loop-corpus.ts` (read model), wired
as the `corpus_graphs` / `corpus_similar` / `corpus_history` /
`corpus_rollups` read tools in `packages/mcp-server/src/mcp.ts`, with
the rollup query (`corpus-rollups`) in
`packages/mcp-server/src/loop-board.ts`.

- The corpus is a read model over the one index namespace
  (`graph_index` + `graph_nodes` + `graph_edges`, ADR 0004): no new
  store, no migration. Every project's graphs were always in one
  namespace; the corpus is the surface that treats them as one —
  structure computed, matches served, the project named on every row
  and answer.
- The project is the graph's repo. A graph with no repo reads project
  `unattributed` — never guessed, never silently merged into another
  project's counts. List surfaces accept a project filter and honour
  it exactly.
- Waves are levelled from the stored edges by the frontier adapter's
  convention (§1's `toFrontierGraph` is the authority on stored edge
  meaning): a `blocks` edge flips, every other non-`loopback` kind
  reads as `depends` (`from` waits on `to`), and `loopback` edges
  never level. A node's wave is its longest dependency chain,
  computed by bounded relaxation, so a depends cycle converges to
  its longest acyclic reading instead of looping.
- Similarity is UT-2's rule, verbatim — the corpus does not invent a
  second semantics for its known consumer. The wave signature is the
  wave widths comma-joined (`"1,3,2"`); distance is the summed
  absolute per-wave width difference; a different wave count is a
  different structure, not a far one; `exact` is distance 0, `near`
  is distance ≤ 2. A match names its source project; a cross-project
  match (`same_project: false`) is the template-borrowing feature,
  not a leak.
- History records are served field-for-field in UT-2's
  `GraphHistoryRecord` shape (`graphId`, `repo`, `project`,
  `outcome`, `waves`, `nodeKinds`, `durationsHours`), so a
  `HistorySource` over this surface is a transport, not a
  translation. Two gaps are named in the answer's provenance block
  rather than filled: node kinds were never recorded in the index
  (`nodeKinds` serves `{}`, `node_kinds_recorded: false`), and
  durations exist only where envelope transitions were recorded
  (per node: last − first `wall_ts`, in hours).
- The board's `corpus-rollups` query rolls per-graph frontier/health
  inputs — computed through the loop query path of §1–§2, never a
  second projection semantics — up per project, with a totals row.
  The scan is bounded (200 graphs); `cap_reached`, `refused` and
  `skipped` counters keep a partial scan honest.
- Redaction follows the note below: ids, states, counters and
  instants only.

## 8. Uniform replay (FSM Program SB-8)

Sources: `packages/mcp-server/src/loop-replay-uniform.ts` (the
classifier, the folds, the comparisons), wired as the `graph_replay`
read tool in `packages/mcp-server/src/mcp.ts`; the fold itself is
`packages/mcp-server/src/loop-replay.ts`, unchanged — SB-8 adds
uniformity and a surface, not a second fold.

- A graph's ledger rows carry more than the substrate envelope.
  Replay classifies them into streams and folds every stream through
  the one `replayGraph`: the **envelope stream** (substrate
  `loop.transition` events, extracted by the recorded side's own
  extractor over the envelope-shaped rows), one **F1 stream per
  contract table** (sibling projects' transition events, keyed by
  table), **tee markers**, and everything else, counted as
  `other_rows`. Seq spaces are never merged: the envelope and each
  `f1:<table>` stream number independently.
- The fold starts from the **stored frame**: the index's stored
  graph is the registration frame and the stream is the history
  folded over it, exactly as the projection takes the stored graph
  as its prior. A node the stream never transitions keeps its stored
  state on both sides, so the diff isolates the stream's fidelity.
- The **two truths** are named, never blended. The envelope fold is
  compared against the recorded projection — the production
  computation (`projectWithDrift` + frontier over the same events),
  drift section included. An F1 stream has no independent projection:
  its truth is the ledger's own latest state per entity, served as
  `truth: "ledger-latest"`. When the ledger's row order and a
  stream's seq order disagree, the diff names it; neither order is
  silently preferred.
- The **verdict vocabulary** is `matches` / `differs` / `partial`,
  per stream and overall. A state or frontier diff is `differs`. Seq
  gaps and refused rows bound a fold to `partial` even when the
  applied prefix happens to agree — agreement over a prefix is not
  agreement end-to-end. A graph with nothing replayable is `partial`,
  never an empty success.
- **Marker honesty:** a tee marker evidences a transition whose F1
  fields were dropped. It is counted and named, never folded —
  folding it would manufacture agreement the evidence does not
  carry — and its presence bounds the overall verdict to `partial`.
- The extractor's refusal counter is read over envelope-shaped rows
  only: an F1 row or a marker is action-less without being a refused
  envelope row, and counting it as one would charge the envelope
  stream for another stream's rows. (A parseable envelope event
  always satisfies the envelope fingerprint, so the restriction
  loses no events.)
- Redaction follows the note below: ids, states, counters and
  instants only.

## 9. The Stack Release Train (FSM Program SB-6, F5)

Sources: `packages/mcp-server/src/loop-train.ts` (intake, the joint
construction, citation serving), wired as the `train_citation` read
tool in `packages/mcp-server/src/mcp.ts`; intake and run-building
are operator-run (`packages/mcp-server/src/train-run.ts`). Tables:
`train_closeouts` + `train_runs` (migration steps 61–62).

- The train format is the contributing project's, verbatim
  (Ultrathink's UT-8, `train-proof.ts`): a closeout record is
  `{ project, milestone, treeHash, ciVerdictHash }` — field names
  exactly as declared there — and the closeout hash is sha256 over
  the record's canonical JSON (keys sorted at every depth, string
  values as literal UTF-8, never `\u`-escaped: an escaping
  canonicaliser computes a different hash for any record whose
  milestone carries a non-ASCII character, and the intake's
  recompute check would refuse it). Intake recomputes the hash and
  refuses a presented hash that does not recompute.
- A closeout is immutable once taken in: the same (project,
  milestone) with the same hash is an idempotent re-intake; with a
  different hash it is refused. A re-shipped milestone is filed
  under a new milestone name, never a rewritten closeout.
- A run joins named closeouts with the hourly root (the latest
  gate-batch root the notary produced for the window, supplied to
  the run builder and validated as a sha256 hash — the run names
  the root it joined). Leaf order is declared: closeout hashes
  sorted by (project, milestone) ascending, the hourly root last;
  a leaf's position is its index in that order.
- The joint tree is the TRAIN convention, not the ledger's: sha256
  over the raw byte concatenation of hash pairs, walked by
  position parity, odd levels duplicating the last leaf, a
  one-leaf tree's root equal to the leaf. It is a different
  instrument from the ledger's RFC 6962 event tree
  (`@substrate/ledger`) and neither is translated into the other —
  citations are built to verify under UT-8's
  `verifyInclusionProof`, and the facade verifies every citation
  with the same walk before serving it.
- A run carries the anchor record that WOULD be submitted via the
  existing anchor path (memo-only, roots only: joint root, run id,
  leaf count) and `submitted: false`. The first real devnet submit
  is the owner's authorization (SPE-45268), filed as an HTIL bus
  item at SB-6's close; nothing in the train signs, submits, or
  reads a key.
- Redaction follows the note below: ids, hashes, states and
  counters only.

## Redaction note

Projection surfaces carry ids, counts, checksums (prefixes only), enums,
and ISO instants only: finding `ids`, `prior`/`observed` sha prefixes and
seq counters, provenance `checksum`/`seq`/`class`/instants, lag
`lagMs`/`asOf`/`degraded`, drift `depth/cap`/`unsynced`/sync instants. Never
content, subjects, bodies, full hashes, full paths beyond the keyed
`(repo, path)` ids, or credential-like values. Drift `malformed-field`
reasons name the field, never its value.
