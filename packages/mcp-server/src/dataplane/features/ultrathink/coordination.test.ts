import { expect, test } from "bun:test";
import { EXECUTOR, OWNER, PLAN, REPO, node, record, stateOf, world } from "./test-support.ts";

const O = "CF-ULTRATHINK-06";
const H = "CF-ULTRATHINK-12";
const OTHER = "ut-other-0000000b";

async function overlapping(w: ReturnType<typeof world>): Promise<string> {
	w.graph(PLAN, [w.leased("n1", "omp")]);
	w.graph(OTHER, [w.leased("n1", "codex")], { surface: "codex" });
	const first = w.report("ultrathink.plan.paths", { repo: REPO, payload: { paths: ["src/a.ts", "src/b.ts"] } });
	await w.harness.observe(first);
	const second = w.report("ultrathink.plan.paths", { graph: OTHER, surface: "codex", repo: REPO, payload: { paths: ["src/a.ts"] } });
	await w.harness.observe(second);
	const [overlap] = await w.harness.features.list(O);
	if (overlap === undefined) throw new Error("no overlap was recorded");
	return overlap.key;
}

test("Given two plans naming one file, When the second is planned, Then both sessions receive one overlap record.", async () => {
	const w = world();
	const key = await overlapping(w);
	expect(await w.harness.features.list(O)).toHaveLength(1);
	for (const planSessionId of [PLAN, OTHER]) {
		const outcome = await w.harness.query(OWNER, O, "for-plan", { planSessionId });
		expect(outcome.ok && (outcome.result as { overlaps: { key: string }[] }).overlaps.map((overlap) => overlap.key)).toEqual([key]);
	}
});

test("Given the sessions propose opposite orders, When the CAS resolves, Then exactly one order is stored.", async () => {
	const w = world();
	const key = await overlapping(w);
	expect(await stateOf(w.harness, O, key)).toBe("notified");
	w.report("ultrathink.overlap.accept", { payload: { overlap: key, first: PLAN } });
	w.report("ultrathink.overlap.accept", { graph: OTHER, surface: "codex", payload: { overlap: key, first: OTHER } });
	const outcomes = await Promise.all([
		w.harness.act(OWNER, O, key, "sequence", { first: OTHER }),
		w.harness.act(EXECUTOR, O, key, "sequence", { first: PLAN }),
	]);
	expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
	const stored = await w.harness.features.get<{ first: string }>(O, key);
	expect(stored?.data.first).toBe(outcomes[0]?.ok ? OTHER : PLAN);
});

async function fence(w: ReturnType<typeof world>, host: string, value: number): Promise<boolean> {
	const outcome = await w.harness.query(OWNER, H, "fence", { planSessionId: PLAN, host, fence: value });
	if (!outcome.ok) throw new Error(outcome.error);
	return (outcome.result as { allowed: boolean }).allowed;
}

test("Given the old host dispatches after transfer, When its fence is checked, Then the dispatch is refused.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const offer = record(await w.harness.create(OWNER, H, { planSessionId: PLAN, fence: 1, fromHost: "host-a", toHost: "host-b" }));
	record(await w.harness.act(OWNER, H, offer.key, "accept", { host: "host-b" }));
	record(await w.harness.act(OWNER, H, offer.key, "transfer", { host: "host-a" }));
	expect(await fence(w, "host-a", 0)).toBe(false);
	expect(await fence(w, "host-b", 1)).toBe(true);
});

test("Given two hosts claim one offer, When resolved, Then exactly one gets the fence.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const offer = record(await w.harness.create(OWNER, H, { planSessionId: PLAN, fence: 1, fromHost: "host-a" }));
	const claims = await Promise.all(["host-b", "host-c"].map((host) => w.harness.act(OWNER, H, offer.key, "accept", { host })));
	expect(claims.filter((claim) => claim.ok)).toHaveLength(1);
});
