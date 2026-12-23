# Semantic phase retrieval (F37)

Substrate 40, SPE-51555. Past phases found by meaning, so a proven phase is reused instead of reinvented. Read-only; off by default; no Postgres migration, no new store or index.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_PHASE_RETRIEVAL` | off | `on` enables `phase_find`. Off answers `phase-retrieval-disabled` and runs no search. |

## What a past phase is

A past phase has no record of its own in the fabric: graph nodes and loop transitions hold ids and states, no text. What carries a phase's substance is what programmes leave behind: **promoted blackboard entries** (F2: subject `bb:<programme>:<subject>`, or, for a subject-less one, the footer `[from blackboard graph:<programme>, entry …]`) and **planning-doc sections** (F18: subject `planning-doc:<doc>#<section>`). `phase_find` returns those.

## `phase_find { query, programme?, repo?, scope?, limit? }`

It runs the ordinary memory search (the index's lexical leg and the plane's semantic leg) and keeps the results that are phase artefacts, as cards: `programme`, `programme_from`, `phase`, `subject`, `kind`, `scope`, `repo`, `ref`, a redacted `snippet` (600 characters), `score`, `writer`, `created`, `expired` and `corroborated`. Entries come first in the search's order, then recalled hits; a repeat is dropped; `programme` filters; `limit` is 1-20 (default 8).

## Access is the search's, never a label

Every gate the memory search applies applies here: F14 scope grants (a governed scope the caller holds no grant for is not searched into, and naming one is a 403), repository scoping, `agent:` visibility, and the grant filter on entries and recalled hits. Programme and phase labels are **descriptive only**: a writer controls its own subject and footer text, so a label is never evidence that a board was closed out or that a programme owns an entry. `corroborated` says only that the writer is the registered owner of `graph:<programme>`.

## Not in this unit

Corpus phase documents (`.planning/phases/*` ingested through the corpus/LightRAG plane) are not searched: that leg needs a per-citation repository filter that does not exist yet (the docs search refuses scoped callers wholesale for that reason). Close-out content only exists if Core calls `blackboard_close` before a programme's graph goes terminal (`docs/blackboards.md`).
