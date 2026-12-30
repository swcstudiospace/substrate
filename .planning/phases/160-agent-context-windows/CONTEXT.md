# Phase 160: Agent context windows

Milestone v1.23 Continuum data plane v2. Wave 2. Run scope: pilot; code in substrate #652.

## Goal

A bounded, token-budgeted context window per (surface, session), assembled by priority.

## Context

Recall, steering and recent output are injected by separate paths with no shared budget. DragonflyDB is already the cache plane.

## Contracts

### Types and keys

```ts
type ContextClass = "pinned" | "steering" | "recall" | "output";   // priority order
interface ContextEntry {
  class: ContextClass; text: string; tokens: number; at: string; source_event?: string;
}
// stream key: substrate:v1:ctx:<surface>:<session_id>   XADD MAXLEN ~ N, EXPIRE ttl
```

### Assembly

```ts
assemble(entries: readonly ContextEntry[], budgetTokens: number):
  { entries: ContextEntry[]; used: number; dropped: Record<ContextClass, number> }
```

## Requirements and acceptance

### CDP-160-01: Bounded per-session stream

Append with approximate MAXLEN and a TTL.

- Given more appends than MAXLEN, When read, Then the stream stays near the bound
- Given an idle session past its TTL, When read, Then it is empty

```bash
XADD substrate:v1:ctx:claude-code:s1 MAXLEN ~ 500 * entry <json>
```

### CDP-160-02: Priority assembly within a token budget

pinned, then steering, then recall, then recent output; newest first inside output; never over budget.

- Given a budget smaller than all entries, When assembled, Then output is dropped before recall
- Given one entry larger than the budget, When assembled, Then it is skipped and counted

```ts
used <= budgetTokens   // invariant
```

### CDP-160-03: Isolation by surface and session

Only the owning surface may read or write its window.

- Given surface A, When it reads the window of surface B, Then it is refused

```ts
key = (authenticatedSurface, session_id)
```

### CDP-160-04: Feed from receipts and recall

Receipts add one-line summaries; recall and steering add their entries, redacted.

- Given a receipt with a summary, When captured, Then an output entry appears
- Given text containing a secret pattern, When appended, Then it is redacted

```ts
window.append(surface, session, { class: "output", text: redact(summary), tokens, at })
```

### CDP-160-05: Fail-open behind a flag

Off by default; a missing DragonflyDB yields an empty window, not an error.

- Given DragonflyDB is down, When assembly is requested, Then an empty result marked degraded is returned

```bash
SUBSTRATE_CONTEXT_WINDOW=on   # default off
```

## Dependencies

phase 156

## Operator-gated steps

- Enable the flag on the live server

## Out of scope

- Replacing harness-owned context management
- Persisting windows as a record of truth

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
