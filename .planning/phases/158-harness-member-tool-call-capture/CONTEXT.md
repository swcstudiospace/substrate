# Phase 158: Harness and member tool-call capture

Milestone v1.23 Continuum data plane v2. Wave 2. Run scope: pilot; code in substrate #652.

## Goal

Every harness and toolkit member reports every tool call through the phase 156 contract.

## Context

No Claude Code, Codex or OMP all-tool capture exists; Swarm MCP logs nothing; Realm audit and Core run logs stay local; Cursor capture carries no tool name.

## Contracts

### Hook output

```ts
interface HookCapture {
  session_id: string;
  capture: ToolCallCapture;   // digests and key names only
}
// POST /events  { kind: "tool.call", payload: { action: "tool.receipt", ...capture } }
```

## Requirements and acceptance

### CDP-158-01: Claude Code and Codex PostToolUse capture

A hook for all tools builds the capture locally and posts it, spooling on failure.

- Given a Bash call, When PostToolUse fires, Then one receipt with args_digest and args_keys and no argument values is posted
- Given the server is unreachable, When the hook runs, Then it exits 0 and spools

```ts
export function captureFromHook(input: {
  tool_name: string; tool_input: unknown; tool_response: unknown;
  tool_use_id: string; session_id: string;
}): ToolCallCapture
```

### CDP-158-02: OMP tool_result capture

Extension capture for main agents and subagents.

- Given a subagent tool result, When captured, Then the receipt carries that session id
- Given an error result, When captured, Then outcome is error

```ts
pi.on("tool_result", (event) => queue.push(captureFromOmp(event)));
```

### CDP-158-03: Cursor, Muse and Grok emit the contract

Replace content-free summaries with the typed capture.

- Given a Cursor postToolUse, When captured, Then the receipt names the tool
- Given a Muse call, When captured, Then call_id equals tool_use_id

```ts
payload: { action: "tool.receipt", call_id, tool, outcome, started_at, duration_ms, args_digest, args_keys }
```

### CDP-158-04: Server-side capture for Substrate MCP and REST calls

The dispatcher that already audits calls also emits a receipt, without double counting a harness receipt.

- Given a memory_write over MCP, When it completes, Then a receipt with member substrate exists
- Given the same call already reported by a harness, When correlated by call id, Then only one receipt is stored

```ts
auditToolCalls(call) // also: receipts.offer(serverCapture(call))
```

### CDP-158-05: Member adapters: Ultrathink, Swarm, Realm, Core

Each member reports tool, outcome, duration and digests at its dispatcher.

- Given a Swarm registry call, When it completes, Then a receipt with member swarm exists
- Given Realm ToolDispatcher.call, When it completes, Then its correlationId is the call_id

```ts
interface ReceiptSink { offer(sessionId: string, capture: ToolCallCapture): void; }  // never throws
```

### CDP-158-06: Operator install and coverage report

Printed hook configuration; a per-surface count of calls captured and dropped.

- Given a surface with no receipts for a day, When the report runs, Then it is listed as uncovered

```sql
SELECT surface, count(*) AS receipts FROM tool_call_receipts WHERE started_at > now() - interval '1 day' GROUP BY surface;
```

## Dependencies

phase 156

## Operator-gated steps

- Install hooks and extensions on each host
- Land sibling-repository adapters in their own pull requests

## Related Plane issues

- SUBSTRATE-313 (tool.call trail)
- SUBSTRATE-298 (session_id)

## Out of scope

- Shipping tool arguments or results
- Capture of tools run outside an instrumented harness

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
