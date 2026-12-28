import { beforeEach, describe, expect, test } from "bun:test";
import { HindsightFake } from "../hindsight-fake.ts";
import type { MemoryBank, MemoryBankEdge, MemoryBankLinkWrite, MemoryBankStore } from "../memory-banks.ts";
import { clearEnsuredBanks } from "../planes/hindsight.ts";
import { applyBankTree, planBankTree, type ProvisionDeps } from "./bank-provision.ts";
import { BANK_TREE } from "./bank-tree.ts";

class Store implements MemoryBankStore {
	readonly banks = new Map<string, MemoryBank>();
	readonly edges: MemoryBankEdge[] = [];
	async readMemoryBanks(names: readonly string[]): Promise<MemoryBank[]> {
		return names.flatMap((name) => this.banks.get(name) ?? []);
	}
	async writeMemoryBankLink(write: MemoryBankLinkWrite): Promise<boolean> {
		for (const bank of write.create) if (!this.banks.has(bank.bank)) this.banks.set(bank.bank, { ...bank, created_at: "" });
		for (const patch of write.updates) {
			const row = this.banks.get(patch.bank);
			if (row !== undefined) this.banks.set(patch.bank, { ...row, readers: patch.readers ?? row.readers, mission: patch.mission ?? row.mission });
		}
		this.edges.push({ ...write.edge, created_at: "" });
		return true;
	}
	async listMemoryBanks(): Promise<MemoryBank[]> {
		return [...this.banks.values()];
	}
	async listMemoryBankEdges(): Promise<MemoryBankEdge[]> {
		return this.edges;
	}
}

function setup(): { fake: HindsightFake; store: Store; deps: ProvisionDeps } {
	const fake = new HindsightFake();
	const store = new Store();
	const deps: ProvisionDeps = {
		config: { url: "http://fake", apiKey: "test-bearer", bankPrefix: "sub-" },
		store,
		policy: { mode: "shadow", grants: [], prefix: "sub-", fanout: [] },
		caller: { writer: "substrate", isOperator: true },
		surfaces: ["omp"],
		fetchImpl: fake.fetch,
	};
	return { fake, store, deps };
}

beforeEach(clearEnsuredBanks);

describe("provisioning the bank tree", () => {
	test("plan lists what is missing and writes nothing", async () => {
		const { fake, store, deps } = setup();
		const plan = await planBankTree(deps);
		expect(plan.create.length).toBe(27);
		// 21 leaves link twice, 5 areas once, one surface four times.
		expect(plan.links.length).toBe(51);
		expect(fake.requests.every((request) => request.method === "GET")).toBe(true);
		expect(store.edges).toEqual([]);
	});

	test("apply creates the banks in chunks mode with readable registrations, and a second run changes nothing", async () => {
		const { fake, store, deps } = setup();
		const first = await applyBankTree(deps);
		expect(first).toMatchObject({ linked: 51, failed: [] });
		expect(first.created.length).toBe(27);
		expect(fake.banks.get("sub-topic-ct2-tools")?.mode).toBe("chunks");
		expect(fake.banks.has("sub-omp")).toBe(false);
		expect(store.banks.get("sub-topic-ct2-tools")?.readers).toEqual(["*"]);
		expect(store.banks.get("sub-topic-ct2-continuum")).toMatchObject({ readers: ["*"], mission: BANK_TREE[0]?.mission });
		expect(store.banks.get("sub-omp")?.readers).toEqual(["omp"]);
		expect(await applyBankTree(deps)).toEqual({ created: [], linked: 0, drift: [], failed: [] });
	});

	test("reports drift and leaves the differing bank and edge alone, deleting nothing", async () => {
		const { fake, store, deps } = setup();
		await applyBankTree(deps);
		const bank = fake.banks.get("sub-topic-ct2-docs");
		if (bank !== undefined) bank.mode = "concise";
		const edge = store.edges[0] as MemoryBankEdge;
		edge.weight = 0.1;
		const again = await applyBankTree(deps);
		expect(again.drift.length).toBe(2);
		expect(bank?.mode).toBe("concise");
		expect(edge.weight).toBe(0.1);
		expect(fake.requests.some((request) => request.method === "DELETE")).toBe(false);
	});
});
