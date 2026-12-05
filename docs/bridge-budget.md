# Bridge budget (D6)

The extraction cache, the daily soft ceiling, and the declared bulk-indexing
windows for the agent-substrate bridge (graph `ut-3b4dd33125-d8843859`, task
`n4` SPE-43988, bridge/budget mechanisms). The implementation is
`packages/mcp-server/src/bridge-budget.ts` (pure, injected: no service, no
clock) with its suite in `bridge-budget.test.ts`.

## Values to set daily

| Value | Who sets it | Mechanism |
|---|---|---|
| **Daily ceiling** (extractions per day) | Operator, from the SPEC answer (q3: **Low cap, anytime**) | Operator-set via the inventory-ceiling references in `token-inventory.ts`: a non-negative integer; **`0` = unbounded**. Negative, fractional or `NaN` ceilings refuse with `InvalidCeilingError`. The nightly canary audits this list the way it audits token rotation. |
| **Declaring windows** (bulk hours) | Operator, declarative | An injected array of `{ startHour, endHour }` (start inclusive, end exclusive; `startHour > endHour` wraps past midnight). **Bulk REJECTS outside declared windows; interactive always admits.** |
| **Counters** (extractions/day, cache hits/day, queue depth, breaker state) | The caller owns them; the budget never fabricates them | Injected `BudgetCounters`; a day with no record reads `0` extractions and a `null` (no-data) hit rate. |

Soft-ceiling semantics: when `extractions(day) >= ceiling` and the ceiling is
not `0`, **indexing pauses** (`indexingPaused: true`). Live queries are
unaffected: `liveQueryAdmitted()` is always `true` — a separate boolean, so a
paused indexer never takes the query path down with it.

## How the pieces fit

- **Extraction cache** — key `substrate:v1:extract:<sha256(modelPin + "\n" + chunkDigest)>`.
  The model pin is inside the digest, so a pin change invalidates the previous
  generation by construction: old entries are unreachable, never served as
  current truth (cache-never-truth; a miss returns `null` and the caller
  re-extracts). This mirrors the GET/cache mission discipline in
  [embedding-fabric](embedding-fabric.md#the-cache): the cache plane caches,
  the caller holds truth.
- **Fabric status row** — `budgetRow(snapshot)` in `fabric/status.ts` returns
  `{ name: "bridge-budget", extractionsToday, hitRate, breakerState,
  queueDepth, paused, withinWindow }`. It is deliberately **not** a ninth row
  of `buildFabricStatus`: `fabric/status.test.ts` pins exactly eight
  resources and the counts over them, so the additive row is merged by the
  caller into the status payload (e.g. `{ ...status, budget: budgetRow(snap) }`)
  and the existing eight-row shape is untouched.
- **Panel** — `renderBudgetPanel(state, snapshot?)` renders six labelled lines
  (extractions today, hit rate, breaker, queue depth, ceiling state, window
  state). Callers own the state semantics.

## States

| State | Meaning | Panel |
|---|---|---|
| `loading` | Counters not read yet | Each line: `<label>: loading` — no numbers |
| `empty` | Counters read, but no records (e.g. first day, no extractions yet) | Each line: `<label>: no data` — hit rate is `no data`, never a fabricated `0` |
| `error` | Counters failed to read (stale or failing source) | Each line: `<label>: error` (first line carries the caller's bounded reason when supplied) — no fabricated numbers |
| `success` | Counters read and current | Six labelled lines with the snapshot values; `ceiling state` reads `open (ceiling N)`, `paused at ceiling N`, or `unbounded`; `window state` reads `in window` or `outside window` |

Ceiling, window and breaker states inside a success panel: `open` /
`paused at ceiling N` / `unbounded`; `in window` / `outside window`;
`closed` / `half-open` / `open` / `off`.

## First budget week

Record the date of the first budget week export here when the D5 catch-up week
serves as it: **TBD — D5 catch-up week (to confirm at export).**

## Neighbours

- Cache-plane GET/cache discipline: [embedding-fabric](embedding-fabric.md).
- Brief shed budget values (T10): `brief-budget.ts` (`GATEWAY_TIMEOUT_MS`,
  gateway-ceiling clamping) — a different budget for a different door; this
  page does not borrow its numbers.
- T10 shed budget values: `brief-budget.ts`.
