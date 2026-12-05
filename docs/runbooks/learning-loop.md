# Runbook — the learning loop: session → lesson → governance → registry → brief

| | |
| --- | --- |
| Scope | `packages/mcp-server/src/loop-learning.ts` (pure lineage + effect computation, T7). No live call, no store, no network: every input is injected. |
| Companion | The graph task (T9/T10 hardening wave, branch `feat/t7-t10-harden`) owns the graph side of the same loop; this module traces the lesson lineage the graph feeds and measures what the briefs consumed. |
| Locks | q4 isolated-only (no live store impact); Surrogate line never printed (references by name/path only); signer policy/memo-only unchanged; flag registry conventions followed. |

## What it is

Every taught line traces a full chain:

1. **source sessions** — the session the miner mined the lesson from
   (the miner's pending-skill records, session ids; the teachable fixture's
   `sess-p29-teachable`).
2. **lesson** — a governed `fact` with subject `teachable:<slug>` written
   through `memory_write` (`packages/mcp-server/src/teachable.ts`).
3. **governance review record** — the memory-governance gate's verdict
   (`accepted` / `quarantined` / `denied`, `packages/mcp-server/src/memory-write.ts`);
   only an accepted, `verified_persisted` write carries a reviewable record.
4. **registry/memory promotion** — the skills registry row
   (`packages/mcp-server/src/skills/registry.ts`: `proposed → approved →
   retired`) or the memory promotion that makes the lesson citable.
5. **brief citation** — the lesson ids the brief consumed. The brief writer
   renders them from the injected recall pack (`RecallPack.lessons`,
   `packages/mcp-server/src/loop-recall.ts`, rendered by
   `packages/mcp-server/src/brief-loop-recall.ts`).

`traceLessonLineage(lesson, events)` walks the chain and returns the full
`LessonLineage`, or `null` when a link is missing. A lesson with no lineage
**cannot promote**: `checkPromotionLineage` returns a typed refusal
(`code: "unbroken-lineage-required"`) naming the broken link, and
`requirePromotionLineage` throws `LineagePromotionError` with the same two
fields. Effect is measured per milestone from injected inputs only:
`lessonEffect(lessons, graphs)` returns consumed-per-brief and recurrence of
taught failure modes, and `renderEffectReport` renders those numbers.

## Contradiction handling

On contradiction — a taught failure mode recurred despite the lesson, or a
teachable moment refutes it — `detectSupersession(lesson, outcome)` files
**exactly one** review item (`lessonId` + `evidence` + `suggest: "review"`).
It never auto-demotes, retires or edits the lesson. A human still decides.

## Worked examples (the fixtures in `loop-learning.test.ts`)

### A — lineage resolves end to end

```ts
const LESSON = {
  id: "teachable:retry-budget",
  text: "cap retries at three before paging the human",
  session_id: "sess-p29-teachable",
  graph_id: "ut-teach",
};
const FULL_CHAIN = [
  { step: "source-session",    ref: "sess-p29-teachable", prev: null },
  { step: "lesson",            ref: "teachable:retry-budget", prev: "sess-p29-teachable" },
  { step: "governance-review", ref: "review:mem_1", prev: "teachable:retry-budget" },
  { step: "registry-promotion",ref: "skill:retry-budget@3", prev: "review:mem_1" },
  { step: "brief-citation",    ref: "brief:ut-teach/N2", prev: "skill:retry-budget@3" },
];
traceLessonLineage(LESSON, FULL_CHAIN);
// { lessonId: "teachable:retry-budget", sessionId: "sess-p29-teachable",
//   reviewId: "review:mem_1", promotionId: "skill:retry-budget@3",
//   citationId: "brief:ut-teach/N2" }
```

Removing any link resolves to `null`; the promotion check names the broken
link instead (a reviewed but uncited lesson refuses with
`brokenLink: "brief-citation"`; an orphan lesson with no events refuses with
`brokenLink: "lesson"`).

### B — contradiction files exactly one review item

```ts
detectSupersession(LESSON, {
  type: "failure-recurrence",
  evidence: "graph ut-t9: retries ran to seven before paging",
  failureMode: "skipped-retry-budget",
});
// [{ lessonId: "teachable:retry-budget",
//    evidence: "graph ut-t9: retries ran to seven before paging",
//    suggest: "review",
//    reason: "failure mode recurred despite the lesson (skipped-retry-budget)" }]
```

No contradiction (`{ type: "none" }`) files no item.

### C — effect report

`renderEffectReport` over two injected graphs renders:

```
# Learning-loop effect
Briefs: 2, lessons consumed: 3, recurrences: 3
## Consumed per brief
- brief:ut-teach/N2 (ut-teach): teachable:retry-budget, teachable:paging-policy
- brief:ut-t9/N1 (ut-t9): teachable:retry-budget
## Recurrence of taught failure modes
- skipped-retry-budget: 2
- skipped-review: 1
```

Consumed ids outside the taught set are ignored, so an untaught id cannot
inflate the count; a cold start (no lessons, no graphs) renders zero counts.

## Procedure (operator)

1. **Add a link.** When a new stage starts producing a chain link, append
   its `LineageEvent` (`step`, `ref`, `prev` = the previous link's ref)
   to the events passed to `traceLessonLineage` / `checkPromotionLineage`.
   Never invent a ref: it must name the record the stage actually emitted.
2. **Check a promotion.** Before recording a registry/memory promotion,
   call `checkPromotionLineage(lesson, events)`. Refused = not promoted;
   the `brokenLink` says which stage must supply its record first.
3. **File contradictions.** On recurrence or refutation, call
   `detectSupersession` and route the single review item to the human
   reviewer queue (the memory review table / skills review). Do not demote
   the lesson programmatically.
4. **Measure per milestone.** Fold the milestone's graphs into
   `lessonEffect` and paste `renderEffectReport` into the milestone summary:
   lessons consumed per brief, recurrence of taught failure modes.

## Untouched

Token/brief files (other lanes own them), schema/migrations, the signer,
the flag registry, and every live store. This runbook describes repo-only,
injected-input computation; no live store or live service is touched.
