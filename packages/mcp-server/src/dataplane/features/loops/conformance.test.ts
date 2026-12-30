import { describe, expect, test } from "bun:test";
import type { Substrate } from "../../../service.ts";
import { canonicalContractJson, contractArtefactDigest } from "../../../loop-contract-registry.ts";
import { CERTIFICATION, certificationGrace, certificationModule, DRIFT, type DriftData, driftModule, scanDrift, WAIVER, waiverFor, waiverModule } from "./conformance.ts";
import { graph, operator, runner, world } from "./loops.testkit.ts";

const binding = { project: "p", table_name: "t", contract_id: "loop-contract" };
const config = { fsmContractBindings: new Map([["acme/app", binding]]) };
const table = (version: number) => ({
	contract: "loop-contract",
	artefact: "table",
	version,
	fsmSchemaVersion: 1,
	lifecycles: ["review", "merged", "queued"],
	digest: "0".repeat(64),
	transitions: [{ from: "review", event: "merge", to: ["merged"], recorded: true }],
});

function registry(body: Record<string, unknown> = table(1)) {
	const state = { body, corpus: 1, verdicts: [{ verdict_id: "v1", submission_id: "sub", corpus_version: 1, outcome: "pass", evaluated_at: "2026-01-01T00:00:00.000Z", failing_walks: [] as { walk_id: string }[] }], evaluations: 0 };
	const index = {
		contractRegistry: () => ({
			getPin: async () => ({ digest: contractArtefactDigest(canonicalContractJson(state.body)), contract_major: 1, table_version: "1" }),
			corpora: async () => Array.from({ length: state.corpus }, (_, at) => ({ corpus_version: at + 1 })),
			snapshot: async () => ({ mappings: [] }),
		}),
		conformance: () => ({
			submissions: async () => [{ submission_id: "sub", table_name: "t", table_body: state.body }],
			verdicts: async () => state.verdicts,
			evaluate: async (_id: string, ref: { corpus_version: number }) => {
				state.evaluations += 1;
				state.verdicts.push({ verdict_id: `v${ref.corpus_version}`, submission_id: "sub", corpus_version: ref.corpus_version, outcome: "pass", evaluated_at: "2026-01-02T00:00:00.000Z", failing_walks: [] });
			},
		}),
	} as unknown as Substrate["index"];
	return { state, index };
}

describe("CF-LOOPS-14", () => {
	test("Given a new corpus and a table that still passes, when the sweep runs, then claims never see corpus-stale.", async () => {
		const { state, index } = registry();
		const w = world([certificationModule], { substrate: { index }, config });
		state.corpus = 2;
		expect(await certificationGrace(await w.server(), binding)).toBe(true);
		await w.harness.sweep();
		const [record] = await w.harness.features.list(CERTIFICATION);
		expect(record?.state).toBe("certified");
		expect(state.verdicts.some((verdict) => verdict.corpus_version === 2 && verdict.outcome === "pass")).toBe(true);
	});

	test("Given two instances evaluating one pin, when both finish, then one certification holds one verdict id.", async () => {
		const { state, index } = registry();
		const w = world([certificationModule], { substrate: { index }, config });
		state.corpus = 2;
		await Promise.all([w.harness.sweep(), w.harness.sweep()]);
		const records = await w.harness.features.list<{ verdictId?: string }>(CERTIFICATION);
		expect(records.map((record) => record.data.verdictId)).toEqual(["v2"]);
		expect(state.evaluations).toBe(1);
	});
});

async function granted() {
	const fsmContractStatus = (async () => ({ status: 200, body: { ok: true, status: "non-conformant", project: "p", table_name: "t", contract_id: "loop-contract", pin: null } })) as unknown as Substrate["fsmContractStatus"];
	const w = world([waiverModule], { substrate: { fsmContractStatus } });
	const made = await w.harness.create(runner, WAIVER, { repo: "acme/app", refusedStatus: "non-conformant", reason: "hotfix" });
	if (!made.ok) throw new Error(made.error);
	expect((await w.harness.act(runner, WAIVER, made.record.key, "grant", { ttlSeconds: 600 })).ok).toBe(false);
	expect((await w.harness.act(operator, WAIVER, made.record.key, "grant", { ttlSeconds: 600 })).ok).toBe(true);
	return { w, key: made.record.key };
}

describe("CF-LOOPS-15", () => {
	test("Given a granted waiver for one repository, when a claim runs there, then it proceeds with an advisory and other repositories stay gated.", async () => {
		const { w, key } = await granted();
		const context = await w.server();
		expect(await waiverFor(context, "acme/app", "non-conformant", null)).toBe(key);
		expect(await waiverFor(context, "acme/other", "non-conformant", null)).toBeNull();
	});

	test("Given expiry and a claim at the same instant, when the claim checks, then an expired waiver admits nothing.", async () => {
		const { w } = await granted();
		w.advance(600);
		expect(await waiverFor(await w.server(), "acme/app", "non-conformant", null)).toBeNull();
	});
});

describe("CF-LOOPS-16", () => {
	test("Given a pinned table with no edge from review to queued, when a bound loop records one, then drift is detected with the pin digest.", async () => {
		const { state, index } = registry();
		const w = world([driftModule], { substrate: { index }, config });
		w.graphs.set("g1", graph("g1", [{}], "acme/app"));
		await w.harness.observe(w.transition("g1", "n1", 1, "review", "queued"));
		const [record] = await w.harness.features.list<DriftData>(DRIFT);
		expect(record?.state).toBe("detected");
		expect(record?.data.pinDigest).toBe(contractArtefactDigest(canonicalContractJson(state.body)));
	});

	test("Given a re-pin while the event is being checked, when the sweep reruns, then the record is judged against the pin current at confirmation and names it.", async () => {
		const { state, index } = registry();
		const w = world([driftModule], { substrate: { index }, config });
		w.graphs.set("g1", graph("g1", [{}], "acme/app"));
		w.transition("g1", "n1", 1, "review", "queued");
		await scanDrift(await w.server(), "g1");
		state.body = table(2);
		await w.harness.sweep();
		const [record] = await w.harness.features.list<DriftData>(DRIFT);
		expect(record?.state).toBe("confirmed");
		expect(record?.data.judgedPinDigest).toBe(contractArtefactDigest(canonicalContractJson(table(2))));
	});
});
