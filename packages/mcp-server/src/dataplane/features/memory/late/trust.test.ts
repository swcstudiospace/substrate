import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { event, muse, omp } from "./testkit.ts";
import { trustModule } from "./trust.ts";

const verdict = { subject: "omp", topic: "sql", eventId: "e1" };
const recorded = (id: string, writer: string) => event({ id, kind: "note", payload: { action: "memory.verification", subject: "omp", topic: "sql", passed: true, substrate_writer: writer } });
const setup = () => testHarness([trustModule], { ledger: [recorded("e1", "muse"), recorded("e2", "codex")], config: { dataplane: { enabled: true, surfaces: null, runners: new Set(["muse"]) } } });
const hits = [
	{ id: "a", surface: "codex", score: 1 },
	{ id: "b", surface: "omp", score: 0.95 },
];

describe("CF-MEMORY-15", () => {
	test("Given passes recorded by another surface, when ranked, then that topic hits rise within the cap", async () => {
		const harness = setup();
		await harness.create(muse, "CF-MEMORY-15", verdict);
		const ranked = await harness.query(omp, "CF-MEMORY-15", "rank", { topic: "sql", hits });
		expect(ranked).toMatchObject({ ok: true, result: [{ id: "b", factor: 1.15 }, { id: "a", factor: 1 }] });
	});

	test("Given a surface submitting its own verdict, when recorded, then it is refused", async () => {
		const harness = setup();
		expect(await harness.create(omp, "CF-MEMORY-15", verdict)).toMatchObject({ ok: false, code: "dataplane.refused" });
	});

	test("Given duplicate delivery of one verdict, when counted, then it counts once", async () => {
		const harness = setup();
		await harness.create(muse, "CF-MEMORY-15", verdict);
		expect(await harness.create(muse, "CF-MEMORY-15", verdict)).toMatchObject({ ok: true, replayed: true });
		expect(await harness.features.list("CF-MEMORY-15")).toHaveLength(1);
	});

	test("a verdict no trusted runner recorded counts for nothing", async () => {
		const harness = setup();
		for (const eventId of ["e2", "made-up"]) expect(await harness.create(muse, "CF-MEMORY-15", { ...verdict, eventId })).toMatchObject({ ok: false, code: "dataplane.refused" });
	});
});
