import { describe, expect, test } from "bun:test";
import { HindsightFake } from "./hindsight-fake.ts";
import {
	linkBanks,
	listTopology,
	parseBankName,
	type BankLinkInput,
	type BankNeighbourRow,
	type BankPolicy,
	type MemoryBank,
	type MemoryBankEdge,
	type MemoryBankStore,
} from "./memory-banks.ts";
import { recallMemories, type RecallDeps, type RecallReply } from "./memory-recall.ts";

class Store implements MemoryBankStore {
	readonly banks = new Map<string, MemoryBank>();
	readonly edges = new Map<string, MemoryBankEdge>();
	async readMemoryBanks(names: readonly string[]) {
		return names.flatMap((name) => this.banks.get(name) ?? []);
	}
	async createMemoryBank(bank: Omit<MemoryBank, "created_at">) {
		if (!this.banks.has(bank.bank)) this.banks.set(bank.bank, { ...bank, created_at: "" });
	}
	async updateMemoryBank(name: string, patch: { readers?: string[]; mission?: string }) {
		const bank = this.banks.get(name);
		if (bank !== undefined) this.banks.set(name, { ...bank, ...patch });
	}
	async upsertMemoryBankEdge(edge: Omit<MemoryBankEdge, "created_at">) {
		this.edges.set(`${edge.from_bank} ${edge.to_bank} ${edge.kind}`, { ...edge, created_at: "" });
	}
	async listMemoryBanks() {
		return [...this.banks.values()];
	}
	async listMemoryBankEdges() {
		return [...this.edges.values()];
	}
	neighbours = async (from: readonly string[]): Promise<BankNeighbourRow[]> =>
		[...this.edges.values()].flatMap((edge) => {
			const bank = this.banks.get(edge.to_bank);
			return bank !== undefined && from.includes(edge.from_bank) ? [{ ...edge, bank_kind: bank.kind, repo: bank.repo, readers: bank.readers }] : [];
		});
}

const POLICY: BankPolicy = { mode: "enforce", grants: [], prefix: "sub-" };
const OMP = { writer: "omp", isOperator: false };
const MUSE = { writer: "muse", isOperator: false };

const link = (store: Store, caller: typeof OMP, input: Omit<BankLinkInput, "kind"> & { kind?: BankLinkInput["kind"] }) =>
	linkBanks(store, POLICY, caller, { kind: "informs", ...input });

function fakeWith(banks: readonly string[]): HindsightFake {
	const fake = new HindsightFake();
	for (const bank of banks) fake.seed(bank, [{ id: bank, text: `memory of ${bank}`, document_id: bank, tags: [], metadata: {} }]);
	return fake;
}

async function recall(fake: HindsightFake, surface: string, topology?: RecallDeps["topology"]): Promise<RecallReply> {
	const reply = await recallMemories(
		{ config: { url: "http://hindsight.test", apiKey: "k", bankPrefix: "sub-" }, banks: null, fetchImpl: fake.fetch, ...(topology === undefined ? {} : { topology }) },
		"q",
		surface,
	);
	return { ...reply, results: reply.results.map(({ asOf: _asOf, ...hit }) => hit) };
}

const banksOf = (reply: RecallReply): string[] => reply.results.map((hit) => hit.bank).sort();

describe("parseBankName", () => {
	test("accepts surface, repo and topic banks", () => {
		expect(parseBankName("sub-omp", "sub-")).toMatchObject({ kind: "surface", surface: "omp" });
		expect(parseBankName("sub-repo-acme--web.app_2", "sub-")).toMatchObject({ kind: "repo", repo: "acme/web.app_2" });
		expect(parseBankName("sub-topic-release-train", "sub-")).toMatchObject({ kind: "topic" });
	});

	test.each([
		"omp",
		"pd-seat",
		"_sub-omp",
		"sub-_omp",
		"sub-nobody",
		"sub-guest-a",
		"sub-repo-acme",
		"sub-repo-acme--",
		"sub-repo---web",
		"sub-repo-_acme--web",
		"sub-repo-acme--_web",
		"sub-repo-acme--..",
		"sub-repo-acme--a/b",
		"sub-repo-Acme--web",
		"sub-topic-",
		"sub-topic-_a",
		"sub-topic-a--b",
		`sub-topic-${"a".repeat(54)}`,
	])("rejects %s", (name) => {
		expect(parseBankName(name, "sub-")).toHaveProperty("problem");
	});

	test("a name of exactly 63 characters is accepted", () => {
		expect(parseBankName(`sub-topic-${"a".repeat(53)}`, "sub-")).toMatchObject({ kind: "topic" });
	});
});

describe("linkBanks", () => {
	test("refuses with the flag off, without a grant, and for a guest, writing nothing", async () => {
		const store = new Store();
		const input = { from_bank: "sub-omp", to_bank: "sub-topic-a", kind: "informs" } as const;
		expect(await linkBanks(store, { ...POLICY, mode: "off" }, OMP, input)).toMatchObject({ ok: false, reason: "bank-topology-disabled" });
		for (const writer of ["unknown", "guest-visitor"]) {
			expect(await linkBanks(store, POLICY, { writer, isOperator: false }, input)).toMatchObject({ ok: false, reason: "not-granted" });
		}
		expect(store.banks.size + store.edges.size).toBe(0);
	});

	test("only the owner links from a bank or sets its readers", async () => {
		const store = new Store();
		expect((await link(store, OMP, { from_bank: "sub-topic-a", to_bank: "sub-topic-b" })).ok).toBe(true);
		for (const input of [
			{ from_bank: "sub-omp", to_bank: "sub-topic-c" },
			{ from_bank: "sub-topic-a", to_bank: "sub-topic-c" },
			{ from_bank: "sub-muse", to_bank: "sub-topic-b", to_readers: ["muse"] },
			{ from_bank: "sub-muse", to_bank: "sub-omp", to_readers: ["muse"] },
		]) {
			expect(await link(store, MUSE, input)).toMatchObject({ ok: false, reason: "not-owner" });
		}
		expect(store.banks.get("sub-topic-b")?.readers).toEqual(["omp"]);
		expect(store.edges.size).toBe(1);
	});

	test("a link to another surface's unregistered bank does not register it", async () => {
		const store = new Store();
		expect((await link(store, MUSE, { from_bank: "sub-muse", to_bank: "sub-omp" })).ok).toBe(true);
		expect(store.banks.has("sub-omp")).toBe(false);
	});

	test("a repo bank outside the caller's grant is refused", async () => {
		const reply = await linkBanks(new Store(), POLICY, { ...OMP, granted: () => false }, { from_bank: "sub-omp", to_bank: "sub-repo-acme--web", kind: "depends_on" });
		expect(reply).toMatchObject({ ok: false, reason: "repo-not-granted" });
	});

	test("list shows a non-operator only the banks it owns or may read", async () => {
		const store = new Store();
		await link(store, OMP, { from_bank: "sub-omp", to_bank: "sub-topic-private" });
		await link(store, OMP, { from_bank: "sub-omp", to_bank: "sub-topic-shared", to_readers: ["omp", "muse"] });
		const seen = await listTopology(store, POLICY, MUSE);
		expect(seen.ok && seen.banks.map((bank) => bank.bank)).toEqual(["sub-topic-shared"]);
		expect(seen.ok && seen.edges).toEqual([]);
	});
});

describe("recall along bank edges", () => {
	async function linked(): Promise<{ store: Store; fake: HindsightFake }> {
		const store = new Store();
		await link(store, OMP, { from_bank: "sub-omp", to_bank: "sub-topic-a", kind: "depends_on" });
		return { store, fake: fakeWith(["sub-omp", "sub-topic-a"]) };
	}

	test("shadow leaves the reply as off gives it and counts the banks it would add", async () => {
		const { store, fake } = await linked();
		const off = await recall(fake, "omp");
		const counted: number[] = [];
		const shadow = await recall(fake, "omp", { mode: "shadow", neighbours: store.neighbours, onShadow: (n) => counted.push(n) });
		expect(banksOf(off)).toEqual(["sub-omp"]);
		expect(shadow).toEqual(off);
		expect(counted).toEqual([1]);
		expect(fake.requests.some((request) => request.path.includes("sub-topic-a"))).toBe(false);
	});

	test("enforce reads the linked bank and labels its hits", async () => {
		const { store, fake } = await linked();
		const reply = await recall(fake, "omp", { mode: "enforce", neighbours: store.neighbours });
		expect(reply.degraded).toBe(false);
		expect(banksOf(reply)).toEqual(["sub-omp", "sub-topic-a"]);
		expect(reply.results.find((hit) => hit.bank === "sub-topic-a")).toMatchObject({ bank_kind: "topic", via_edge: { from_bank: "sub-omp", kind: "depends_on" } });
		expect(reply.results.find((hit) => hit.bank === "sub-omp")?.via_edge).toBeUndefined();
	});

	test("enforce adds a bank only for a listed reader", async () => {
		const store = new Store();
		await link(store, MUSE, { from_bank: "sub-muse", to_bank: "sub-omp" });
		await link(store, OMP, { from_bank: "sub-topic-a", to_bank: "sub-omp" });
		const fake = fakeWith(["sub-muse", "sub-omp"]);
		const topology = { mode: "enforce" as const, neighbours: store.neighbours };
		expect(banksOf(await recall(fake, "muse", topology))).toEqual(["sub-muse"]);
		await link(store, OMP, { from_bank: "sub-topic-a", to_bank: "sub-omp", to_readers: ["muse"] });
		expect(banksOf(await recall(fake, "muse", topology))).toEqual(["sub-muse", "sub-omp"]);
	});

	test("enforce adds at most 4 banks, heaviest first, one hop", async () => {
		const store = new Store();
		const names = [1, 2, 3, 4, 5].map((n) => `sub-topic-t${n}`);
		for (const [index, to_bank] of names.entries()) await link(store, OMP, { from_bank: "sub-omp", to_bank, weight: (index + 1) / 10 });
		await link(store, OMP, { from_bank: "sub-topic-t5", to_bank: "sub-topic-far" });
		const reply = await recall(fakeWith(["sub-omp", ...names, "sub-topic-far"]), "omp", { mode: "enforce", neighbours: store.neighbours });
		expect(banksOf(reply)).toEqual(["sub-omp", "sub-topic-t2", "sub-topic-t3", "sub-topic-t4", "sub-topic-t5"]);
	});

	test("a guest surface gets no neighbour bank even when readers allow everyone", async () => {
		const store = new Store();
		await link(store, OMP, { from_bank: "sub-topic-a", to_bank: "sub-topic-b", to_readers: ["*"] });
		const fake = fakeWith(["sub-topic-a", "sub-topic-b"]);
		const reply = await recallMemories(
			{ config: { url: "http://hindsight.test", apiKey: "k", bankPrefix: "sub-" }, banks: ["sub-topic-a"], fetchImpl: fake.fetch, topology: { mode: "enforce", neighbours: store.neighbours } },
			"q",
			"guest-visitor",
		);
		expect(banksOf(reply)).toEqual(["sub-topic-a"]);
	});

	test("a linked bank Hindsight does not hold yet is not an outage", async () => {
		const { store } = await linked();
		const reply = await recall(fakeWith(["sub-omp"]), "omp", { mode: "enforce", neighbours: store.neighbours });
		expect(reply.degraded).toBe(false);
		expect(banksOf(reply)).toEqual(["sub-omp"]);
	});

	test("an unreadable edge table keeps the configured banks and says so", async () => {
		const reply = await recall(fakeWith(["sub-omp"]), "omp", {
			mode: "enforce",
			neighbours: async () => {
				throw new Error("index down");
			},
		});
		expect(banksOf(reply)).toEqual(["sub-omp"]);
		expect(reply.degraded).toBe(true);
		expect(reply.reason).toContain("topology");
	});
});
