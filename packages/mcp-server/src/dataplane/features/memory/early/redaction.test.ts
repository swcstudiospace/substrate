import { describe, expect, test } from "bun:test";
import { entryCopies } from "./shared.ts";
import { OMP, OPERATOR, world, type WorldOptions } from "./testkit.ts";

const FEATURE = "CF-MEMORY-12";
const TOKEN = "zz-token-4242";
const RULE = { ruleId: "zz-token", pattern: "zz-token-[0-9]+" };

async function held(options: WorldOptions = {}) {
	const w = world(options);
	const entry = await w.retained("m1", `the key is ${TOKEN}`, { subject: "keys:collector" });
	const copy = entryCopies(w.plane, entry)[1];
	if (copy === undefined) throw new Error("no leaf copy");
	const harness = w.build();
	const input = { ...RULE, bank: copy.bank, documentId: copy.documentId };
	const run = () => harness.create(OPERATOR, FEATURE, input);
	const texts = () => (w.fake.banks.get(copy.bank)?.memories ?? []).map((memory) => memory.text);
	return { w, harness, entry, copy, run, texts };
}

describe(FEATURE, () => {
	test("Given a new token rule, when a run completes, then recall never returns the token", async () => {
		const { w, harness, copy, run } = await held();
		expect(await run()).toMatchObject({ ok: true });
		w.index.register(copy.bank);
		await harness.create(OMP, "CF-MEMORY-04", { recallId: "r1", query: "key", startBanks: [copy.bank] });
		await harness.act(OMP, "CF-MEMORY-04", "r1", "start");
		const walked = await harness.features.get<{ hits: Array<{ text: string }> }>("CF-MEMORY-04", "r1");
		expect(walked?.data.hits.map((hit) => hit.text)).toEqual(["the key is [REDACTED]"]);
	});

	test("Given a crash mid-run, when rerun, then rewritten documents are skipped", async () => {
		const { w, harness, run } = await held();
		await run();
		const writes = w.fake.retains.length;
		expect(await run()).toMatchObject({ ok: true, replayed: true, record: { state: "REWRITTEN" } });
		await harness.sweep();
		expect(w.fake.retains).toHaveLength(writes);
	});

	test("Given a rewrite racing a supersede, when both finish, then the superseded text is not restored", async () => {
		let supersede = () => {};
		const { w, run, texts } = await held({
			intercept: (method, path) => {
				if (method === "POST" && path.endsWith("/memories")) supersede();
				return undefined;
			},
		});
		supersede = () => {
			supersede = () => {};
			const old = w.index.entries.get("m1");
			if (old) w.index.entries.set("m1", { ...old, superseded_by: "m2" });
			w.entry("m2", "the key was rotated", { subject: "keys:collector" });
		};
		await run();
		expect(texts()).toEqual(["the key was rotated"]);
	});
});
