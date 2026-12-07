# Runbook: KB ingestion runs (KB Module Programme, Wave 2)

How an operator runs a knowledge-base ingestion for one of the programme's projects —
claude-ultrathink, agent-substrate, agent-swarm, agent-realm, token-optimisation, OmpOS — and
proves it worked. The corpus driver's own mechanics (scan, plan, ingest, tombstones, the CLI)
live in `docs/runbooks/corpus-ingest.md`; this runbook is the operational layer around a run:
pre-flight, backpressure, the two post-ingest gates, and the run report. Read both before a run.

A run is not done when the ingest command exits. It is done when the extraction audit and the
recall suites have both run green and the four-category report sums exactly. Anything less is a
partial run, reported as one.

## Pre-flight (all must hold before anything is sent)

1. **Disk headroom.** `df -h /` on the host. A bulk run writes the LightRAG stores, the embedding
   cache and the manifest; the Wave 1 forensic found the root disk at 100% with ~3 GB free, which
   is not headroom. Floor: **10 GB free** before a project run; if the floor does not hold, stop
   and surface it — do not "make room" by deleting anything outside the run's own scratch.
2. **TEI healthy, restart baseline recorded.** The embedding container's limit is **640 MiB**;
   it OOM-looped at 256 MiB in an earlier era (1,551 restarts) and has been stable since the raise.
   Record the current restart count and memory use (`docker ps` / `docker stats`) in the run
   notes. The run's stop rule compares against this baseline.
3. **Bridge healthy.** The extraction LLM is the Muse-CLI bridge (two workers). If its circuit
   breaker is open (subscription exhausted), it serves **empty extractions** that the plane graphs
   silently — the exact failure the extraction contract exists to catch. Check the bridge answers
   a real extraction before a run; if it is degraded, **do not start**: wait for recovery rather
   than ingesting a corpus the audit will have to quarantine wholesale.
4. **Pipeline idle.** LightRAG's pipeline must not be busy with someone else's work
   (`GET /documents/pipeline_status`). Two bulk writers at once starve the bridge queue and push
   extractions and queries into its timeouts.
5. **Plan read.** Run the driver's plan first (see `corpus-ingest.md`) and read it: the counts
   (add / change / tombstone / unchanged) are the run's expected shape. A plan that tombstones
   more than it adds is a stop-and-ask, not a run.

## Run discipline

- **One project at a time.** The bridge extracts with two workers; parallel project runs do not
  finish sooner, they finish worse (queue timeouts read as extraction failures).
- **Backpressure against TEI.** Embeddings are the other narrow bridge: TEI at 640 MiB with the
  bge-small model. Keep batches at the driver's defaults; after each batch, re-check the TEI
  restart count and memory. **Stop rule: if the TEI restart count rises during a run, stop.**
  Let the container settle, confirm it is answering, then resume (below) — documents already
  recorded are not resent.
- **Watch the bridge, not just the plane.** A batch that "succeeds" while the bridge's breaker is
  open has produced empty extractions. If bridge errors appear mid-run, stop; the audit will
  quarantine what was degraded, and those documents are re-extracted after the bridge recovers,
  not accepted.
- **Checkpointing is the manifest.** Every recorded document is a checkpoint: its row holds the
  content hash (`sha256`), so a resumed run sends only what is not recorded or has changed.
  There is no separate checkpoint file to manage, and no state to hand-edit — never edit
  `corpus_documents` by hand to "fix" a run.

## Stop and resume

Stopping is safe at any moment (stop the CLI; the server can keep running). Resume by running the
same ingest again: unchanged documents answer `unchanged` and are not resent, failed items are
retried, and only those are sent (the driver's semantics, `corpus-ingest.md` § Stop and resume).
After any interrupted run, the post-ingest gates below are run for the whole project, not only
for the resumed tail — the audit and the suites are project-level instruments.

## Post-ingest gates (both mandatory, in this order)

### 1. The extraction audit

```
bun packages/mcp-server/src/corpus/extraction-audit-run.ts --limit 10000
```

Probes every active manifest row through the plane's query path and writes each row's yield
verdict: `verified`, or `quarantined` with its reason (`empty-extraction` / `degraded-extraction`).
Exits non-zero when anything was quarantined or could not be probed. Quarantined rows stay in the
corpus, labelled and counted in `corpus status` (`quarantined`) — they are never deleted by the
audit. **Retry:** after the underlying cause is fixed (bridge recovered, document re-extracted),
re-running the audit clears a row back to `verified` when its extraction is really there.

### 2. The recall suites

```
bun packages/mcp-server/src/corpus/recall-suites-run.ts --project <project>
```

Ground-truth questions per project; exits 0 only when every probe's retrieved context carries
its terms with no sentinel present. The suites are sabotage-tested to fail against an empty
corpus and against a blanked extraction, so a green run is evidence, not ceremony. A red suite
after a green ingest means the documents are in the plane but not retrievable as knowledge —
that is a failed run, and it is reported as one.

## The run report (four categories, exact sum)

Every run ends with this report, and the four numbers must sum exactly to the manifest rows in
the run's scope (the project's active rows at report time). If they do not sum, the report is
wrong, not the arithmetic.

| Category | Counted from |
| --- | --- |
| **attempted** | the manifest rows in scope (project's active rows) |
| **succeeded** | rows the audit marked `verified` in this run's audit pass |
| **quarantined** | rows the audit marked `quarantined` (by reason: empty / degraded) |
| **failed** | rows the audit could not probe (`unknown`) plus ingest items that ended `failed` or `refused` and never landed |

`attempted = succeeded + quarantined + failed` — with ingest-refused/failed items that never
became manifest rows counted in `failed` and named in the report text (they are the one part of
`attempted` not visible in the manifest, so the report lists them by path and reason). The recall
suite result is reported beside the table, per project: PASS, or the failing probe ids.

## Failure playbook

- **TEI restart count rises mid-run** → stop; check container memory and the host's disk; resume
  only when TEI is stable and answering. Documents recorded before the stop are not resent.
- **Bridge breaker open / extractions degraded** → stop; do not push more documents through a
  degraded extractor. When the bridge recovers, re-run the audit; quarantined rows clear as
  their re-extraction lands.
- **Quarantine count is large** → read the reasons before retrying: `degraded-extraction` points
  at the bridge; `empty-extraction` spread evenly points at the plane or the documents;
  `empty-extraction` on one document points at that document.
- **Recall suite red, audit green** → the graph holds the entities but the query path cannot
  surface them: check the graph-query budget (`SUBSTRATE_LIGHTRAG_QUERY_TIMEOUT_MS`) and the
  plane's breaker state before re-ingesting anything.
- **Disk floor breached mid-run** → stop; surface it. Never prune Docker volumes or another
  project's data to finish a run.

## Never in a run

- No service restarts or redeploys (substrate-mcp, LightRAG, TEI, the bridge): those are
  separately gated operator actions, not run steps.
- No `corpus_ingest` from a Muse session: the tool carries destructive tombstones and is not
  admitted there; ingestion runs through the admitted paths only.
- No deleting quarantined rows or sentinel-bearing graph nodes to make a report green: their
  disposition is an operator decision, taken with the counts in front of them.
