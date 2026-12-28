import { describe, expect, test } from "bun:test";
import { createEarlyMemoryModules } from "./index.ts";
import { textHash } from "./shared.ts";
import { OMP, OTHER, tree, world } from "./testkit.ts";

const LINEAGE = "CF-MEMORY-08";
const DELIVERY = "CF-MEMORY-09";
const BANK = "sub-omp";

describe(LINEAGE, () => {
	test("Given a governed write without source_event, when accepted, then an event is minted before retain", async () => {
		const minted = () => w.ledger.find((event) => event.payload["action"] === "memory.write");
		const seen: boolean[] = [];
		const w = world({
			intercept: (method, path) => {
				if (method === "POST" && path.endsWith("/memories")) seen.push(minted() !== undefined);
				return undefined;
			},
		});
		const harness = w.build();
		const made = w.entry("m1", "a fresh write", { created: new Date(w.clock.at).toISOString() });
		delete made.source_event;
		w.ledger.length = 0;
		await harness.create(OMP, LINEAGE, { entryId: "m1", bank: BANK });
		expect((await harness.features.get(LINEAGE, `m1:${BANK}`))?.state).toBe("DELIVERED");
		expect(seen).toEqual([true]);
		expect(w.fake.banks.get(BANK)?.memories[0]?.metadata["source_event"]).toBe(minted()?.id);
	});

	test("Given an unmatched legacy document, when recalled, then it is labelled and excluded from promotion", async () => {
		const w = world();
		const made = w.entry("m1", "an old write");
		delete made.source_event;
		w.ledger.length = 0;
		const harness = w.build();
		await harness.create(OMP, LINEAGE, { entryId: "m1", bank: BANK });
		expect((await harness.features.get(LINEAGE, `m1:${BANK}`))?.state).toBe("QUARANTINED");
		w.fake.seed(BANK, [{ id: "legacy", text: "an old write", document_id: "legacy", tags: [], metadata: { entry_id: "m1" } }]);
		await harness.create(OMP, "CF-MEMORY-04", { recallId: "r1", query: "old", startBanks: [BANK] });
		await harness.act(OMP, "CF-MEMORY-04", "r1", "start");
		const walked = await harness.features.get<{ hits: Array<{ unprovenanced: boolean }> }>("CF-MEMORY-04", "r1");
		expect(walked?.data.hits.map((hit) => hit.unprovenanced)).toEqual([true]);
		expect((await harness.create(OMP, "CF-MEMORY-02", { entryId: "m1", toBank: tree("continuum") })).ok).toBe(false);
	});

	test("a surface cannot copy another surface's memory into a bank", async () => {
		const w = world();
		w.entry("m1", "omp's own note", { scope: "agent:omp" });
		const harness = w.build();
		expect(await harness.create(OTHER, LINEAGE, { entryId: "m1", bank: "sub-claude-code" })).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(await harness.create(OMP, LINEAGE, { entryId: "m1", bank: "sub-claude-code" })).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(await harness.create(OMP, LINEAGE, { entryId: "m1", bank: tree("continuum") })).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(w.banksHolding("omp's own note")).toEqual([]);
	});

	test("Given two backfill runs at once, when both resolve one entry, then one document exists", async () => {
		const w = world();
		w.entry("m1", "one write");
		const harness = w.build();
		await Promise.all([harness.create(OMP, LINEAGE, { entryId: "m1", bank: BANK }), harness.create(OMP, LINEAGE, { entryId: "m1", bank: BANK })]);
		expect(w.fake.banks.get(BANK)?.memories).toHaveLength(1);
	});
});

function queued() {
	const w = world();
	const entry = w.entry("m1", "deliver me");
	let running = createEarlyMemoryModules(w.earlyOptions);
	// The harness keeps the rows; `restart` swaps in a new module set, which drops everything held in memory.
	const harness = w.build(
		running.map((module) =>
			module.sweep ? { ...module, sweep: { everySeconds: module.sweep.everySeconds, run: async (context) => running.find((fresh) => fresh.id === module.id)?.sweep?.run(context) } } : module,
		),
	);
	const restart = () => {
		running = createEarlyMemoryModules(w.earlyOptions);
	};
	const input = { entryId: entry.id, bank: BANK, contentHash: textHash(entry.text) };
	const key = `${input.entryId}:${input.bank}:${input.contentHash}`;
	const state = async (of = harness) => (await of.features.get(DELIVERY, key))?.state;
	return { w, harness, input, state, restart };
}

describe(DELIVERY, () => {
	test("Given Hindsight down for an hour, when it returns, then every pending row is delivered once", async () => {
		const { w, harness, input, state } = queued();
		w.faults.down = true;
		await harness.create(OMP, DELIVERY, input);
		for (let at = 0; at < 4; at += 1) {
			w.clock.at += 15 * 60_000;
			await harness.sweep();
		}
		expect(await state()).toBe("RETRYING");
		w.faults.down = false;
		w.clock.at += 15 * 60_000;
		await harness.sweep();
		await harness.sweep();
		expect(await state()).toBe("DELIVERED");
		expect(w.fake.retains.filter((retain) => retain.bank === BANK)).toHaveLength(1);
	});

	test("Given a restart mid-backoff, when the drain resumes, then no row is lost", async () => {
		const { w, harness, input, state, restart } = queued();
		w.faults.down = true;
		await harness.create(OMP, DELIVERY, input);
		expect(await state()).toBe("RETRYING");
		restart();
		w.faults.down = false;
		await harness.sweep();
		expect(await state()).toBe("DELIVERED");
	});

	test("Given an entry forgotten while RETRYING, when the replay runs, then it is not sent", async () => {
		const { w, harness, input, state } = queued();
		w.faults.down = true;
		await harness.create(OMP, DELIVERY, input);
		const entry = w.index.entries.get("m1");
		if (entry) w.index.entries.set("m1", { ...entry, superseded_by: "forgotten:fg_00000000000000000000000000" });
		w.faults.down = false;
		w.clock.at += 60_000;
		await harness.sweep();
		expect(await state()).toBe("DEAD");
		expect(w.fake.retains).toEqual([]);
	});
});
