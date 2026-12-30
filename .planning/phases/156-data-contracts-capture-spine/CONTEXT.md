# Phase 156: Data contracts and capture spine

Milestone v1.23 Continuum data plane v2. Wave 1. Run scope: pilot; code in substrate #652.

## Goal

One typed contract for tool-call capture, and one server path that turns a capture into a chained, redacted, idempotent receipt.

## Context

Today only Muse, Cursor (content-free), Grok and desktop_run emit tool.call. MCP dispatch records argument keys and a digest on a separate audit chain that never reaches a public chain. EVENT_KINDS is closed, so receipts ride kind tool.call with payload.action tool.receipt.

## Contracts

### Contract (packages/mcp-server/src/dataplane/contracts.ts)

```ts
export const TOOL_RECEIPT_ACTION = "tool.receipt";
export type ToolOutcome = "ok" | "error" | "denied" | "cancelled";
export interface ToolCallCapture {
  call_id: string; tool: string; outcome: ToolOutcome;
  started_at: string; duration_ms: number;
  args_digest: string; args_keys: string[];
  result_digest?: string; summary?: string;
}
export interface ToolCallReceipt extends ToolCallCapture {
  v: 1; receipt_id: string; member: ContinuumMember | null;
  surface: string; session_id: string; repo: string | null;
  graph_id: string | null; node_id: string | null;
  event_id: string; event_hash: string;
}
```

## Requirements and acceptance

### CDP-156-01: Typed, bounded capture contract

Parse untrusted tool.receipt payloads; refuse anything over CAPTURE_LIMITS. Raw arguments and results never leave the host.

- Given a payload with a 201 character call_id, When it is parsed, Then it is refused naming call_id
- Given a valid payload with unknown keys, When it is parsed, Then the unknown keys are dropped

```ts
export type ParsedCapture =
  | { ok: true; value: ToolCallCapture }
  | { ok: false; problem: string };
parseToolCallCapture(payload: Record<string, unknown>): ParsedCapture
```

### CDP-156-02: Deterministic receipt identity

A retried capture of one call names one receipt.

- Given the same surface, session and call id, When captured twice, Then one ledger event and one receipt exist
- Given two surfaces with the same call id, When captured, Then the receipt ids differ

```ts
receiptId(surface, sessionId, callId) // tcr_ + sha256(surface\0session\0call)[0:32]
```

### CDP-156-03: Receipt joins the per-session hash chain

The server stamps identity from the token, appends the event to the GreptimeDB ledger and returns event_id and event_hash.

- Given an authenticated surface, When a capture claims another surface, Then the token surface wins
- Given a stored receipt, When the session chain is verified, Then the receipt event is a link with prev set

```ts
{ kind: "tool.call", actor: "agent", session_id,
  idempotency_key: receiptId(surface, session_id, call_id),
  payload: { action: "tool.receipt", ...capture } }
```

### CDP-156-04: Member attribution and tool name normalisation

Map a tool to ultrathink, substrate, swarm, realm, core or null; a shell command that runs a mounted MCP tool is named after that tool.

- Given tool mcp__ultrathink_plan, When attributed, Then member is ultrathink
- Given tool Bash, When attributed, Then member is null

```ts
memberForTool(tool: string): ContinuumMember | null
normalizeToolName(tool: string, input: unknown): string
```

### CDP-156-05: Flagged and fail-open

SUBSTRATE_TOOL_RECEIPTS is off by default. Capture never blocks or fails the tool call; overflow is counted and dropped.

- Given the flag is off, When a harness posts a receipt, Then behaviour is unchanged
- Given the store is down, When a tool call completes, Then the call result is unaffected and a drop counter increases

```bash
SUBSTRATE_TOOL_RECEIPTS=on   # default off
```

## Dependencies

None; this phase comes first.

## Operator-gated steps

- Deploying a release with SUBSTRATE_TOOL_RECEIPTS=on

## Related Plane issues

- SUBSTRATE-313 (first-class tool.call ledger trail)
- SUBSTRATE-298 (session_id on memory writes)

## Out of scope

- Storing raw arguments or results
- A new event kind or surface

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
