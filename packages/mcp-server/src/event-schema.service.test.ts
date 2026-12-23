/**
 * The payload schema gate (G11, SPE-52828) at the service seam: off stores as before; shadow stores and notes; enforce refuses a registered mismatch (single and batch) and leaves
 * everything unregistered alone. Over the fake ledger.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

function make(env: Record<string, string>) {
	const ledger = new FakeLedger();
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}

const BAD_SYNC = { surface: "claude-code", kind: "note", summary: "corpus sync", session_id: "s-sync-0001", payload: { action: "docs.sync", repo: "owner/name" } } as const;
const GOOD_SYNC = { ...BAD_SYNC, payload: { action: "docs.sync", runtime: "corpus-sync", repo: "owner/name", trigger: "watch", outcome: "ok", lag_s: 1, added: 0, changed: 0, updated: 0, tombstoned: 0, refused: 0, failed: 0, duration_ms: 5 } } as const;
const notes = (ledger: FakeLedger) => ledger.events.filter((event) => event.session_id?.startsWith("event-schema:") === true);

describe("SUBSTRATE_EVENT_SCHEMA", () => {
	test("off stores a mismatching registered event as before and writes no note", async () => {
		const { substrate, ledger } = make({});
		expect((await substrate.emit({ ...BAD_SYNC }, { gate: true })).stored).toBe(true);
		expect(notes(ledger)).toHaveLength(0);
	});

	test("shadow stores the event and writes one note naming the schema and paths, no values", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_EVENT_SCHEMA: "shadow" });
		expect((await substrate.emit({ ...BAD_SYNC }, { gate: true })).stored).toBe(true);
		const [note] = notes(ledger);
		expect(note?.payload).toMatchObject({ action: "event.schema.refused", mode: "shadow", outcome: "stored", schema: "note:docs.sync", schema_version: 1 });
		expect(JSON.stringify(note?.payload)).not.toContain("owner/name");
	});

	test("enforce refuses a registered mismatch with nothing stored, and a valid or unregistered event passes", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_EVENT_SCHEMA: "enforce" });
		const refused = await substrate.emit({ ...BAD_SYNC }, { gate: true });
		expect(refused.stored).toBe(false);
		expect(refused.error).toContain("event-schema.mismatch: note:docs.sync v1");
		expect(ledger.events.filter((event) => event.session_id === "s-sync-0001")).toHaveLength(0);
		expect(notes(ledger)[0]?.payload).toMatchObject({ outcome: "refused" });
		expect((await substrate.emit({ ...GOOD_SYNC }, { gate: true })).stored).toBe(true);
		expect((await substrate.emit({ surface: "claude-code", kind: "note", summary: "other", session_id: "s-other-0001", payload: { action: "something.else", anything: 1 } }, { gate: true })).stored).toBe(true);
	});

	test("the gate is for external emits: an internal emit without the option is not checked", async () => {
		const { substrate } = make({ SUBSTRATE_EVENT_SCHEMA: "enforce" });
		expect((await substrate.emit({ ...BAD_SYNC })).stored).toBe(true);
	});

	test("a batch with one mismatching registered event is refused whole under enforce", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_EVENT_SCHEMA: "enforce", SUBSTRATE_EVENT_BATCH: "on" });
		const result = await substrate.emitBatch([{ ...GOOD_SYNC }, { ...BAD_SYNC, session_id: "s-sync-0002" }], "batch-key-0001");
		expect(result).toMatchObject({ ok: false, error: "event-batch.refused", failed_index: 1 });
		expect(ledger.events.filter((event) => event.session_id?.startsWith("s-sync-") === true)).toHaveLength(0);
	});

	test("events_schemas reports the mode and the registry", () => {
		const { substrate } = make({ SUBSTRATE_EVENT_SCHEMA: "shadow" });
		const listed = substrate.eventSchemas();
		expect(listed.mode).toBe("shadow");
		expect(listed.schemas.map((row) => row.id)).toContain("note:docs.sync");
	});
});

describe("unregistered action discovery (Phase 1 E3)", () => {
	const UNREG = { surface: "claude-code", kind: "note", summary: "other", session_id: "s-other-0001", payload: { action: "something.else", anything: 1 } } as const;

	test("shadow counts and names an unregistered pair once", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_EVENT_SCHEMA: "shadow" });
		expect((await substrate.emit({ ...UNREG }, { gate: true })).stored).toBe(true);
		expect((await substrate.emit({ ...UNREG, session_id: "s-other-0002" }, { gate: true })).stored).toBe(true);
		const discovery = notes(ledger).filter((note) => note.payload?.["action"] === "event.schema.unregistered");
		expect(discovery).toHaveLength(1);
		expect(discovery[0]?.payload).toMatchObject({ mode: "shadow", outcome: "stored", event_kind: "note", event_action: "something.else" });
		expect(substrate.eventSchemas().unregistered).toEqual([{ surface: "claude-code", kind: "note", action: "something.else", count: 2 }]);
	});

	test("enforce still stores unregistered pairs: discovery never refuses", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_EVENT_SCHEMA: "enforce" });
		expect((await substrate.emit({ ...UNREG }, { gate: true })).stored).toBe(true);
		expect(notes(ledger).filter((note) => note.payload?.["action"] === "event.schema.unregistered")).toHaveLength(1);
	});

	test("off writes no discovery note and counts nothing", async () => {
		const { substrate, ledger } = make({});
		expect((await substrate.emit({ ...UNREG }, { gate: true })).stored).toBe(true);
		expect((await substrate.emit({ surface: "claude-code", kind: "note", summary: "other", session_id: "s-other-0009", payload: { anything: 1 } }, { gate: true })).stored).toBe(true);
		expect(notes(ledger)).toHaveLength(0);
		expect(substrate.eventSchemas().unregistered).toEqual([]);
		expect(substrate.eventSchemas().unregistered_overflow).toBe(0);
	});

	test("an emit that cannot be named counts in the unnamed bucket instead of vanishing", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_EVENT_SCHEMA: "shadow" });
		expect((await substrate.emit({ surface: "claude-code", kind: "note", summary: "other", session_id: "s-other-0001", payload: { anything: 1 } }, { gate: true })).stored).toBe(true);
		expect((await substrate.emit({ surface: "claude-code", kind: "note", summary: "other", session_id: "s-other-0002", payload: { action: 42 } }, { gate: true })).stored).toBe(true);
		expect(substrate.eventSchemas().unregistered).toEqual([{ surface: "(unnamed)", kind: "(unnamed)", action: "(unnamed)", count: 2 }]);
		expect(notes(ledger).filter((note) => note.payload?.["action"] === "event.schema.unregistered")).toHaveLength(1);
	});

	test("distinct named pairs are capped; further emits count as overflow, not retained keys", async () => {
		const { substrate } = make({ SUBSTRATE_EVENT_SCHEMA: "shadow" });
		for (let i = 0; i < 520; i += 1) {
			const stored = (await substrate.emit({ surface: "claude-code", kind: "note", summary: "other", session_id: `s-cap-${String(i).padStart(4, "0")}`, payload: { action: `a-${i}` } }, { gate: true })).stored;
			expect(stored).toBe(true);
		}
		expect(substrate.eventSchemas().unregistered_overflow).toBe(8);
		expect(substrate.eventSchemas().unregistered).toHaveLength(50);
	});
});
