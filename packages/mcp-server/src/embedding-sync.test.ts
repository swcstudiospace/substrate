import { describe, expect, test } from "bun:test";
import { QdrantPlane, createFakeQdrantPort } from "./planes/qdrant.ts";
import { type SyncEntry, pointIdForHash, runEmbeddingSync } from "./embedding-sync.ts";
import { ensureBankCollections } from "./vector-collections.ts";

const entry = (id: string, hash: string, bank = "decisions"): SyncEntry => ({ id, bank, body: `body ${hash}`, contentHash: hash, createdAt: "2026-12-16T00:00:00Z" });

async function rig(entries: SyncEntry[], mode: "shadow" | "off" = "shadow") {
	const port = createFakeQdrantPort();
	const plane = new QdrantPlane({ mode, port, deadlineMs: 25, breaker: { failureThreshold: 50, openMs: 1000 } });
	await ensureBankCollections(plane, ["decisions", "gotchas"], { size: 2 });
	let cursor: string | null = null;
	let embedCalls = 0;
	let embedOk = true;
	const deps = {
		plane,
		loadCursor: async () => cursor,
		saveCursor: async (c: string) => {
			cursor = c;
		},
		readBatch: async (c: string | null, limit: number) => {
			const start = c === null ? 0 : Number(c);
			const slice = entries.slice(start, start + limit);
			return { entries: slice, nextCursor: slice.length === 0 ? null : String(start + slice.length) };
		},
		embed: async (texts: readonly string[]) => {
			embedCalls += 1;
			return embedOk ? { ok: true as const, vectors: texts.map((t) => [t.length, 1]) } : { ok: false as const };
		},
		batchSize: 2,
	};
	return { port, plane, deps, get cursor() { return cursor; }, get embedCalls() { return embedCalls; }, setEmbedOk: (v: boolean) => { embedOk = v; } };
}

describe("runEmbeddingSync", () => {
	test("same content is never embedded twice, across batches and bank collections", async () => {
		const r = await rig([entry("1", "h1"), entry("2", "h1"), entry("3", "h2"), entry("4", "h3", "gotchas")]);
		const a = await runEmbeddingSync(r.deps);
		expect(a).toMatchObject({ status: "synced", read: 2, embedded: 1, skippedDuplicate: 1, upserted: 1, cursorAdvanced: true });
		const b = await runEmbeddingSync(r.deps);
		expect(b).toMatchObject({ status: "synced", embedded: 2, upserted: 2 });
		expect(r.port.collections.get("substrate_decisions_v1")?.points.size).toBe(2);
		expect(r.port.collections.get("substrate_gotchas_v1")?.points.size).toBe(1);
		const callsBefore = r.embedCalls;
		const done = await runEmbeddingSync(r.deps);
		expect(done.status).toBe("caught-up");
		expect(r.embedCalls).toBe(callsBefore);
	});
	test("an already-synced hash is skipped after a cursor reset (resume)", async () => {
		const r = await rig([entry("1", "h1"), entry("2", "h2")]);
		await runEmbeddingSync(r.deps);
		await r.deps.saveCursor("0");
		const embedBefore = r.embedCalls;
		const again = await runEmbeddingSync(r.deps);
		expect(again).toMatchObject({ status: "synced", skippedDuplicate: 2, embedded: 0 });
		expect(r.embedCalls).toBe(embedBefore);
	});
	test("TEI down leaves the cursor unmoved", async () => {
		const r = await rig([entry("1", "h1")]);
		r.setEmbedOk(false);
		const rep = await runEmbeddingSync(r.deps);
		expect(rep).toMatchObject({ status: "embed-unavailable", cursorAdvanced: false });
		expect(r.cursor).toBeNull();
		r.setEmbedOk(true);
		expect((await runEmbeddingSync(r.deps)).status).toBe("synced");
		expect(r.cursor).toBe("1");
	});
	test("Qdrant down or off leaves the cursor unmoved", async () => {
		const r = await rig([entry("1", "h1")]);
		r.port.failNext();
		expect((await runEmbeddingSync(r.deps)).status).toBe("plane-unavailable");
		expect(r.cursor).toBeNull();
		const off = await rig([entry("1", "h1")], "off");
		expect((await runEmbeddingSync(off.deps)).status).toBe("plane-unavailable");
		expect(off.cursor).toBeNull();
	});
	test("prepare runs after the embed with the batch banks and dimension; a false answer leaves the cursor unmoved", async () => {
		const r = await rig([entry("1", "h1"), entry("2", "h2", "gotchas")]);
		const seen: { banks: readonly string[]; dimension: number }[] = [];
		const ok = await runEmbeddingSync({ ...r.deps, prepare: async (banks, dimension) => { seen.push({ banks, dimension }); return true; } });
		expect(ok.status).toBe("synced");
		expect(seen).toEqual([{ banks: ["decisions", "gotchas"], dimension: 2 }]);
		const r2 = await rig([entry("1", "h1")]);
		expect((await runEmbeddingSync({ ...r2.deps, prepare: async () => false })).status).toBe("plane-unavailable");
		expect(r2.cursor).toBeNull();
	});
	test("NF29: what is embedded is redacted text, and a payload that is not safe is refused and never stored", async () => {
		const secret = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
		const r = await rig([{ ...entry("1", "h1"), body: `deploy with token ${secret} please` }, entry("AKIAIOSFODNN7EXAMPLE", "h2")]);
		const embedded: string[] = [];
		const deps = { ...r.deps, embed: async (texts: readonly string[]) => {
				embedded.push(...texts);
				return { ok: true as const, vectors: texts.map(() => [1, 0]) };
			},
		};
		const report = await runEmbeddingSync(deps);
		expect(embedded.join(" ")).not.toContain(secret);
		expect(report).toMatchObject({ status: "synced", refusedPayloads: 1, upserted: 1 });
		const stored = JSON.stringify([...(r.port.collections.get("substrate_decisions_v1")?.points.values() ?? [])]);
		expect(stored).not.toContain("AKIA");
		expect(stored).not.toContain(secret);
	});
	test("point ids are stable per content hash", () => {
		expect(pointIdForHash("h1")).toBe(pointIdForHash("h1"));
		expect(pointIdForHash("h1")).not.toBe(pointIdForHash("h2"));
		expect(pointIdForHash("h1")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
	});
});
