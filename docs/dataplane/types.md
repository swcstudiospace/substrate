# Types

`mcp/` is `packages/mcp-server/src/`. **In code** means the type exists at base `04655e66` or in this milestone’s pilot code, which lands in its own pull requests: substrate #652, swcstudiospace/ultrathink#696 and swcstudiospace/swarm#268. **Design** means it is proposed here and no code defines it yet.

## Identifiers

| Identifier | Form | Minted by | Source |
|---|---|---|---|
| Event id | `evt_<uuid>`, or derived from an idempotency key | server | `mcp/event.ts` |
| Event hash, `prev` | sha256 hex over canonical JSON of every other field; chain is per session | server | `mcp/event.ts` |
| `session_id` | harness session; unit of the hash chain and of one context window | harness | `mcp/types.ts` |
| `graph_id`, `node_id` | task graph and node | `graph_register` | `mcp/types.ts` |
| `lease_id`, `lease_epoch` | fencing token; the epoch only rises | server | `mcp/lease.ts`, `mcp/index-store.ts` |
| `call_id` | one tool call as the harness names it, at most 200 characters | harness | `mcp/dataplane/contracts.ts` |
| `receipt_id` | `tcr_` + 32 hex of sha256(surface, session, call), NUL separated | server | `mcp/dataplane/contracts.ts` |
| Bank name | `<prefix><surface>`, `<prefix>repo-<owner>--<name>`, `<prefix>topic-<slug>`; at most 63 | operator or surface | `mcp/memory-banks.ts` |
| Document id | `subj_` + 32 hex of sha256(scope, kind, subject), else the idempotency key | retain path | `mcp/memory-retain.ts` |

## Canonical envelope (in code)

Everything recorded as history uses `SubstrateEvent` (`mcp/types.ts`):

```ts
interface SubstrateEvent {
  id; ts; surface; actor: "agent" | "human"; kind: EventKind; summary;
  session_id; graph_id; node_id; linear_identifier; step; repo; branch;   // nullable
  payload: Record<string, unknown>;
  action?; outcome?; item?; phase_id?; parent_node_id?; trace_id?; span_id?;
  hash: string; prev: string | null;
}
```

`EventKind` is closed (`session.start`, `prompt`, `claim`, `tool.call`, `file.edit`, `shell`, `commit`, `pr`, `handoff`, `session.end`, `note`, `warning`). New meanings ride in `payload.action`. v2 adds no kind and no second envelope.

## Tool-call receipts (in code, pilot)

`mcp/dataplane/contracts.ts`. A harness reports a capture; the server stamps identity and ledger position.

```ts
interface ToolCallCapture {
  call_id: string; tool: string;
  outcome: "ok" | "error" | "denied" | "cancelled";
  started_at: string; duration_ms: number;
  args_digest: string;      // sha256 of canonical JSON of the arguments
  args_keys: string[];      // names only, at most 64
  result_digest?: string;
  summary?: string;         // one redacted line, at most 1000
}
interface ToolCallReceipt extends ToolCallCapture {
  v: 1; receipt_id: string;
  member: "ultrathink" | "substrate" | "swarm" | "realm" | "core" | null;
  surface: string; session_id: string;
  repo: string | null; graph_id: string | null; node_id: string | null;
  event_id: string; event_hash: string;
}
```

The capture is the payload of a `tool.call` event whose `payload.action` is `tool.receipt`. Arguments and results never leave the host. `member` comes from the tool-name prefix; a harness’s own tool has `null`.

**Design (hypertable):** one row per receipt, partitioned by time. A unique index there must include the time column, so deduplication is on `(receipt_id, started_at)`; a retried capture carries the same pair.

"Receipt" already names other things, which stay distinct: landing evidence (`mcp/gpc/evidence.ts`), governed-forget receipts (`mcp/governed-forget.ts`), room wake receipts (`mcp/room-wake.ts`) and steering message receipts (`mcp/steering-messaging.ts`). Use `ToolCallReceipt` in full.

## Memory and banks (in code)

`MemoryEntry` (`mcp/types.ts`): kinds `decision`, `fact`, `warning`, `handoff`, `todo`; scope classes `graph`, `repo`, `global`, `agent`, `person`; trust `agent-claimed`, `human-confirmed`, `verified-by-test`; identity for conflicts is `(scope, kind, subject)`.

```ts
// mcp/memory-banks.ts
interface MemoryBank { bank; kind: "surface" | "repo" | "topic"; repo; mission; readers: string[]; created_by; created_at }
interface MemoryBankEdge {
  from_bank; to_bank;
  kind: "derives_from" | "depends_on" | "same_repo" | "same_topic" | "supersedes" | "informs";
  weight: number; evidence_ref; created_by; by_operator: boolean; created_at;
}
```

A v2 hierarchy node is a `MemoryBank` of kind `topic`; its level is read from the name (`topic-ct2-continuum`, `topic-ct2-area-<area>`, `topic-ct2-<leaf>`). No schema change.

## Context items (Design)

```ts
type ContextPriority = "pinned" | "steering" | "recall" | "recent";  // assembly order
interface ContextItem {
  surface: string; session_id: string;
  priority: ContextPriority;
  text: string;                 // redacted
  tokens: number;               // counted once, at append
  source_event: string | null;  // where the text came from
  at: string;
}
```

## Actor snapshots (Design)

```ts
interface ActorSnapshot {
  actor_id: string;          // for example "task:<graph>:<node>"
  machine: string;
  machine_version: string;   // a snapshot restores only into its own version
  snapshot: unknown;         // XState getPersistedSnapshot()
  seq: number;               // per actor, strictly rising
  cause_event: string | null;
  at: string;
}
```

Each transition is appended to a hypertable. A current snapshot, if stored, is a plain table updated by compare-and-swap on `seq`.

## Delta thread types (in code)

Delta owns thread and message bodies (`mcp/delta-rooms.ts`). Substrate keeps projections without the words.

| Delta type | Shape | Maps to |
|---|---|---|
| Room thread | external id `room:<graph>`, private | `graph_id`; `RoomThreads.room` |
| Inbox thread | `agent:<graph>:<surface>`, child of the room | `graph_id` and `surface`; `RoomThreads.inbox` |
| Message | `RoomMessage {from, text, id, sent_at, author?, instruction?}` | ledger note `RoomDelivery {action: "room.message", graph_id, thread_id, message_id, from, to, sent_at}` (`mcp/room-record.ts`): no body, length or digest |
| Huddle | `Huddle`, `state: active, held, landed` (`mcp/huddle.ts`) | ledger chain `huddle:<graph>`; closing summary becomes a memory `fact` |
| Wake | `WakeReceipt` (`mcp/room-wake.ts`) | wordless steering notice |
| Connector binding | `cp_connector_binding {binding_id, connector, source, external_id, thread_id, state}` (`infra/spacetime-control-plane`) | operator-managed link from an external thread |

The SpacetimeDB board mirrors huddles with `open` or `closed` only and does keep message text; it is a mirror, not a Delta type.

## Steering: three vocabularies (in code)

| Model | States or verbs | Source |
|---|---|---|
| Live-session inbox (the authority) | `pause`, `redirect`, `annotate`; `queued` then `acknowledged` | `mcp/planning/steering.ts` |
| Loop directive | `issued, delivered, acknowledged, applied, expired` | `mcp/loop-steering.ts` |
| Control plane | `pause, resume, redirect, note, kill`; `queued, applied, expired, rejected` | `infra/spacetime-control-plane` |

v2 does not add a fourth. Any reconciliation belongs to phase 162 or 163 and is not decided here.
