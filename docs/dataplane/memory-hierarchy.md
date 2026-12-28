# Memory hierarchy

Decision: [ADR 0033](../adr/0033-continuum-dataplane-v2.md), points 4 to 6. The topology it builds on is `mcp/memory-banks.ts` (`mcp/` is `packages/mcp-server/src/`).

## Today

- A governed write reaches Hindsight bank `<prefix><writer>` only when accepted, verified as persisted and carrying a `source_event` (`mcp/service.ts`, `mcp/memory-retain.ts`). Swarm and claude-mem writes carry none and are refused.
- By code reading, a `lesson:` write gets a `source_event` filled on the entry while the forward reads the request, so it would still be refused (`mcp/memory-write.ts`, `mcp/memory-retain.ts`). Not exercised.
- Repo and topic banks exist as registry rows and edges only; nothing retains into them. The last recorded live registry was empty.

## Banks of generation `ct2`

Full name: `<HINDSIGHT_BANK_PREFIX>topic-ct2-<key>`, for example `sub-topic-ct2-ultrathink`.

| Level | Keys |
|---|---|
| Top (1) | `continuum` |
| Areas (5) | `area-cognition`, `area-orchestration`, `area-execution`, `area-learning`, `area-knowledge` |
| Leaves (21) | see the diagram |

```mermaid
flowchart BT
  subgraph L0[leaves: cognition]
    ultrathink; core; plans; research
  end
  subgraph L1[leaves: orchestration]
    swarm; continuums; steering; handoffs; threads
  end
  subgraph L2[leaves: execution]
    substrate; realm; tools; ledger
  end
  subgraph L3[leaves: learning]
    skills; lessons-learnt; teachable-moments; decisions; warnings
  end
  subgraph L4[leaves: knowledge]
    docs; observability; facts
  end
  L0 --> A0[area-cognition]
  L1 --> A1[area-orchestration]
  L2 --> A2[area-execution]
  L3 --> A3[area-learning]
  L4 --> A4[area-knowledge]
  A0 --> C[continuum]
  A1 --> C
  A2 --> C
  A3 --> C
  A4 --> C
```

## Edges

All are kind `informs`, written by an operator.

| From | To | Weight |
|---|---|---|
| each leaf | its area | 1 |
| each leaf | `continuum` (not drawn above) | 0.5 |
| each area | `continuum` | 1 |
| each configured surface bank `sub-<surface>` | `lessons-learnt`, `decisions`, `tools`, `continuum` | operator edges |

Legacy banks are not renamed, moved or deleted.

## Routing

An item goes to every matching row. Nothing else is routed automatically.

| Source | Leaf bank |
|---|---|
| Tool receipt | the member leaf (`ultrathink`, `substrate`, `swarm`, `realm`, `core`) if the tool has a member, and always `tools` |
| Accepted memory write, kind `decision` / `warning` / `handoff` / `todo` / `fact` | `decisions` / `warnings` / `handoffs` / `plans` / `facts`, plus that leaf's area bank and `continuum` |
| Subject `lessons:*` / `teachable:*` / `research:*` / `docs:*` (replaces the kind's leaf) | `lessons-learnt` / `teachable-moments` / `research` / `docs`, plus area and `continuum` |
| Events `steering.*` | `steering` |
| Events `room.*`, `huddle.*` | `threads` |
| Events `loop.transition`, `gpc.*` | `continuums` |
| Anchor events | `ledger` |
| Skill events | `skills` |

Ledger events of kind `warning` also go to `observability`. Tool receipts and ledger events stay in leaf banks; only governed memory entries are promoted upward, under the same document id, so a replay replaces each copy.

Every retain carries a `source_event` and a deterministic document id, so a retry replaces rather than duplicates. Content is redacted first. Delivery uses a bounded queue with counted drops and never blocks or fails the request that caused it. With the flag off, nothing is routed.

## Recall

- Under `HINDSIGHT_BANK_TOPOLOGY=enforce`, a recall of a bank also reads the targets of its outgoing edges, one hop, at most 4 neighbour banks, and only where the target lists the caller as a reader. The live setting is `shadow`, so neighbours are not read today.
- A surface bank therefore reads at most `lessons-learnt`, `decisions`, `tools` and `continuum`.
- One hop means edges are not chained: a leaf recall reaches its area and `continuum` directly.
- Edges widen reads; they do not copy content. Area banks and `continuum` are filled by promoting governed memory entries at retain time, not by a roll-up job.
