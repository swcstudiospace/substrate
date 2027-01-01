# MF16 exact-read slice — spec for owner decision (XFD-71, Phase 136)

**Status:** PROPOSED — awaiting owner decision. This spec proposes the minimal
Nexus exact-read slice; it does not implement it, and it fabricates no lane
tally, timing, or approval. v1.17 stays unarchived until the owner either
approves the slice below or waives condition 3 in writing (recorded in the
decision record at the bottom of this file).

## Why (the MF16 condition)

The Nexus port (`packages/mcp-server/src/anda/port.ts`) has recall, probe,
observe, revise, forget, attention, maintain and export-digest — but no
**exact read**: no way to fetch one known assertion/document by its stable id
and get its current text back verbatim. MF16's condition 3 (v1.17 archive)
needs that read to verify formed memory exactly, rather than by recall
approximation. Existing evidence: `.planning/phases/114-cognition-wiring/`
decision-record pattern (MF14-CLOSURE.md) and the port's own doc comment
("the contract features consume").

## Proposed minimal slice (one method, nothing more)

Add exactly one method to `NexusPort`, following the port's existing closed
result shape (`{ ok: true, value } | { ok: false, reason }`, never rejects):

```ts
/** Fetch one assertion by its stable id, verbatim. Never rejects. */
exactRead(space: string, assertionId: string): Promise<NexusResult<{ assertionId: string; text: string; concept: string }>>;
```

Plane-side mapping (Anda Brain / Cognitive Nexus KIP surface, implemented in
`planes/anda.ts` only — no feature imports the plane):

- Wire: one `execute_kip`-style read of the single assertion id in the given
  space (the exact KIP/file verb is whatever the deployed nexus already
  exposes for point reads; if it exposes none, the plane answers
  `{ ok: false, reason: "unavailable" }` — never a fabricated hit).
- Id validation: empty/blank `assertionId` or a space the caller may not name
  answers `{ ok: false, reason: "input-refused" }` (existing closed reason).
- Not found answers `{ ok: false, reason: "unavailable" }` — distinct from a
  refusal only by reason, and never an empty-string success.
- No new flag: available wherever the nexus is configured, like `probe`.
- No new space creation, no write path, no export expansion.

Callers: MF16 verification reads only. `memory-recall`/`recall-compose`
provenance (XFD-72/77/80 in this phase) deliberately do **not** depend on it;
exact-read is a verification primitive, not a recall leg.

## Cost / risk

- Smallest possible surface: one read method on one port + one plane mapping.
- Risk contained: read-only, id-keyed, closed reasons; a nexus without a
  point-read verb degrades to `unavailable` and MF16 stays open honestly.
- No data migration: assertion ids already exist (revise/forget key on them).

## Alternatives considered

1. **Waive condition 3** — owner accepts recall/probe evidence as sufficient
   for v1.17 archive. Zero code; recorded below.
2. **Digest/verbatim export** — `exportDigest` exists but returns a whole-space
   digest, not one assertion verbatim; using it for exact reads would leak
   scope beyond the id and is rejected as non-minimal.
3. **Do nothing** — v1.17 archive stays held (today's state).

## Decision record (owner fills; never fabricated here)

- [ ] **Approve the exact-read slice above** — implementation is a follow-up
  phase; MF16 closes when the method lands with tests.
- [ ] **Waive v1.17 condition 3** — archive proceeds on existing evidence.

| Field | Value |
|---|---|
| Decided by | _(owner name/handle)_ |
| Date | _(YYYY-MM-DD)_ |
| Decision | _(approve slice / waive condition 3)_ |
| Rationale | _(one or two sentences)_ |
