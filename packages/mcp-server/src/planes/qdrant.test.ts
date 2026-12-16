import { describe, expect, test } from "bun:test";
import { QdrantArgumentError, QdrantPlane, createFakeQdrantPort, createQdrantPort, parseQdrantMode, startQdrantPlane, type CollectionSpec } from "./qdrant.ts";

const spec: CollectionSpec = { name: "substrate_decisions_v1", size: 3, distance: "Cosine", schemaVersion: 1, payloadIndexes: [{ field: "content_hash", type: "keyword" }] };
const mk = (mode: "off" | "shadow" = "shadow") => {
	const port = createFakeQdrantPort();
	return { port, plane: new QdrantPlane({ mode, port, deadlineMs: 25, breaker: { failureThreshold: 3, openMs: 1000 } }) };
};

describe("QdrantPlane", () => {
	test("off sends nothing", async () => {
		const { port, plane } = mk("off");
		expect(await plane.createCollection(spec)).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(await plane.upsert("c", [{ id: "a", vector: [1], payload: {} }])).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(await plane.probe()).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(port.calls).toBe(0);
	});
	test("round trip: upsert, filtered cosine search, scroll by payload, delete", async () => {
		const { plane } = mk();
		await plane.createCollection(spec);
		await plane.upsert(spec.name, [
			{ id: "a", vector: [1, 0, 0], payload: { content_hash: "ha", bank: "x" } },
			{ id: "b", vector: [0.9, 0.1, 0], payload: { content_hash: "hb", bank: "y" } },
			{ id: "c", vector: [0, 1, 0], payload: { content_hash: "hc", bank: "x" } },
		]);
		const all = await plane.search(spec.name, { vector: [1, 0, 0], limit: 2 });
		expect(all.ok && all.value.map((h) => h.id)).toEqual(["a", "b"]);
		const onlyX = await plane.search(spec.name, { vector: [1, 0, 0], limit: 5, filter: { bank: "x" } });
		expect(onlyX.ok && onlyX.value.map((h) => h.id)).toEqual(["a", "c"]);
		expect(await plane.findIds(spec.name, { content_hash: "hb" })).toEqual({ ok: true, value: ["b"] });
		expect(await plane.deletePoints(spec.name, ["a"])).toEqual({ ok: true, value: 1 });
		const after = await plane.search(spec.name, { vector: [1, 0, 0], limit: 5 });
		expect(after.ok && after.value.map((h) => h.id)).toEqual(["b", "c"]);
	});
	test("argument errors reject before the mode check", async () => {
		const { plane } = mk("off");
		await expect(plane.upsert("c", [])).rejects.toBeInstanceOf(QdrantArgumentError);
		await expect(plane.search("c", { vector: [1], limit: 0 })).rejects.toBeInstanceOf(QdrantArgumentError);
		await expect(plane.search("c", { vector: [1], limit: 201 })).rejects.toBeInstanceOf(QdrantArgumentError);
		await expect(plane.createCollection({ ...spec, size: 0 })).rejects.toBeInstanceOf(QdrantArgumentError);
		await expect(plane.createCollection({ ...spec, name: "Bad Name" })).rejects.toBeInstanceOf(QdrantArgumentError);
	});
	test("hang is a timeout, fault is an error, breaker opens then the port is not called", async () => {
		const { port, plane } = mk();
		port.hangNext();
		expect(await plane.getCollection("c")).toEqual({ ok: false, outcome: "failed", reason: "timeout" });
		port.failNext(2);
		await plane.getCollection("c");
		await plane.getCollection("c");
		const calls = port.calls;
		expect(await plane.getCollection("c")).toEqual({ ok: false, outcome: "failed", reason: "breaker-open" });
		expect(port.calls).toBe(calls);
		expect(plane.snapshot().breaker).toBe("open");
	});
});

describe("live adapter and start", () => {
	test("start returns null when off, refuses a plaintext remote URL", async () => {
		expect(await startQdrantPlane({ mode: "off", url: undefined })).toBeNull();
		await expect(startQdrantPlane({ mode: "enforce", url: "http://qdrant.example:6333" })).rejects.toThrow("SUBSTRATE_QDRANT_URL");
		expect(parseQdrantMode(" Shadow ")).toBe("shadow");
	});
	test("REST calls carry the api-key header and the filter shape", async () => {
		const seen: { url: string; method?: string | undefined; headers: Record<string, string>; body: unknown }[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			seen.push({ url, method: init?.method, headers: init?.headers as Record<string, string>, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
			if (url.endsWith("/collections/c") && init?.method === "GET") return new Response("{}", { status: 404 });
			if (url.endsWith("/search")) return new Response(JSON.stringify({ result: [{ id: "a", score: 0.9, payload: { k: 1 } }] }), { status: 200 });
			return new Response(JSON.stringify({ result: true }), { status: 200 });
		}) as unknown as typeof fetch;
		const port = createQdrantPort("http://127.0.0.1:6333", "KEY", fetchImpl);
		expect(await port.getCollection("c")).toBeNull();
		const hits = await port.search("c", { vector: [1], limit: 3, filter: { bank: "x" } });
		expect(hits).toEqual([{ id: "a", score: 0.9, payload: { k: 1 } }]);
		const search = seen.find((s) => s.url.endsWith("/search"));
		expect(search?.headers["api-key"]).toBe("KEY");
		expect(search?.body).toMatchObject({ limit: 3, filter: { must: [{ key: "bank", match: { value: "x" } }] } });
	});
	test("a non-2xx response is a port failure", async () => {
		const port = createQdrantPort("http://127.0.0.1:6333", undefined, (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch);
		await expect(port.probe()).rejects.toThrow();
	});
});
