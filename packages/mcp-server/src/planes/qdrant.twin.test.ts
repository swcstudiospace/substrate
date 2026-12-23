/**
 * One Qdrant contract over the in-memory fake and a live twin (XFD-62). The same create, upsert, search and refusal steps run on
 * both, so the fake the conformance suite and every other test uses cannot drift from the real server. The live half runs only when
 * `SUBSTRATE_TEST_QDRANT_URL` names a scratch Qdrant; it creates one collection of its own and deletes it.
 */
import { describe, expect, test } from "bun:test";
import { defined } from "../test-support.ts";
import { type CollectionSpec, QdrantPlane, type QdrantPort, type VectorPoint, createFakeQdrantPort, createQdrantPort } from "./qdrant.ts";

const LIVE_URL = process.env.SUBSTRATE_TEST_QDRANT_URL?.trim();
if (!LIVE_URL) console.log("skip: SUBSTRATE_TEST_QDRANT_URL is unset; the live Qdrant twin test is not run");

const id = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;
const POINTS: readonly VectorPoint[] = [
	{ id: id(1), vector: [1, 0, 0], payload: { bank: "fact", entry_id: "a" } },
	{ id: id(2), vector: [0.8, 0.6, 0], payload: { bank: "fact", entry_id: "b" } },
	{ id: id(3), vector: [0, 0, 1], payload: { bank: "decision", entry_id: "c" } },
];

function contract(name: string, open: () => QdrantPort, drop: (collection: string) => Promise<void>, live = false): void {
	test(`${name}: create, upsert and search agree with the contract, and a wrong dimension is refused`, async () => {
		const spec: CollectionSpec = { name: `ut_xfd62_${Date.now().toString(36)}`, size: 3, distance: "Cosine", schemaVersion: 1, payloadIndexes: [{ field: "bank", type: "keyword" }] };
		const plane = new QdrantPlane({ mode: "shadow", port: open(), deadlineMs: 10_000 });
		const search = async (vector: number[], filter?: Record<string, string>) => {
			const found = await plane.search(spec.name, { vector, limit: 2, ...(filter !== undefined ? { filter } : {}) });
			return found.ok ? found.value.map((h) => ({ id: h.id, score: Number(h.score.toFixed(4)), payload: h.payload })) : found;
		};
		const refused = { ok: false, outcome: "failed", reason: "error" } as const;
		try {
			expect(await plane.getCollection(spec.name)).toEqual({ ok: true, value: null });
			expect(await plane.upsert(spec.name, POINTS)).toEqual(refused);
			expect(await plane.createCollection(spec)).toMatchObject({ ok: true });
			expect(await plane.getCollection(spec.name)).toEqual({ ok: true, value: { size: 3, distance: "Cosine", schemaVersion: 1, points: 0 } });
			expect(await plane.upsert(spec.name, POINTS)).toEqual({ ok: true, value: 3 });
			expect(await plane.upsert(spec.name, POINTS.slice(0, 1))).toEqual({ ok: true, value: 1 });
			expect(await search([1, 0, 0])).toEqual([
				{ id: id(1), score: 1, payload: { bank: "fact", entry_id: "a" } },
				{ id: id(2), score: 0.8, payload: { bank: "fact", entry_id: "b" } },
			]);
			expect(await search([0, 0, 1], { bank: "decision" })).toEqual([{ id: id(3), score: 1, payload: { bank: "decision", entry_id: "c" } }]);
			expect(await plane.findIds(spec.name, { entry_id: "b" })).toEqual({ ok: true, value: [id(2)] });
			// A wrong-sized vector is refused and does not land, alone or in a batch, and a wrong-sized query is an error, not an empty answer.
			expect(await plane.upsert(spec.name, [{ id: id(5), vector: [1, 0], payload: { entry_id: "e" } }])).toEqual(refused);
			expect(await plane.upsert(spec.name, [{ id: id(4), vector: [0, 1, 0], payload: { entry_id: "d" } }, { id: id(5), vector: [1, 0], payload: { entry_id: "e" } }])).toEqual(refused);
			expect(await plane.findIds(spec.name, { entry_id: "e" })).toEqual({ ok: true, value: [] });
			expect(await search([1, 0])).toMatchObject(refused);
			// The fake stores none of a refused batch. A live server may already have stored the fresh good point before refusing the bad one, so only that divergence is allowed live.
			const fresh = await plane.findIds(spec.name, { entry_id: "d" });
			if (!live) expect(fresh).toEqual({ ok: true, value: [] });
			else expect(fresh.ok && (fresh.value.length === 0 || (fresh.value.length === 1 && fresh.value[0] === id(4)))).toBe(true);
			const info = await plane.getCollection(spec.name);
			expect(info.ok && info.value !== null && (live ? info.value.points === 3 || info.value.points === 4 : info.value.points === 3)).toBe(true);
			expect(await plane.deletePoints(spec.name, [id(1)])).toEqual({ ok: true, value: 1 });
			expect(await plane.findIds(spec.name, { entry_id: "a" })).toEqual({ ok: true, value: [] });
		} finally {
			await drop(spec.name);
		}
	}, 30_000);
}

describe("Qdrant contract", () => {
	contract("fake", createFakeQdrantPort, async () => {});
});
(LIVE_URL ? describe : describe.skip)("Qdrant contract, live twin", () => {
	contract("live", () => createQdrantPort(defined(LIVE_URL, "SUBSTRATE_TEST_QDRANT_URL"), undefined), async (collection) => {
		await fetch(`${LIVE_URL}/collections/${collection}`, { method: "DELETE", signal: AbortSignal.timeout(10_000) });
	}, true);
});
