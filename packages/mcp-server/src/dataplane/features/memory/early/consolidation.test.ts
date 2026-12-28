import { describe, expect, test } from "bun:test";
import { OMP, OPERATOR, tree, world, type WorldOptions } from "./testkit.ts";

const JOB = "CF-MEMORY-13";
const SUMMARY = "CF-MEMORY-14";
const AREA = tree("area-knowledge");

const fact = (at: number) => `the collector drops spans under load case ${at}`;

async function consolidated(count: number, options: WorldOptions = {}) {
	const w = world(options);
	const ids = Array.from({ length: count }, (_, at) => w.entry(`m${at}`, fact(at)).id);
	const harness = w.build();
	const run = () => harness.create(OPERATOR, JOB, { areaBank: AREA, memberEntryIds: ids });
	const summaries = () => (w.fake.banks.get(AREA)?.memories ?? []).filter((memory) => memory.metadata["summary_id"] !== undefined);
	const summary = async () => (await harness.features.list<{ memberEntryIds: string[] }>(SUMMARY))[0];
	const supersede = (id: string) => {
		const entry = w.index.entries.get(id);
		if (entry) w.index.entries.set(id, { ...entry, superseded_by: "newer" });
	};
	return { w, harness, ids, run, summaries, summary, supersede };
}

describe(JOB, () => {
	test("Given five alike leaf entries, when consolidation runs, then one summary names all five ids", async () => {
		const made = await consolidated(5);
		await made.run();
		expect(made.summaries()).toHaveLength(1);
		expect(made.summaries()[0]?.metadata["members"]).toBe(made.ids.join(","));
	});

	test("Given a rerun over the same members, when it runs, then no second summary is retained", async () => {
		const made = await consolidated(5);
		await made.run();
		const writes = made.w.fake.retains.length;
		expect(await made.run()).toMatchObject({ ok: true, replayed: true });
		await made.harness.sweep();
		expect(made.w.fake.retains).toHaveLength(writes);
	});

	test("Given members from a private scope, when grouped, then they are not mixed with shared ones", async () => {
		const made = await consolidated(3);
		const hidden = made.w.entry("p1", fact(9), { scope: "agent:omp" }).id;
		await made.harness.create(OPERATOR, JOB, { areaBank: AREA, memberEntryIds: [...made.ids, hidden] });
		expect(made.summaries()[0]?.metadata["members"]).toBe(made.ids.join(","));
	});

	test("leaves the job QUEUED while the summariser is unavailable", async () => {
		const made = await consolidated(3, { summarise: () => Promise.reject(new Error("down")) });
		expect(await made.run()).toMatchObject({ ok: true });
		expect((await made.harness.features.list(JOB))[0]?.state).toBe("QUEUED");
		expect(made.summaries()).toEqual([]);
	});
});

describe(SUMMARY, () => {
	test("Given a member superseded, when recall runs before rebuild, then the old summary is not served", async () => {
		const made = await consolidated(4);
		await made.run();
		made.w.index.register(AREA);
		made.supersede("m0");
		await made.harness.create(OMP, "CF-MEMORY-04", { recallId: "r1", query: "spans", startBanks: [AREA] });
		await made.harness.act(OMP, "CF-MEMORY-04", "r1", "start");
		const walked = await made.harness.features.get<{ hits: unknown[] }>("CF-MEMORY-04", "r1");
		expect(walked?.data.hits).toEqual([]);
	});

	test("Given only one member left, when invalidated, then the summary is withdrawn", async () => {
		const made = await consolidated(3);
		await made.run();
		made.supersede("m0");
		made.supersede("m1");
		const key = (await made.summary())?.key ?? "";
		await made.harness.act(OMP, SUMMARY, key, "invalidate");
		await made.harness.sweep();
		expect((await made.summary())?.state).toBe("WITHDRAWN");
		expect(made.summaries()).toEqual([]);
	});

	test("Given a member changing during rebuild, when it lands, then it is STALE again", async () => {
		let change = () => {};
		const made = await consolidated(4, {
			intercept: (method, path) => {
				if (method === "POST" && path.endsWith("/memories")) change();
				return undefined;
			},
		});
		await made.run();
		made.supersede("m0");
		change = () => made.supersede("m1");
		const key = (await made.summary())?.key ?? "";
		await made.harness.act(OMP, SUMMARY, key, "invalidate");
		await made.harness.act(OMP, SUMMARY, key, "rebuild");
		expect((await made.summary())?.state).toBe("STALE");
	});
});
