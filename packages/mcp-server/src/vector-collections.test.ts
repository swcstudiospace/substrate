import { describe, expect, test } from "bun:test";
import { QdrantPlane, createFakeQdrantPort } from "./planes/qdrant.ts";
import { collectionNameForBank, ensureBankCollections, sanitizeBank } from "./vector-collections.ts";

const mk = (mode: "off" | "shadow" = "shadow") => {
	const port = createFakeQdrantPort();
	return { port, plane: new QdrantPlane({ mode, port, deadlineMs: 25 }) };
};

describe("naming", () => {
	test("sanitizes banks and versions the collection", () => {
		expect(sanitizeBank("Decisions/Prod v2")).toBe("decisions_prod_v2");
		expect(sanitizeBank("!!!")).toBe("bank");
		expect(collectionNameForBank("Gotchas", 3)).toBe("substrate_gotchas_v3");
	});
});

describe("ensureBankCollections", () => {
	test("creates one collection per distinct bank, with payload indexes declared", async () => {
		const { port, plane } = mk();
		const r = await ensureBankCollections(plane, ["decisions", "Decisions", "gotchas"], { size: 4 });
		expect(r.created).toBe(2);
		expect([...port.collections.keys()].sort()).toEqual(["substrate_decisions_v1", "substrate_gotchas_v1"]);
		expect(port.collections.get("substrate_decisions_v1")?.spec.payloadIndexes.map((i) => i.field)).toContain("content_hash");
	});
	test("a second ensure creates nothing", async () => {
		const { port, plane } = mk();
		await ensureBankCollections(plane, ["decisions"], { size: 4 });
		const callsAfterFirst = port.calls;
		const r = await ensureBankCollections(plane, ["decisions"], { size: 4 });
		expect(r.created).toBe(0);
		expect(r.entries[0]?.status).toBe("present");
		expect(port.calls - callsAfterFirst).toBe(1); // one get, no create
	});
	test("a size or schema mismatch is reported and the collection is left alone", async () => {
		const { port, plane } = mk();
		await ensureBankCollections(plane, ["decisions"], { size: 4 });
		const r = await ensureBankCollections(plane, ["decisions"], { size: 8 });
		expect(r.mismatches).toBe(1);
		expect(r.entries[0]).toMatchObject({ status: "mismatch", detail: "size 4 != 8" });
		expect(port.collections.get("substrate_decisions_v1")?.spec.size).toBe(4);
	});
	test("off and a failing plane report unavailable without throwing", async () => {
		const off = mk("off");
		expect((await ensureBankCollections(off.plane, ["a"], { size: 4 })).entries[0]).toMatchObject({ status: "unavailable", detail: "off" });
		const bad = mk();
		bad.port.failNext();
		expect((await ensureBankCollections(bad.plane, ["a"], { size: 4 })).entries[0]).toMatchObject({ status: "unavailable", detail: "error" });
	});
});
