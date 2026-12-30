import type { MemoryEntry, SubstrateEvent } from "../types.ts";

export function event(over: Partial<SubstrateEvent> = {}): SubstrateEvent {
	return {
		id: "evt_1",
		ts: "2026-12-28T10:00:00.000Z",
		surface: "omp",
		session_id: "s-1",
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: "acme/app",
		branch: null,
		actor: "agent",
		kind: "note",
		summary: "something happened",
		payload: {},
		hash: "a".repeat(64),
		prev: null,
		...over,
	};
}

export function receiptEvent(over: Partial<SubstrateEvent> = {}, capture: Record<string, unknown> = {}): SubstrateEvent {
	return event({
		kind: "tool.call",
		summary: "tool call",
		payload: {
			action: "tool.receipt",
			call_id: "call-1",
			tool: "mcp__substrate__events_query",
			outcome: "ok",
			started_at: "2026-12-28T10:00:00.000Z",
			duration_ms: 12,
			args_digest: "b".repeat(64),
			args_keys: ["limit"],
			...capture,
		},
		...over,
	});
}

export function memoryEntry(over: Partial<MemoryEntry> = {}): MemoryEntry {
	return {
		id: "mem_1",
		scope: "repo:acme/app",
		kind: "decision",
		text: "leases are fenced before handoff",
		writer: "omp",
		actor: "agent",
		trust: "agent-claimed",
		ttl: "permanent",
		created: "2026-12-28T10:00:00.000Z",
		version: 1,
		entry_hash: "c".repeat(64),
		needs_reverification: false,
		...over,
	};
}
