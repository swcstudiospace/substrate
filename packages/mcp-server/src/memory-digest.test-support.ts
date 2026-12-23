import type { MemoryEntry } from "./types.ts";

/** A memory entry fixture: only the fields a digest reads vary. */
export const DEFAULT_ROW: MemoryEntry = {
	id: "m1",
	scope: "repo:acme/app",
	kind: "decision",
	text: "quote versions in every conflict reply",
	writer: "hermes",
	actor: "agent",
	trust: "agent-claimed",
	ttl: "permanent",
	created: "2026-12-19T11:59:00.000Z",
	version: 1,
	entry_hash: "h",
	needs_reverification: false,
} as MemoryEntry;

export function entry(over: Partial<MemoryEntry> = {}): MemoryEntry {
	return { ...DEFAULT_ROW, ...over };
}
