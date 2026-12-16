/**
 * MF21: the read-only receipt verifier. Every read is an injected port over an in-memory receipt store and a fake entry set.
 */
import { describe, expect, test } from "bun:test";
import { contentOf, entryHashFor } from "./memory-record.ts";
import { verifyMemoryReceipt, type ReceiptVerifyPorts } from "./memory-receipt-verify.ts";
import { InMemoryMemoryReceiptStore } from "./memory-receipts-store.ts";
import type { MemoryEntry } from "./types.ts";

const WRITER = "cursor";
const KEY = "key-1";

/** A memory entry whose `entry_hash` is the gate's own hash of its content, so it verifies until its content changes. */
function entryOf(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
	const base = {
		id: "mem_1",
		scope: "global",
		kind: "fact",
		text: "the lease is fenced before handoff",
		writer: WRITER,
		idempotency_key: KEY,
		...overrides,
	} as MemoryEntry;
	return { ...base, entry_hash: entryHashFor(contentOf(base), base.writer).v2 };
}

interface Fixture {
	entries: MemoryEntry[];
	store: InMemoryMemoryReceiptStore;
	/** Ledger writes by dedupe key; a key not listed has the write its entry recorded. */
	writes?: Record<string, { entry_id: string | null; entry_hash: string } | null>;
	canRead?: ReceiptVerifyPorts["canRead"];
}

async function fixtureWith(entry: MemoryEntry, extra: Partial<Fixture> = {}): Promise<Fixture> {
	const store = new InMemoryMemoryReceiptStore({ now: () => "2026-01-01T10:00:00.000Z" });
	await store.insert({ event_hash: entry.entry_hash, bank: WRITER, dedupe_key: KEY, anchor_period: null });
	return { entries: [entry], store, ...extra };
}

/** The ports over a fixture, each read counted, so a test can see which reads happened before a grant decision. */
function counted(fixture: Fixture): { calls: { find: number; findByEventHash: number; writeFor: number; readEntry: number }; ports: ReceiptVerifyPorts } {
	const calls = { find: 0, findByEventHash: 0, writeFor: 0, readEntry: 0 };
	const base = portsOf(fixture);
	const ports: ReceiptVerifyPorts = {
		receipts: {
			find: (bank, key) => {
				calls.find += 1;
				return fixture.store.find(bank, key);
			},
			insert: (receipt) => fixture.store.insert(receipt),
			findByEventHash: (hash) => {
				calls.findByEventHash += 1;
				return fixture.store.findByEventHash(hash);
			},
		},
		writeFor: (key) => {
			calls.writeFor += 1;
			return base.writeFor(key);
		},
		readEntry: (id) => {
			calls.readEntry += 1;
			return base.readEntry(id);
		},
		hindsight: base.hindsight,
		...(fixture.canRead === undefined ? {} : { canRead: fixture.canRead }),
	};
	return { calls, ports };
}

function portsOf(fixture: Fixture): ReceiptVerifyPorts {
	return {
		receipts: fixture.store,
		writeFor: async (dedupeKey) => {
			if (fixture.writes !== undefined && dedupeKey in fixture.writes) return fixture.writes[dedupeKey] ?? null;
			const entry = fixture.entries.find((candidate) => candidate.idempotency_key === dedupeKey);
			return entry === undefined ? null : { entry_id: entry.id, entry_hash: entry.entry_hash };
		},
		readEntry: async (id) => fixture.entries.find((candidate) => candidate.id === id) ?? null,
		hindsight: null,
		...(fixture.canRead === undefined ? {} : { canRead: fixture.canRead }),
	};
}

describe("verifyMemoryReceipt (MF21)", () => {
	test("a receipt whose entry and ledger write still hold verifies, by memory id and by receipt id", async () => {
		const entry = entryOf();
		const ports = portsOf(await fixtureWith(entry));

		const byMemory = await verifyMemoryReceipt({ memory_id: "mem_1" }, ports);
		expect(byMemory).toEqual({
			state: "verified",
			event_hash: entry.entry_hash,
			bank: WRITER,
			dedupe_key: KEY,
			entry_id: "mem_1",
			anchor_period: null,
		});
		expect(await verifyMemoryReceipt({ receipt_id: entry.entry_hash }, ports)).toMatchObject({ state: "verified", entry_id: "mem_1" });
	});

	test("tampered event content fails closed as digest-mismatch on both input forms", async () => {
		const entry = entryOf();
		const tampered = entryOf({ text: "the lease is not fenced" });
		// The stored row keeps the receipt's hash but the text it recomputes from has changed.
		const fixture = await fixtureWith({ ...tampered, entry_hash: entry.entry_hash });
		const ports = portsOf(fixture);

		expect(await verifyMemoryReceipt({ memory_id: "mem_1" }, ports)).toEqual({ state: "failed", reason: "digest-mismatch" });
		expect(await verifyMemoryReceipt({ receipt_id: entry.entry_hash }, ports)).toEqual({ state: "failed", reason: "digest-mismatch" });
	});

	test("an unknown memory id or receipt id is not_found", async () => {
		const ports = portsOf(await fixtureWith(entryOf()));

		expect(await verifyMemoryReceipt({ memory_id: "mem_missing" }, ports)).toEqual({ state: "not_found" });
		expect(await verifyMemoryReceipt({ receipt_id: "f".repeat(64) }, ports)).toEqual({ state: "not_found" });
	});

	test("with no receipt store wired the answer is unavailable, never a fabricated verdict", async () => {
		const answer = await verifyMemoryReceipt({ memory_id: "mem_1" }, undefined);
		expect(answer.state).toBe("unavailable");
	});

	test("a receipt under a bank the writer does not use fails as bank-mismatch", async () => {
		const entry = entryOf();
		const store = new InMemoryMemoryReceiptStore({ now: () => "2026-01-01T10:00:00.000Z" });
		await store.insert({ event_hash: entry.entry_hash, bank: "someone-else", dedupe_key: KEY, anchor_period: null });

		expect(await verifyMemoryReceipt({ receipt_id: entry.entry_hash }, portsOf({ entries: [entry], store }))).toEqual({
			state: "failed",
			reason: "bank-mismatch",
		});
	});

	test("a memory whose ledger write is missing or names another entry fails as chain-broken for a caller who may read it", async () => {
		const entry = entryOf();
		const missing = portsOf(await fixtureWith(entry, { writes: { [KEY]: null } }));
		expect(await verifyMemoryReceipt({ memory_id: "mem_1" }, missing)).toEqual({ state: "failed", reason: "chain-broken" });

		const other = portsOf(await fixtureWith(entry, { writes: { [KEY]: { entry_id: "mem_other", entry_hash: entry.entry_hash } } }));
		expect(await verifyMemoryReceipt({ memory_id: "mem_1" }, other)).toEqual({ state: "failed", reason: "chain-broken" });
	});

	test("a receipt whose ledger write is gone is not_found, not chain-broken, so it reveals nothing to any caller", async () => {
		const entry = entryOf();
		const gone = portsOf(await fixtureWith(entry, { writes: { [KEY]: null } }));
		expect(await verifyMemoryReceipt({ receipt_id: entry.entry_hash }, gone)).toEqual({ state: "not_found" });
	});

	test("an event hash that names two readable receipts is ambiguous and fails closed", async () => {
		const entry = entryOf();
		const twin = entryOf({ id: "mem_2", idempotency_key: "key-2" });
		const fixture = await fixtureWith(entry);
		await fixture.store.insert({ event_hash: entry.entry_hash, bank: WRITER, dedupe_key: "key-2", anchor_period: null });
		fixture.entries.push(twin);

		expect(await verifyMemoryReceipt({ receipt_id: entry.entry_hash }, portsOf(fixture))).toEqual({ state: "failed", reason: "ambiguous-receipt" });
	});

	test("a second unreadable receipt for the same event hash does not poison the first", async () => {
		const entry = entryOf();
		const fixture = await fixtureWith(entry);
		// Same content-derived hash under another key, with no ledger write/entry of its own.
		await fixture.store.insert({ event_hash: entry.entry_hash, bank: WRITER, dedupe_key: "key-2", anchor_period: null });

		expect(await verifyMemoryReceipt({ receipt_id: entry.entry_hash }, portsOf(fixture))).toMatchObject({ state: "verified", entry_id: "mem_1" });
	});

	test("a denied memory id answers byte for byte as an unknown one, and reads no receipt or ledger write before the grant", async () => {
		const entry = entryOf();
		const denied = counted(await fixtureWith(entry, { canRead: () => false }));
		const unknown = counted(await fixtureWith(entry, { canRead: () => false }));

		const deniedAnswer = await verifyMemoryReceipt({ memory_id: "mem_1" }, denied.ports);
		const unknownAnswer = await verifyMemoryReceipt({ memory_id: "mem_missing" }, unknown.ports);
		expect(JSON.stringify(deniedAnswer)).toBe(JSON.stringify(unknownAnswer));
		expect(JSON.stringify(deniedAnswer)).toBe(JSON.stringify({ state: "not_found" }));
		expect(denied.calls).toEqual({ find: 0, findByEventHash: 0, writeFor: 0, readEntry: 1 });
		expect(unknown.calls).toEqual({ find: 0, findByEventHash: 0, writeFor: 0, readEntry: 1 });
	});

	test("a denied receipt id answers byte for byte as an unknown receipt id", async () => {
		const entry = entryOf();
		const denied = counted(await fixtureWith(entry, { canRead: () => false }));
		const unknown = counted(await fixtureWith(entry, { canRead: () => false }));

		const deniedAnswer = await verifyMemoryReceipt({ receipt_id: entry.entry_hash }, denied.ports);
		const unknownAnswer = await verifyMemoryReceipt({ receipt_id: "f".repeat(64) }, unknown.ports);
		expect(JSON.stringify(deniedAnswer)).toBe(JSON.stringify(unknownAnswer));
	});

	test("an entry the caller may not read answers as not_found on both input forms", async () => {
		const entry = entryOf();
		const ports = portsOf(await fixtureWith(entry, { canRead: () => false }));

		expect(await verifyMemoryReceipt({ memory_id: "mem_1" }, ports)).toEqual({ state: "not_found" });
		expect(await verifyMemoryReceipt({ receipt_id: entry.entry_hash }, ports)).toEqual({ state: "not_found" });
	});
});
