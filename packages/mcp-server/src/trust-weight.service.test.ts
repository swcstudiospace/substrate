/**
 * Trust-weighted recall (F9, SPE-51537) at the service seam: recall served with the switch off is the plane's own order and reads no verdicts;
 * on, a surface with a clean verdict record outranks a slightly better-scored hit from a failing one, every hit carries its trust block, a
 * verdict store that fails leaves the order as it was, and the verdict read is shared across recalls. A recording HindsightFake plus a tiny
 * fake conformance index; no network.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { HindsightFake } from "./hindsight-fake.ts";
import { clearEnsuredBanks } from "./planes/hindsight.ts";
import { Substrate } from "./service.ts";

const saved = new Map<string, string | undefined>();
afterEach(() => {
	for (const [name, value] of saved) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	saved.clear();
});

const verdicts = (surface: string, outcome: "pass" | "fail", count: number) => Array.from({ length: count }, (_, i) => ({ submission_id: `${surface}-s${i}`, outcome }));
const submissions = (surface: string, count: number) => Array.from({ length: count }, (_, i) => ({ submission_id: `${surface}-s${i}`, submitted_by: surface }));

function world(env: Record<string, string>, conformance: { submissions: () => Promise<unknown[]>; verdicts: () => Promise<unknown[]> }) {
	for (const name of ["HINDSIGHT_URL", "HINDSIGHT_API_KEY", "HINDSIGHT_BANKS"]) saved.set(name, process.env[name]);
	process.env.HINDSIGHT_URL = "http://fake";
	process.env.HINDSIGHT_API_KEY = "test-bearer";
	process.env.HINDSIGHT_BANKS = "sub-omp,sub-muse";
	clearEnsuredBanks();
	const fake = new HindsightFake();
	fake.seed("sub-omp", [{ id: "o1", text: "omp lesson about fencing", document_id: "mwd_o1", type: "world", tags: [], metadata: { scope: "global" }, score: 0.8 }]);
	fake.seed("sub-muse", [{ id: "m1", text: "muse lesson about fencing", document_id: "mwd_m1", type: "world", tags: [], metadata: { scope: "global" }, score: 0.85 }]);
	let reads = 0;
	const submissions = async () => {
		reads += 1;
		return conformance.submissions();
	};
	const index = { conformance: () => ({ submissions, verdicts: conformance.verdicts }), forgottenEntryIds: async () => new Set<string>() };
	const substrate = new Substrate(loadConfig(env), { index: index as never, greptime: null, hindsightFetch: fake.fetch, steering: { history: null, liveSessions: null } });
	return { substrate, reads: () => reads };
}

const record = {
	submissions: async () => [...submissions("omp", 20), ...submissions("muse", 20)],
	verdicts: async () => [...verdicts("omp", "pass", 20), ...verdicts("muse", "fail", 20)],
};

const order = (reply: { results: Array<{ id: string }> }) => reply.results.map((hit) => hit.id);

describe("recall trust weighting", () => {
	test("off: the plane's own order, no trust block, and no verdict read", async () => {
		const { substrate, reads } = world({}, record);
		const reply = await substrate.recallMemories({ query: "fencing" }, "hermes");
		expect(order(reply)).toEqual(["m1", "o1"]);
		expect(reply.results.every((hit) => hit.trust === undefined)).toBe(true);
		expect(reads()).toBe(0);
	});

	test("on: the clean-record author's hit outranks a better-scored hit from the failing author; nothing is dropped; each hit shows why", async () => {
		const { substrate } = world({ SUBSTRATE_RECALL_TRUST_WEIGHT: "on" }, record);
		const reply = await substrate.recallMemories({ query: "fencing" }, "hermes");
		expect(order(reply)).toEqual(["o1", "m1"]);
		expect(reply.results.find((hit) => hit.id === "o1")?.trust).toMatchObject({ surface: "omp", verdicts: 20, pass_rate: 1 });
		expect(reply.results.find((hit) => hit.id === "m1")?.trust).toMatchObject({ surface: "muse", verdicts: 20, pass_rate: 0 });
	});

	test("a verdict store that fails leaves the order as the plane gave it, and recall still answers", async () => {
		const { substrate } = world({ SUBSTRATE_RECALL_TRUST_WEIGHT: "on" }, { submissions: async () => Promise.reject(new Error("down")), verdicts: async () => [] });
		const reply = await substrate.recallMemories({ query: "fencing" }, "hermes");
		expect(order(reply)).toEqual(["m1", "o1"]);
		expect(reply.results).toHaveLength(2);
	});

	test("the verdict record is read once and shared by the next recalls", async () => {
		const { substrate, reads } = world({ SUBSTRATE_RECALL_TRUST_WEIGHT: "on" }, record);
		await substrate.recallMemories({ query: "fencing" }, "hermes");
		await substrate.recallMemories({ query: "fencing again" }, "hermes");
		expect(reads()).toBe(1);
	});
});
