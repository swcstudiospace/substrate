import { describe, expect, test } from "bun:test";
import { collectionNameForBank } from "../vector-collections.ts";
import { QdrantPlane, createFakeQdrantPort } from "../planes/qdrant.ts";
import { qdrantEntryProbe } from "./consistency-live.ts";
import { type PresenceItem, type PresenceProbe, type PresenceRead, sampleParity, verifyForget } from "./presence.ts";

const TEXT = "the document text that must never leave a plane";
const memory = (id: string): PresenceItem => ({ id, cls: "memory" });
const doc = (id: string): PresenceItem => ({ id, cls: "document" });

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

	test("a read probe sampled for none of the items confirms nothing", async () => {
		const report = await verifyForget("fg_1", [doc("d1")], [fake("qdrant", [])]);
		expect(report.verdict).toBe("incomplete");
		expect(report.planes[0]?.confirmed).toBe(false);
		expect(report.planes[0]?.sampled).toBe(0);
	});

	test("the Qdrant probe does not report a point a live entry sharing its content hash owns", async () => {
		const port = createFakeQdrantPort();
		const plane = new QdrantPlane({ mode: "enforce", port });
		const collection = collectionNameForBank("fact");
		await plane.createCollection({ name: collection, size: 2, distance: "Cosine", schemaVersion: 1, payloadIndexes: [] });
		await plane.upsert(collection, [{ id: "p1", vector: [1, 0], payload: { entry_id: "m1", content_hash: "h1" } }]);
		const items = [{ id: "m1", cls: "memory" as const, kind: "fact", contentHash: "h1" }];
		expect((await verifyForget("fg_1", items, [qdrantEntryProbe(plane, "entry", async () => true)])).planes[0]?.survivors).toEqual([]);
		expect((await verifyForget("fg_1", items, [qdrantEntryProbe(plane, "entry", async () => false)])).planes[0]?.survivors).toEqual(["m1"]);
	});

	test("the Qdrant probe finds an orphaned point under the first entry's id by content hash", async () => {
		const port = createFakeQdrantPort();
		const plane = new QdrantPlane({ mode: "enforce", port });
		const collection = collectionNameForBank("fact");
		await plane.createCollection({ name: collection, size: 2, distance: "Cosine", schemaVersion: 1, payloadIndexes: [] });
		await plane.upsert(collection, [{ id: "p1", vector: [1, 0], payload: { entry_id: "m1", content_hash: "h1" } }]);
		// m2 shared the point's hash; the point lives under m1's id, so only the content-hash lookup can find it for m2.
		const items = [{ id: "m2", cls: "memory" as const, kind: "fact", contentHash: "h1" }];
		expect((await verifyForget("fg_1", items, [qdrantEntryProbe(plane, "entry", async () => false)])).planes[0]?.survivors).toEqual(["m2"]);
		// A content-hash fallback hit is not suppressed by a live sharer: the point lives under m1's id, so the live
		// entry cannot be shown to own it, and suppressing it would mask m2's survivor.
		expect((await verifyForget("fg_1", items, [qdrantEntryProbe(plane, "entry", async () => true)])).planes[0]?.survivors).toEqual(["m2"]);
	});

	test("a document forget confirmed by a not-held document probe plus a read probe for memory-free items", async () => {
		const report = await verifyForget("fg_1", [doc("d1")], [{ plane: "lightrag", carries: ["document"], present: async () => ({ state: "not-held" as const, reason: "holds no documents" }) }]);
		expect(report.verdict).toBe("confirmed");
	});

	test("a not-held plane sampled for zero items does not confirm a forget it was never asked about", async () => {
		const report = await verifyForget("fg_1", [doc("d1")], [fake("qdrant", []), { plane: "lightrag", carries: ["memory"], present: async () => ({ state: "not-held" as const, reason: "holds no memory entries" }) }]);
		expect(report.verdict).toBe("incomplete");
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
