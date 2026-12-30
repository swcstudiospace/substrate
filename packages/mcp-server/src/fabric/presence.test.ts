import { describe, expect, test } from "bun:test";
import { collectionNameForBank } from "../vector-collections.ts";
import { QdrantPlane, createFakeQdrantPort } from "../planes/qdrant.ts";
import type { MemoryEntry } from "../types.ts";
import { type EntryItem, databendEntryProbe, hindsightEntryProbe, lightragDocumentProbe, qdrantEntryProbe } from "./consistency-live.ts";
import { type PresenceProbe, type PresenceRead, sampleParity, verifyForget } from "./presence.ts";

const TEXT = "the document text that must never leave a plane";
const memory = (id: string): EntryItem => ({ id, cls: "memory", kind: "fact" });
const doc = (id: string): EntryItem => ({ id, cls: "document", kind: "document" });

/** A fake plane: it holds texts by id, and answers with ids alone. */
function fake(plane: string, held: readonly string[], carries: PresenceProbe["carries"] = ["memory"]): PresenceProbe & { store: Map<string, string> } {
	const store = new Map(held.map((id) => [id, TEXT]));
	return { plane, carries, store, present: async (items) => ({ state: "read", present: new Set(items.filter((item) => store.has(item.id)).map((item) => item.id)) }) };
}
const answering = (plane: string, read: PresenceRead): PresenceProbe => ({ plane, carries: ["memory"], present: async () => read });

describe("vector/graph parity sampler (XFD-35)", () => {
	const sample = [memory("m1"), memory("m2"), memory("m3"), doc("d1")];

	test("planes that hold what they carry are at parity, and none is asked for what it does not carry", async () => {
		const report = await sampleParity(sample, [fake("qdrant", ["m1", "m2", "m3"]), fake("lightrag", ["d1"], ["document"]), fake("anda", ["m1", "m2", "m3"])]);
		expect(report.verdict).toBe("parity");
		expect(report.planes.map((row) => [row.plane, row.sampled, row.present, row.absent])).toEqual([["qdrant", 3, 3, 0], ["lightrag", 1, 1, 0], ["anda", 3, 3, 0]]);
		expect(report.events).toEqual([]);
	});

	test("a drifted plane emits one drift event with ids and no document text", async () => {
		const drifted = fake("qdrant", ["m1", "m2", "m3"]);
		drifted.store.delete("m2");
		drifted.store.delete("m3");
		const report = await sampleParity(sample, [drifted, fake("lightrag", ["d1"], ["document"]), fake("anda", ["m1", "m2", "m3"])]);
		expect(report.verdict).toBe("drift");
		expect(report.events.map((event) => event.payload)).toEqual([{ action: "consistency.finding", check: "parity", plane: "qdrant", code: "drift", count: 2, ids: ["m2", "m3"] }]);
		expect(JSON.stringify(report)).not.toContain(TEXT);
	});

	test("a plane that throws fails alone, as an event; one that cannot answer is unsupported, not absent", async () => {
		const throwing: PresenceProbe = { plane: "anda", carries: ["memory"], present: () => Promise.reject(new Error("https://user:key@host")) };
		const report = await sampleParity(sample, [fake("qdrant", ["m1", "m2", "m3"]), throwing, answering("lightrag", { state: "unsupported", reason: "no exact read" })]);
		expect(report.verdict).toBe("incomplete");
		expect(report.planes.map((row) => row.state)).toEqual(["read", "failed", "unsupported"]);
		expect(report.events.map((event) => event.payload.code)).toEqual(["failed"]);
		expect(JSON.stringify(report)).not.toContain("key@host");
	});

	test("a class with no read answer is incomplete, even when another class is at parity", async () => {
		const lightragOff: PresenceProbe = { plane: "lightrag", carries: ["document"], present: async () => ({ state: "off" }) };
		expect((await sampleParity(sample, [fake("qdrant", ["m1", "m2", "m3"]), lightragOff])).verdict).toBe("incomplete");
		const memoryOnly = [memory("m1"), memory("m2")];
		expect((await sampleParity(memoryOnly, [answering("qdrant", { state: "off" }), answering("anda", { state: "unsupported", reason: "no exact read" })])).verdict).toBe("incomplete");
		// A configured plane that cannot answer is not masked by another plane answering for the same class.
		expect((await sampleParity(memoryOnly, [fake("qdrant", ["m1", "m2"]), answering("anda", { state: "unsupported", reason: "no exact read" })])).verdict).toBe("incomplete");
	});

	test("a hung plane is failed at the deadline, and an empty sample is not parity", async () => {
		const hung: PresenceProbe = { plane: "qdrant", carries: ["memory"], present: () => new Promise<never>(() => {}) };
		expect((await sampleParity(sample, [hung], 10)).planes[0]).toMatchObject({ state: "failed", reason: "timeout" });
		expect((await sampleParity([], [fake("qdrant", [])])).verdict).toBe("incomplete");
	});
});

describe("governed-forget propagation (XFD-38)", () => {
	const forgotten = [memory("m1"), memory("m2")];

	test("every derived plane confirms absence", async () => {
		const report = await verifyForget("fg_1", forgotten, ["hindsight", "qdrant", "databend", "anda"].map((plane) => fake(plane, ["other"])));
		expect(report.verdict).toBe("confirmed");
		expect(report.planes.every((plane) => plane.confirmed)).toBe(true);
	});

	test("a survivor is listed by id only, on the plane that kept it", async () => {
		const report = await verifyForget("fg_1", forgotten, [fake("hindsight", []), fake("databend", ["m2"]), fake("anda", [])]);
		expect(report.verdict).toBe("survivors");
		expect(report.planes.map((plane) => [plane.plane, plane.confirmed, plane.survivors])).toEqual([["hindsight", true, []], ["databend", false, ["m2"]], ["anda", true, []]]);
		expect(report.events.map((event) => event.payload)).toEqual([{ action: "consistency.finding", check: "forget", plane: "databend", code: "survivor", count: 1, ids: ["m2"] }]);
		expect(JSON.stringify(report)).not.toContain(TEXT);
	});

	test("a plane that failed or cannot answer is never confirmed; an unconfigured one does not block", async () => {
		const clean = fake("hindsight", []);
		expect((await verifyForget("fg_1", forgotten, [clean, answering("anda", { state: "unsupported", reason: "no exact read" })])).verdict).toBe("incomplete");
		expect((await verifyForget("fg_1", forgotten, [clean, answering("qdrant", { state: "failed", reason: "timeout" })])).verdict).toBe("incomplete");
		expect((await verifyForget("fg_1", forgotten, [clean, answering("qdrant", { state: "off" })])).verdict).toBe("confirmed");
		expect((await verifyForget("fg_1", forgotten, [answering("qdrant", { state: "off" })])).verdict).toBe("incomplete");
		expect((await verifyForget("fg_1", [], [clean])).verdict).toBe("incomplete");
	});

	test("the Qdrant probe finds a surviving point through the real plane client, and its absence after the delete", async () => {
		const port = createFakeQdrantPort();
		const plane = new QdrantPlane({ mode: "enforce", port });
		const collection = collectionNameForBank("fact");
		await plane.createCollection({ name: collection, size: 2, distance: "Cosine", schemaVersion: 1, payloadIndexes: [] });
		await plane.upsert(collection, [{ id: "p1", vector: [1, 0], payload: { entry_id: "m1", content_hash: "h1" } }]);
		const items = [{ id: "m1", cls: "memory" as const, kind: "fact" }, { id: "m2", cls: "memory" as const, kind: "fact" }];
		expect((await verifyForget("fg_1", items, [qdrantEntryProbe(plane)])).planes[0]?.survivors).toEqual(["m1"]);
		await plane.deletePoints(collection, ["p1"]);
		expect((await verifyForget("fg_1", items, [qdrantEntryProbe(plane)])).verdict).toBe("confirmed");
		port.failNext(5);
		expect((await verifyForget("fg_1", items, [qdrantEntryProbe(plane)])).verdict).toBe("incomplete");
		expect((await verifyForget("fg_1", items, [qdrantEntryProbe(null)])).planes[0]?.state).toBe("off");
	});
});

describe("the live presence probes of the Databend, Hindsight and docs planes", () => {
	const items = [memory("m1"), memory("m2")];
	const documents = [doc("d1"), doc("d2")];

	test("the Databend probe reports the ids the warehouse returns, is off unconfigured, and fails a read the warehouse refused", async () => {
		const held = new Set(["m1"]);
		let refuse = false;
		const databend = {
			configured: true,
			snapshot: () => ({ version: null, database: "substrate", latencyMs: null }),
			query: async (sql: string) =>
				refuse ? { ok: false as const, reason: "timeout" as const } : { ok: true as const, rows: [...held].filter((id) => sql.includes(`'${id}'`)).map((entry_id) => ({ entry_id })) },
		};
		const probe = databendEntryProbe(databend);
		expect(await probe.present(items)).toEqual({ state: "read", present: new Set(["m1"]) });
		held.clear();
		expect((await verifyForget("fg_1", items, [probe])).verdict).toBe("confirmed");
		refuse = true;
		const refused = await verifyForget("fg_1", items, [probe]);
		expect(refused.planes[0]?.state).toBe("failed");
		expect(refused.verdict).toBe("incomplete");
		expect(await databendEntryProbe({ ...databend, configured: false }).present(items)).toEqual({ state: "off" });
	});

	test("the Hindsight probe finds the writer's document, excuses one a live entry shares, and fails an unanswered read", async () => {
		const config = { url: "http://hindsight.test", apiKey: "test-key", bankPrefix: "sub-" };
		const entry = (id: string): MemoryEntry => ({
			id, scope: "global", kind: "fact", text: TEXT, writer: "desk", actor: "agent", trust: "agent-claimed", ttl: "permanent",
			created: "2026-01-01T00:00:00.000Z", version: 1, entry_hash: `h-${id}`, needs_reverification: false, idempotency_key: `key-${id}`,
		});
		const entries = new Map(["m1", "m2"].map((id) => [id, entry(id)]));
		const held = new Set(["/v1/default/banks/sub-desk/documents/key-m1"]);
		let status = 200;
		const fetchImpl = async (input: string | URL | Request) => {
			if (status !== 200) return Response.json({}, { status });
			const path = new URL(String(input)).pathname;
			return held.has(path) ? Response.json({ id: path }) : Response.json({}, { status: 404 });
		};
		const probe = hindsightEntryProbe(config, entries, async () => false, fetchImpl);
		expect(await probe.present(items)).toEqual({ state: "read", present: new Set(["m1"]) });
		expect(await hindsightEntryProbe(config, entries, async () => true, fetchImpl).present(items)).toEqual({ state: "read", present: new Set() });
		held.clear();
		expect((await verifyForget("fg_1", items, [probe])).verdict).toBe("confirmed");
		status = 401;
		const unanswered = await verifyForget("fg_1", items, [probe]);
		expect(unanswered.planes[0]?.state).toBe("failed");
		expect(unanswered.verdict).toBe("incomplete");
		expect(await hindsightEntryProbe(null, entries, async () => false, fetchImpl).present(items)).toEqual({ state: "off" });
	});

	test("the docs probe reports present and absent documents, and is off without a plane", async () => {
		const probe = lightragDocumentProbe({ lookupDocument: async (id) => (id === "d1" ? "present" : "absent") });
		expect(await probe.present(documents)).toEqual({ state: "read", present: new Set(["d1"]) });
		expect(await lightragDocumentProbe(null).present(documents)).toEqual({ state: "off" });
	});

	test("an 'unknown' docs answer is a failed read, never absence, so the forget stays incomplete", async () => {
		const probe = lightragDocumentProbe({ lookupDocument: async (id) => (id === "d1" ? "absent" : "unknown") });
		const report = await verifyForget("fg_1", documents, [fake("clean", [], ["document"]), probe]);
		expect(report.planes.map((plane) => [plane.plane, plane.state, plane.confirmed])).toEqual([["clean", "read", true], ["lightrag", "failed", false]]);
		expect(report.verdict).toBe("incomplete");
	});
});
