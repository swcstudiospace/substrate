import { describe, expect, test } from "bun:test";
import { hookWorld } from "./dataplane/hooks/testkit.ts";
import { MEMORY_MODULES } from "./dataplane/features/memory/index.ts";
import type { IndexStore } from "./index-store.ts";
import { applyRecallFeatures } from "./memory-recall-dataplane.ts";
import type { DerivedMemoryHit, RecallReply } from "./memory-recall.ts";

const hit = (id: string, entry: string): DerivedMemoryHit => ({ bank: "sub-omp", id, document_id: id, entry_id: entry, text: id, derived: true, scope: "global", kind: "fact", subject: `s-${id}`, tags: [] });
const reply: RecallReply = { results: [hit("d1", "e1"), hit("d2", "e2")], degraded: false, notice: "n" };

describe("memory recall data plane pass", () => {
	test("Given a parent delete that times out, when recall runs, then the hit is filtered by the tombstone", async () => {
		const index = { memoryMarkers: async () => new Map<string, string | null>() } as unknown as IndexStore;
		const world = hookWorld(MEMORY_MODULES, { index });
		await world.seed("CF-MEMORY-03", "e1", "PARTIAL", { sourceEntryId: "e1", documents: [{ bank: "sub-omp", documentId: "d1" }] });
		await world.seed("CF-MEMORY-18", "case|1", "OPEN", { claimKey: "global|fact|s-d2" });
		const served = await applyRecallFeatures({ engine: world.engine, query: "q", visible: () => true, readEntry: null }, reply);
		expect(served.results.map((found) => found.id)).toEqual(["d2"]);
		expect(served.results[0]?.contested).toBe(true);
	});

	test("with the data plane off the reply is the same object", async () => {
		expect(await applyRecallFeatures({ engine: null, query: "q", visible: () => true, readEntry: null }, reply)).toBe(reply);
	});
});
