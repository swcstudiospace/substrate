# Phase 157: Hindsight three-level memory banks

Milestone v1.23 Continuum data plane v2. Wave 2. Run scope: pilot; code in substrate #652.

## Goal

Generation ct2: one top bank, five area banks and twenty-one leaf banks, fed by tool receipts and accepted memory writes, recalled through typed edges.

## Context

Live topology mode is shadow and the registry of topic banks and edges is empty. Most governed writes never reach Hindsight because the forward refuses a request without source_event. Legacy banks stay untouched; nothing is deleted.

## Contracts

### Names and tree

```ts
// <HINDSIGHT_BANK_PREFIX>topic-ct2-<key>   (existing topic bank kind, no schema change)
const AREAS = {
  cognition:     ["ultrathink", "core", "plans", "research"],
  orchestration: ["swarm", "continuums", "steering", "handoffs", "threads"],
  execution:     ["substrate", "realm", "tools", "ledger"],
  learning:      ["skills", "lessons-learnt", "teachable-moments", "decisions", "warnings"],
  knowledge:     ["docs", "observability", "facts"],
} as const;  // top: continuum; areas: area-<name>; 21 leaves + 5 areas + 1 top = 27
```

### Edges (memory_bank_edges, kind informs)

```ts
leaf -> area      weight 1
leaf -> continuum weight 0.5
area -> continuum weight 1
sub-<surface> -> lessons-learnt | decisions | tools | continuum   // operator edges
// recall follows edges one hop, at most 4 neighbour banks
```

## Requirements and acceptance

### CDP-157-01: Deterministic bank tree

Build the 27 bank specs and their edges from one table, names at most 63 characters.

- Given prefix sub-, When the tree is built, Then it has 27 unique names starting sub-topic-ct2-
- Given the edge list, When checked, Then every leaf has exactly one area parent

```ts
treeBankName(prefix, key) // <prefix>topic-ct2-<key>
BANK_TREE: readonly TreeNode[]
hierarchyEdges(prefix): TreeEdge[]; surfaceEdges(prefix, surfaces): TreeEdge[]
treeProblems(nodes, prefix): string[]
```

### CDP-157-02: Idempotent registration

Create banks and register topology additively; only an operator may register topic banks.

- Given a registered tree, When registration runs again, Then no row is added or changed
- Given a non-operator principal, When registration is attempted, Then it is refused

```bash
memory_bank_link { from_bank, to_bank, kind: "informs", weight, evidence_ref }
```

### CDP-157-03: Routing of receipts, writes and events

Route each source to its leaf banks, promote governed memory entries to the area bank and continuum, and carry source_event.

- Given a receipt from mcp__realm__exec, When routed, Then targets are realm and tools
- Given an accepted write of kind handoff, When routed, Then target is handoffs

```ts
tool receipt -> member leaf (if any) + tools
decision -> decisions; warning -> warnings; handoff -> handoffs; todo -> plans; fact -> facts
subject lessons:*   -> lessons-learnt
subject teachable:* -> teachable-moments; research:* -> research; docs:* -> docs   // replaces the kind's leaf
memory entry        -> leaf + area-<area> + continuum (same document_id)
ledger warning      -> also observability
steering.* -> steering; room.* | huddle.* -> threads
loop.transition | gpc.* -> continuums; anchor -> ledger; skills -> skills
```

### CDP-157-04: Redacted, bounded, never blocking retain

Deterministic document id, redaction before content leaves the authoritative store, bounded queue with counted drops.

- Given the same source_event twice, When retained, Then one document exists per bank
- Given Hindsight is down, When a write is accepted, Then the write succeeds and the retain is queued or counted as dropped

```ts
ct2_ + (receipt id for a captured call | event id for other events | the memory write retain document id)
// per bank one queue entry is keyed <bank>/<document_id>; a replay replaces the same document
```

### CDP-157-05: Shadow then enforce

Flag off by default; shadow counts what would be retained without sending.

- Given shadow mode, When receipts arrive, Then counters rise and no Hindsight request is made
- Given off, When anything happens, Then behaviour is unchanged

```bash
SUBSTRATE_BANK_TREE=off|shadow|enforce   # default off
```

### CDP-157-06: Lessons and unsourced writes reach their banks

The forward uses the source_event recorded on the entry, so a gate-filled session source is not lost.

- Given a lesson write whose source_event the gate filled, When forwarded, Then it is retained and not refused as retain.unsourced

```ts
const sourceEvent = entry.source_event ?? request.source_event;
```

## Dependencies

phase 156

## Operator-gated steps

- Deploy with SUBSTRATE_BANK_TREE=shadow, review counters, then enforce
- Register topic banks and edges as operator on the live host
- Promote HINDSIGHT_BANK_TOPOLOGY from shadow to enforce for recall to follow edges

## Related Plane issues

- SUBSTRATE-290 (populate memory_banks and edges)
- SUBSTRATE-294 (ultrathink bank in recall fan-out)
- SUBSTRATE-298 (session_id on memory writes)
- SUBSTRATE-333 (bank topology shadow to enforce)

## Out of scope

- Deleting or migrating legacy banks
- New Hindsight bank kinds

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
