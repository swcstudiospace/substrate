/**
 * Plans and applies the ct2 bank tree: creates the Hindsight banks that are missing, sets their missions, and writes
 * the missing edges through {@link linkBanks} as the operator. Nothing is deleted, and an existing bank or edge that
 * differs is reported as drift, never overwritten.
 */
import { linkBanks, type BankCaller, type BankPolicy, type MemoryBankStore } from "../memory-banks.ts";
import { bankConfig, ensureBank, listBanks, send, type FetchLike, type HindsightConfig } from "../planes/hindsight.ts";
import { BANK_TREE, hierarchyEdges, surfaceEdges, treeBankName, treeProblems, type TreeEdge } from "./bank-tree.ts";

/** The most edges read back to judge which are missing. */
const EDGE_READ_LIMIT = 2000;

export interface ProvisionDeps {
	config: HindsightConfig;
	/** Null without the index: Hindsight banks are still planned, edges are not. */
	store: MemoryBankStore | null;
	policy: BankPolicy;
	caller: BankCaller;
	/** Surfaces whose `<prefix><surface>` bank is linked into the tree. */
	surfaces: readonly string[];
	fetchImpl?: FetchLike;
}

export interface ProvisionPlan {
	create: string[];
	links: TreeEdge[];
	drift: string[];
	/** Tree banks already registered in the store: their mission and readers are left as they are. */
	registered: string[];
}

export interface ProvisionResult {
	created: string[];
	linked: number;
	drift: string[];
	failed: string[];
}

/** Reads only. Throws when the tree is invalid or the Hindsight bank list cannot be read. */
export async function planBankTree(deps: ProvisionDeps): Promise<ProvisionPlan> {
	const { config, store, policy, surfaces, fetchImpl = fetch } = deps;
	const problems = treeProblems(BANK_TREE, policy.prefix);
	if (problems.length > 0) throw new Error(`invalid bank tree: ${problems.join("; ")}`);
	const listed = await listBanks(config, fetchImpl);
	if (!listed.ok) throw new Error(listed.error.message);
	const existing = new Set(listed.value.banks.map((bank) => bank.bank_id));
	const drift: string[] = [];
	if (listed.value.truncated) drift.push("the Hindsight bank list was truncated: some banks planned as missing may exist");
	const tree = BANK_TREE.map((node) => ({ name: treeBankName(policy.prefix, node.key), mission: node.mission }));
	const create = tree.filter((bank) => !existing.has(bank.name)).map((bank) => bank.name);
	for (const bank of tree) {
		if (!existing.has(bank.name)) continue;
		const current = await bankConfig(config, bank.name, fetchImpl);
		if (!current.ok) drift.push(`${bank.name}: config unreadable (${current.error.kind})`);
		else if (current.value.retain_extraction_mode !== "chunks") drift.push(`${bank.name}: retain_extraction_mode is not chunks`);
	}
	if (store === null) {
		drift.push("no index: registrations and edges not checked");
		return { create, links: [], drift, registered: [] };
	}
	const rows = await store.readMemoryBanks(tree.map((bank) => bank.name));
	for (const row of rows) {
		if (!row.readers.includes("*")) drift.push(`${row.bank}: not readable by every surface`);
		const wanted = tree.find((bank) => bank.name === row.bank)?.mission;
		if (row.mission !== null && row.mission !== wanted) drift.push(`${row.bank}: registered mission differs`);
	}
	const desired = [...hierarchyEdges(policy.prefix), ...surfaceEdges(policy.prefix, surfaces)];
	const names = [...new Set(desired.flatMap((edge) => [edge.from_bank, edge.to_bank]))];
	const held = await store.listMemoryBankEdges(names, EDGE_READ_LIMIT);
	const links: TreeEdge[] = [];
	for (const edge of desired) {
		const found = held.find((row) => row.from_bank === edge.from_bank && row.to_bank === edge.to_bank && row.kind === "informs");
		if (found === undefined) links.push(edge);
		else if (found.weight !== edge.weight) drift.push(`${edge.from_bank} -> ${edge.to_bank}: weight is ${found.weight}, planned ${edge.weight}`);
	}
	return { create, links, drift, registered: rows.map((row) => row.bank) };
}

export async function applyBankTree(deps: ProvisionDeps): Promise<ProvisionResult> {
	const { config, store, policy, caller, fetchImpl = fetch } = deps;
	const plan = await planBankTree(deps);
	const result: ProvisionResult = { created: [], linked: 0, drift: plan.drift, failed: [] };
	const missions = new Map(BANK_TREE.map((node) => [treeBankName(policy.prefix, node.key), node.mission]));
	for (const bank of plan.create) {
		const ensured = await ensureBank(config, bank, fetchImpl);
		if (!ensured.ok) {
			result.failed.push(`${bank}: ${ensured.error.message}`);
			continue;
		}
		if (!ensured.value.created) continue;
		result.created.push(bank);
		const set = await send(config, "PATCH", `/v1/default/banks/${encodeURIComponent(bank)}/config`, { updates: { reflect_mission: missions.get(bank) } }, { fetchImpl, timeoutMs: 4000 });
		if (!set.ok || set.value.status !== 200) result.failed.push(`${bank}: mission not set`);
	}
	const unregistered = (bank: string): boolean => missions.has(bank) && !plan.registered.includes(bank);
	for (const edge of plan.links) {
		const reply = await linkBanks(store, policy, caller, {
			...edge,
			kind: "informs",
			...(unregistered(edge.from_bank) ? { from_readers: ["*"] } : {}),
			...(unregistered(edge.to_bank) ? { to_readers: ["*"], mission: missions.get(edge.to_bank) } : {}),
		});
		if (reply.ok) result.linked += 1;
		else result.failed.push(`${edge.from_bank} -> ${edge.to_bank}: ${reply.reason}`);
	}
	return result;
}
