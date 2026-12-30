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
	type MemoryBankLinkWrite,
	type MemoryBankStore,
} from "./memory-banks.ts";
import { recallMemories, type RecallDeps, type RecallReply } from "./memory-recall.ts";

class Store implements MemoryBankStore {
	readonly banks = new Map<string, MemoryBank>();
	readonly edges = new Map<string, MemoryBankEdge>();
	async readMemoryBanks(names: readonly string[]) {
		return names.flatMap((name) => this.banks.get(name) ?? []);
	}
	async writeMemoryBankLink(write: MemoryBankLinkWrite) {
		for (const bank of write.create) if (!this.banks.has(bank.bank)) this.banks.set(bank.bank, { ...bank, created_at: "" });
		for (const { bank: name, ...patch } of write.updates) {
			const bank = this.banks.get(name);
			if (bank !== undefined) this.banks.set(name, { ...bank, ...patch });
		}
		const { edge } = write;
		this.edges.set(`${edge.from_bank} ${edge.to_bank} ${edge.kind}`, { ...edge, created_at: "" });
		return true;
	}
	async listMemoryBanks(reader: string | null, limit: number, after = "") {
		return [...this.banks.values()]
			.filter((bank) => bank.bank.localeCompare(after) > 0)
			.filter((bank) => reader === null || bank.created_by === reader || bank.readers.includes(reader) || bank.readers.includes("*"))
			.sort((a, b) => a.bank.localeCompare(b.bank))
			.slice(0, limit);
	}
	async listMemoryBankEdges(among: readonly string[] | null, limit: number) {
		return [...this.edges.values()].filter((edge) => among === null || (among.includes(edge.from_bank) && among.includes(edge.to_bank))).slice(0, limit);
	}
	neighbours = async (from: readonly string[]): Promise<BankNeighbourRow[]> =>
		[...this.edges.values()].flatMap((edge) => {
			const bank = this.banks.get(edge.to_bank);
			return bank !== undefined && from.includes(edge.from_bank) ? [{ ...edge, bank_kind: bank.kind, repo: bank.repo, readers: bank.readers }] : [];
		});
}

const POLICY: BankPolicy = { mode: "enforce", grants: [], prefix: "sub-", fanout: [] };
const OMP = { writer: "omp", isOperator: false };
const MUSE = { writer: "muse", isOperator: false };
/** An operator acting as omp: the repo and topic banks it registers are omp's. */
const ADMIN = { writer: "omp", isOperator: true };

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
		expect((await link(store, ADMIN, { from_bank: "sub-topic-a", to_bank: "sub-topic-b" })).ok).toBe(true);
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

	test("only an operator registers a repo or topic bank", async () => {
		const store = new Store();
		for (const input of [
			{ from_bank: "sub-topic-releases", to_bank: "sub-omp" },
			{ from_bank: "sub-repo-acme--web", to_bank: "sub-omp" },
			{ from_bank: "sub-omp", to_bank: "sub-topic-releases", to_readers: ["*"] },
			{ from_bank: "sub-omp", to_bank: "sub-repo-acme--web", mission: "mine" },
		]) {
			expect(await link(store, OMP, input)).toMatchObject({ ok: false, reason: "not-owner" });
		}
		expect(store.banks.size + store.edges.size).toBe(0);
		// A link to the unregistered name is stored, and still claims nothing.
		expect((await link(store, OMP, { from_bank: "sub-omp", to_bank: "sub-topic-releases" })).ok).toBe(true);
		expect(store.banks.has("sub-topic-releases")).toBe(false);
	});

	test("only an operator links from, or sets the readers of, a bank every recall reads", async () => {
		const store = new Store();
		const policy = { ...POLICY, fanout: ["sub-topic-releases"] };
		for (const input of [
			{ from_bank: "sub-topic-releases", to_bank: "sub-omp" },
			{ from_bank: "sub-omp", to_bank: "sub-topic-releases", to_readers: ["*"] },
		]) {
			expect(await linkBanks(store, policy, OMP, { kind: "informs", ...input })).toMatchObject({ ok: false, reason: "not-owner" });
		}
		expect(store.banks.size + store.edges.size).toBe(0);
		const operator = { ...MUSE, isOperator: true };
		expect((await linkBanks(store, policy, operator, { from_bank: "sub-topic-releases", to_bank: "sub-omp", kind: "informs" })).ok).toBe(true);
	});

	test("list shows a non-operator only the banks it owns or may read, and the edges between them", async () => {
		const store = new Store();
		await link(store, ADMIN, { from_bank: "sub-omp", to_bank: "sub-topic-private" });
		await link(store, ADMIN, { from_bank: "sub-omp", to_bank: "sub-topic-shared", to_readers: ["omp", "muse"] });
		const seen = await listTopology(store, POLICY, MUSE);
		expect(seen.ok && seen.banks.map((bank) => bank.bank)).toEqual(["sub-topic-shared"]);
		expect(seen.ok && seen.edges).toEqual([]);
		// The linker loses sight of an edge whose target stops listing it.
		await link(store, MUSE, { from_bank: "sub-muse", to_bank: "sub-omp" });
		await link(store, OMP, { from_bank: "sub-omp", to_bank: "sub-muse" });
		const own = await listTopology(store, POLICY, OMP);
		expect(own.ok && own.edges.map((edge) => edge.to_bank).sort()).toEqual(["sub-topic-private", "sub-topic-shared"]);
	});

	test("a list cut at its limit says so, and other surfaces' banks do not use the limit up", async () => {
		const store = new Store();
		const bank = (name: string, owner: string): MemoryBank => ({ bank: name, kind: "topic", repo: null, mission: null, readers: [owner], created_by: owner, created_at: "" });
		for (let n = 0; n < 501; n += 1) store.banks.set(`sub-topic-a${n}`, bank(`sub-topic-a${n}`, "omp"));
		store.banks.set("sub-topic-z", bank("sub-topic-z", "muse"));
		const muse = await listTopology(store, POLICY, MUSE);
		expect(muse.ok && muse.banks.map((row) => row.bank)).toEqual(["sub-topic-z"]);
		expect(muse.ok && muse.truncated).toBeUndefined();
		const omp = await listTopology(store, POLICY, OMP);
		expect(omp.ok && omp.banks.length).toBe(500);
		expect(omp.ok && omp.truncated).toBe(true);
	});
});

describe("topology bounds and claims", () => {
	test("banks of ungranted repositories do not use the list limit up", async () => {
		const store = new Store();
		const bank = (name: string, repo: string | null): MemoryBank => ({ bank: name, kind: repo === null ? "topic" : "repo", repo, mission: null, readers: ["omp"], created_by: "omp", created_at: "" });
		for (let n = 0; n < 600; n += 1) store.banks.set(`sub-repo-acme--a${n}`, bank(`sub-repo-acme--a${n}`, `acme/a${n}`));
		store.banks.set("sub-topic-z", bank("sub-topic-z", null));
		const reply = await listTopology(store, POLICY, { ...OMP, granted: () => false });
		expect(reply.ok && reply.banks.map((row) => row.bank)).toEqual(["sub-topic-z"]);
		expect(reply.ok && reply.truncated).toBeUndefined();
	});

	test("an edge written before a bank entered the fan-out is followed only if an operator wrote it", async () => {
		const store = new Store();
		await link(store, ADMIN, { from_bank: "sub-topic-shared", to_bank: "sub-topic-vetted", to_readers: ["*"] });
		await link(store, ADMIN, { from_bank: "sub-omp", to_bank: "sub-topic-planted", to_readers: ["*"] });
		await link(store, OMP, { from_bank: "sub-topic-shared", to_bank: "sub-topic-planted" });
		const fake = fakeWith(["sub-topic-shared", "sub-topic-planted", "sub-topic-vetted"]);
		const reply = await recallMemories(
			{ config: { url: "http://hindsight.test", apiKey: "k", bankPrefix: "sub-" }, banks: ["sub-topic-shared"], fetchImpl: fake.fetch, topology: { mode: "enforce", neighbours: store.neighbours } },
			"q",
			"codex",
		);
		expect(banksOf(reply)).toEqual(["sub-topic-shared", "sub-topic-vetted"]);
	});

	test("an operator closes a bank to edges; a token without a surface cannot", async () => {
		const store = new Store();
		await link(store, ADMIN, { from_bank: "sub-topic-a", to_bank: "sub-topic-b", to_readers: ["*"] });
		const close = { from_bank: "sub-muse", to_bank: "sub-topic-b", kind: "informs" as const, to_readers: [] };
		expect(await linkBanks(store, POLICY, { writer: "unknown", isOperator: true }, close)).toMatchObject({ ok: false, reason: "not-granted" });
		expect((await linkBanks(store, POLICY, { ...MUSE, isOperator: true }, close)).ok).toBe(true);
		expect(store.banks.get("sub-topic-b")?.readers).toEqual([]);
	});

	test("a guest recall looks no edges up and is not counted", async () => {
		let lookups = 0;
		const counted: Array<number | null> = [];
		await recallMemories(
			{
				config: { url: "http://hindsight.test", apiKey: "k", bankPrefix: "sub-" },
				banks: ["sub-topic-a"],
				fetchImpl: fakeWith(["sub-topic-a"]).fetch,
				topology: {
					mode: "shadow",
					neighbours: async () => {
						lookups += 1;
						return [];
					},
					onShadow: (n) => counted.push(n),
				},
			},
			"q",
			"guest-visitor",
		);
		expect([lookups, counted]).toEqual([0, []]);
	});
});

describe("recall along bank edges", () => {
	async function linked(): Promise<{ store: Store; fake: HindsightFake }> {
		const store = new Store();
		await link(store, ADMIN, { from_bank: "sub-omp", to_bank: "sub-topic-a", kind: "depends_on" });
		return { store, fake: fakeWith(["sub-omp", "sub-topic-a"]) };
	}

	test("shadow leaves the reply as off gives it and counts the banks it would add", async () => {
		const { store, fake } = await linked();
		const off = await recall(fake, "omp");
		const counted: Array<number | null> = [];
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
		// muse's bank is sub-claude-code since the SUBSTRATE-351 surface alias; the edge is muse's own.
		await link(store, ADMIN, { from_bank: "sub-claude-code", to_bank: "sub-omp" });
		await link(store, ADMIN, { from_bank: "sub-topic-a", to_bank: "sub-omp" });
		const fake = fakeWith(["sub-claude-code", "sub-omp"]);
		const topology = { mode: "enforce" as const, neighbours: store.neighbours };
		expect(banksOf(await recall(fake, "muse", topology))).toEqual(["sub-claude-code"]);
		await link(store, ADMIN, { from_bank: "sub-topic-a", to_bank: "sub-omp", to_readers: ["muse"] });
		expect(banksOf(await recall(fake, "muse", topology))).toEqual(["sub-claude-code", "sub-omp"]);
	});

	test("enforce adds at most 4 banks, heaviest first, one hop", async () => {
		const store = new Store();
		const names = [1, 2, 3, 4, 5].map((n) => `sub-topic-t${n}`);
		for (const [index, to_bank] of names.entries()) await link(store, ADMIN, { from_bank: "sub-omp", to_bank, weight: (index + 1) / 10 });
		await link(store, ADMIN, { from_bank: "sub-topic-t5", to_bank: "sub-topic-far" });
		const reply = await recall(fakeWith(["sub-omp", ...names, "sub-topic-far"]), "omp", { mode: "enforce", neighbours: store.neighbours });
		expect(banksOf(reply)).toEqual(["sub-omp", "sub-topic-t2", "sub-topic-t3", "sub-topic-t4", "sub-topic-t5"]);
	});

	test("a guest surface gets no neighbour bank even when readers allow everyone", async () => {
		const store = new Store();
		await link(store, ADMIN, { from_bank: "sub-topic-a", to_bank: "sub-topic-b", to_readers: ["*"] });
		const fake = fakeWith(["sub-topic-a", "sub-topic-b"]);
		const reply = await recallMemories(
			{ config: { url: "http://hindsight.test", apiKey: "k", bankPrefix: "sub-" }, banks: ["sub-topic-a"], fetchImpl: fake.fetch, topology: { mode: "enforce", neighbours: store.neighbours } },
			"q",
			"guest-visitor",
		);
		expect(banksOf(reply)).toEqual(["sub-topic-a"]);
	});

	test("shadow reports edges it could not read", async () => {
		const counted: Array<number | null> = [];
		const reply = await recall(fakeWith(["sub-omp"]), "omp", {
			mode: "shadow",
			neighbours: async () => {
				throw new Error("index down");
			},
			onShadow: (n) => counted.push(n),
		});
		expect(reply.degraded).toBe(false);
		expect(counted).toEqual([null]);
	});

	test("a neighbour bank's hit from a repository the caller is not granted is withheld", async () => {
		const { store } = await linked();
		const fake = fakeWith(["sub-omp"]);
		fake.seed("sub-topic-a", [{ id: "h", text: "repo memory", document_id: "h", tags: [], metadata: { repo: "acme/secret" } }]);
		const reply = await recallMemories(
			{ config: { url: "http://hindsight.test", apiKey: "k", bankPrefix: "sub-" }, banks: null, fetchImpl: fake.fetch, granted: () => false, topology: { mode: "enforce", neighbours: store.neighbours } },
			"q",
			"omp",
		);
		expect(banksOf(reply)).toEqual(["sub-omp"]);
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
