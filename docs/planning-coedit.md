# Concurrent planning-doc co-editing (F18)

Substrate 40, SPE-51532. Several agents edit one planning document through the fabric without overwriting each other. Off by default; no Postgres migration.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_PLANNING_COEDIT` | off | `on` enables `planning_section_write` and `planning_section_read`; off answers `planning-coedit-disabled` and nothing is written or read. |

## Model

A document is a set of sections. Each section is one memory `fact` at a scope the caller chooses (`repo:<name>`, `graph:<id>`, `agent:<surface>`), with the subject `planning-doc:<doc>#<section>`. Document and section ids are lower-case letters, digits, dots, underscores and hyphens, up to 64 characters. A section holds at most 4000 characters (the memory gate's cap): over it is refused, never silently cut.

This is compare-and-set on a section, not a CRDT. Two agents editing different sections never conflict. Two editing the same section are serialised by its version.

## Tools

- `planning_section_read { scope, doc, section? }`: with `section`, the current text, version, writer and time (the version to name when writing); without it, the document's sections with version, writer and size, at most the newest 100, with `truncated: true` when the document holds more. A listing reads at most 10 index pages; a document whose rows are mostly hidden (expired, malformed) may list fewer sections, and then also says `truncated: true`. Both forms serve what a memory read serves: a `graph:` scope only while the graph is registered, and an `agent:` scope's rows not at all.
- `planning_section_write { scope, doc, section, text, expected_version?, idempotency_key? }`: omit `expected_version` for the first write of a section. A stale or missing expectation is a 409 `planning-conflict` (`version.stale` or `version.required`) that returns `current` (`version`, `text`, `writer`, `entry_id`) to a caller that may also read the scope: merge and retry, never overwrite. A caller that may write the scope but not read it gets the conflict without `current`.

Errors: `planning-coedit-disabled` (503, the flag is off), `planning-coedit-unauthenticated` (401), `planning-coedit-invalid` (400), `planning-coedit-unavailable` (503, no index), a memory-scope refusal (403), `not-found` (404, no such section), `planning-conflict` (409), `planning-denied` (403, the memory gate refused the write), `planning-quarantined` (422, the memory gate parked the write for review), `planning-unverified` (503, the write was accepted but its read-back did not confirm it: read the section before retrying), and `planning-write-failed` (500, the memory gate returned an outcome the route does not handle: read the section before retrying).

## Rides the memory gate

The write goes through the ordinary memory write gate: RBAC, F14 scope grants, redaction, receipts and the teachable trail all apply. The `versioned` conflict strategy (the one a `decision` uses) is opted in for the `planning-doc:` subject prefix by this path only (`versionedSubjects` in the gate's deps), so a plain fact written with the same subject elsewhere is unchanged. The fabric is the source of truth: nothing is written back to a checkout's `.planning` files.
