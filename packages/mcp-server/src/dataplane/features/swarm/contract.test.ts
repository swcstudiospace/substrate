import { describe, expect, test } from "bun:test";
import { ContractRegistry, InMemoryContractRegistryDriver } from "../../../loop-contract-registry.ts";
import type { Substrate } from "../../../service.ts";
import { testHarness } from "../../engine/testing.ts";
import { contractPin } from "./contract.ts";
import { agent, clock } from "./testkit.ts";

const ID = "CF-SWARM-12";
const host = agent("omp");
const stale = { name: "loop", version: "1.0", digest: "a".repeat(64), host: "alpha", runId: "r1" };

async function registry(): Promise<ContractRegistry> {
	const published = new ContractRegistry(new InMemoryContractRegistryDriver());
	await published.registerContractVersion({ contract_id: "loop", major: 1, minor: 0, admission: { admitted_by: "gate" } });
	await published.putGuard({ contract_id: "loop", contract_major: 1, guard_name: "evidence", spec: { required: true } });
	return published;
}

async function run(index: Substrate["index"]) {
	const h = testHarness([contractPin], { now: clock().now, substrate: { index } });
	const created = await h.create(host, ID, stale);
	if (!created.ok) throw new Error(created.error);
	const { key } = created.record;
	await h.act(host, ID, key, "verify", { runId: "r1" });
	return { h, key };
}

describe(ID, () => {
	test("Given a host with a stale file, when a run starts, then drift is reported with both digests.", async () => {
		const published = await registry();
		const { h, key } = await run({ contractRegistry: () => published } as unknown as Substrate["index"]);
		const record = await h.features.get<{ drift: { localDigest: string; registryDigest: string } | null }>(ID, key);
		expect(record?.state).toBe("drifted");
		expect(record?.data.drift?.localDigest).toBe(stale.digest);
		expect(record?.data.drift?.registryDigest).toMatch(/^[0-9a-f]{64}$/);
		expect(record?.data.drift?.registryDigest).not.toBe(stale.digest);
	});

	test("Given the registry is down, when a run starts, then it is not reported as conformant.", async () => {
		const { h, key } = await run(null);
		expect((await h.act(host, ID, key, "conform")).ok).toBe(false);
		const record = await h.features.get<{ unverified: boolean }>(ID, key);
		expect(record?.state).toBe("verifying");
		expect(record?.data.unverified).toBe(true);
	});

	test("a later run gets its own record instead of the earlier run's verdict", async () => {
		const published = await registry();
		const { h, key } = await run({ contractRegistry: () => published } as unknown as Substrate["index"]);
		const later = await h.create(host, ID, { ...stale, runId: "r2" });
		expect(later.ok && later.replayed).toBe(false);
		expect(later.ok && later.record.key).not.toBe(key);
		expect(later.ok && later.record.state).toBe("pinned");
	});
});
