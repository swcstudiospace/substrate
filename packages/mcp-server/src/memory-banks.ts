/**
 * Distributed memory banks and the directed edges between them (`HINDSIGHT_BANK_TOPOLOGY`, off by default).
 *
 * A bank is a surface's own (`sub-<surface>`), a repository's (`sub-repo-<owner>--<name>`) or a topic's
 * (`sub-topic-<slug>`). `memory_bank_link` records an edge `from_bank -> to_bank`; under `enforce`, a recall that reads
 * `from_bank` also reads `to_bank`, one hop only, when the registered `to_bank` lists the caller among its readers.
 *
 * Ownership: a surface bank belongs to its surface, a repo or topic bank to the surface that first registered it (an
 * operator may act for any owner). Only the owner of `from_bank` adds an edge from it, and only a bank's owner sets its
 * readers, so nobody widens what another surface reads or who reads another owner's bank.
 */
import { allowedForWriter, DEFAULT_GRANTS, type MemoryGrant } from "./memory-policy.ts";
import { redact } from "./redact.ts";
import { SURFACES } from "./types.ts";

export const BANK_EDGE_KINDS = ["derives_from", "depends_on", "same_repo", "same_topic", "supersedes", "informs"] as const;
export type BankEdgeKind = (typeof BANK_EDGE_KINDS)[number];
export type BankKind = "surface" | "repo" | "topic";
export type BankTopologyMode = "off" | "shadow" | "enforce";

export const MAX_BANK_NAME = 63;
/** The most banks one recall adds along edges. */
export const MAX_NEIGHBOUR_BANKS = 4;
const MAX_READERS = 64;
const MAX_MISSION = 500;
const MAX_EVIDENCE_REF = 300;
/** Surfaces with this prefix never read neighbour banks and never touch the topology. */
const GUEST_PREFIX = "guest-";

export interface MemoryBank {
	bank: string;
	kind: BankKind;
	/** `owner/name` for a repo bank, else null. */
	repo: string | null;
	mission: string | null;
	/** Surfaces that may read this bank over an edge; `*` is every known surface. */
	readers: string[];
	created_by: string;
	created_at: string;
}

export interface MemoryBankEdge {
	from_bank: string;
	to_bank: string;
	kind: BankEdgeKind;
	weight: number;
	evidence_ref: string | null;
	created_by: string;
	created_at: string;
}

/** One outgoing edge with what recall needs to know of its registered target bank. */
export interface BankNeighbourRow {
	from_bank: string;
	to_bank: string;
	kind: BankEdgeKind;
	weight: number;
	bank_kind: BankKind;
	repo: string | null;
	readers: string[];
}

export interface Neighbour {
	bank: string;
	bankKind: BankKind;
	via: { from_bank: string; kind: BankEdgeKind };
}

export interface MemoryBankStore {
	readMemoryBanks(banks: readonly string[]): Promise<MemoryBank[]>;
	/** Inserts the bank unless a row with its name exists. */
	createMemoryBank(bank: Omit<MemoryBank, "created_at">): Promise<void>;
	/** Sets the given fields; an absent one keeps its value. */
	updateMemoryBank(bank: string, patch: { readers?: string[]; mission?: string }): Promise<void>;
	upsertMemoryBankEdge(edge: Omit<MemoryBankEdge, "created_at">): Promise<void>;
	listMemoryBanks(): Promise<MemoryBank[]>;
	listMemoryBankEdges(): Promise<MemoryBankEdge[]>;
}

export type ParsedBank = { kind: BankKind; repo: string | null; surface: string | null } | { problem: string };

const REPO_OWNER = /^[a-z0-9](?:-?[a-z0-9])*$/;
const REPO_NAME = /^[a-z0-9.-][a-z0-9._-]*$/;
const TOPIC_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** What a bank name names, or why it is not a bank name. */
export function parseBankName(name: string, prefix: string): ParsedBank {
	if (name.length > MAX_BANK_NAME) return { problem: `a bank name is at most ${MAX_BANK_NAME} characters` };
	if (name.startsWith("_") || !name.startsWith(prefix)) return { problem: `a bank name starts with ${prefix}` };
	const rest = name.slice(prefix.length);
	if ((SURFACES as readonly string[]).includes(rest) && !rest.startsWith(GUEST_PREFIX)) return { kind: "surface", repo: null, surface: rest };
	if (rest.startsWith("repo-")) {
		const slug = rest.slice("repo-".length);
		const split = slug.indexOf("--");
		const owner = slug.slice(0, split);
		const repo = slug.slice(split + 2);
		if (split < 1 || !REPO_OWNER.test(owner) || !REPO_NAME.test(repo) || repo === "." || repo === "..") {
			return { problem: `a repo bank is ${prefix}repo-<owner>--<name>, lowercase, and neither part starts with _` };
		}
		return { kind: "repo", repo: `${owner}/${repo}`, surface: null };
	}
	if (rest.startsWith("topic-") && TOPIC_SLUG.test(rest.slice("topic-".length))) return { kind: "topic", repo: null, surface: null };
	return { problem: `a bank is ${prefix}<surface>, ${prefix}repo-<owner>--<name> or ${prefix}topic-<slug>` };
}

/**
 * The banks a recall over `base` adds: targets of one outgoing edge whose readers allow `surface`, heaviest edge first,
 * each once, at most {@link MAX_NEIGHBOUR_BANKS}. A guest surface and an unauthenticated caller get none.
 */
export function selectNeighbours(
	rows: readonly BankNeighbourRow[],
	base: readonly string[],
	surface: string | null,
	granted?: ((repo: string) => boolean) | undefined,
): Neighbour[] {
	if (surface === null || surface.startsWith(GUEST_PREFIX) || !(SURFACES as readonly string[]).includes(surface)) return [];
	const readable = rows.filter(
		(row) =>
			base.includes(row.from_bank) &&
			!base.includes(row.to_bank) &&
			(row.readers.includes(surface) || row.readers.includes("*")) &&
			(row.repo === null || granted === undefined || granted(row.repo)),
	);
	readable.sort((a, b) => b.weight - a.weight || a.to_bank.localeCompare(b.to_bank) || a.from_bank.localeCompare(b.from_bank));
	const picked = new Map<string, Neighbour>();
	for (const row of readable) {
		if (picked.size >= MAX_NEIGHBOUR_BANKS) break;
		if (!picked.has(row.to_bank)) picked.set(row.to_bank, { bank: row.to_bank, bankKind: row.bank_kind, via: { from_bank: row.from_bank, kind: row.kind } });
	}
	return [...picked.values()];
}

export type BankRefusalReason = "bank-topology-disabled" | "not-granted" | "store-unavailable" | "invalid" | "not-owner" | "repo-not-granted";
export type BankRefusal = { ok: false; reason: BankRefusalReason; problem: string };

export interface BankPolicy {
	mode: BankTopologyMode;
	grants: readonly MemoryGrant[];
	prefix: string;
}

export interface BankCaller {
	/** The token's surface, or `unknown` without one. */
	writer: string;
	isOperator: boolean;
	/** Under repository scope, whether the writer is granted a repository. */
	granted?: ((repo: string) => boolean) | undefined;
}

export interface BankLinkInput {
	from_bank: string;
	to_bank: string;
	kind: BankEdgeKind;
	weight?: number | undefined;
	evidence_ref?: string | undefined;
	/** The mission of `to_bank`; only its owner may set it. */
	mission?: string | undefined;
	from_readers?: string[] | undefined;
	to_readers?: string[] | undefined;
}

export type BankLinkReply = { ok: true; edge: Omit<MemoryBankEdge, "created_at">; banks: MemoryBank[] } | BankRefusal;

const refuse = (reason: BankRefusalReason, problem: string): BankRefusal => ({ ok: false, reason, problem });

/** The memory write gate the topology tools share: the flag, then a caller that holds a write grant and is not a guest. */
function gate(policy: BankPolicy, writer: string): BankRefusal | null {
	if (policy.mode === "off") return refuse("bank-topology-disabled", "bank topology is off: set HINDSIGHT_BANK_TOPOLOGY=shadow or enforce");
	if (writer.startsWith(GUEST_PREFIX) || allowedForWriter(writer, [...DEFAULT_GRANTS, ...policy.grants]).length === 0) {
		return refuse("not-granted", "this surface holds no memory write grant");
	}
	return null;
}

export async function linkBanks(store: MemoryBankStore | null, policy: BankPolicy, caller: BankCaller, input: BankLinkInput): Promise<BankLinkReply> {
	const closed = gate(policy, caller.writer);
	if (closed !== null) return closed;
	const from = parseBankName(input.from_bank, policy.prefix);
	if ("problem" in from) return refuse("invalid", `from_bank: ${from.problem}`);
	const to = parseBankName(input.to_bank, policy.prefix);
	if ("problem" in to) return refuse("invalid", `to_bank: ${to.problem}`);
	if (input.from_bank === input.to_bank) return refuse("invalid", "a bank is not linked to itself");
	const weight = input.weight ?? 1;
	if (!(weight >= 0 && weight <= 1)) return refuse("invalid", "weight is between 0 and 1");
	for (const reader of [...(input.from_readers ?? []), ...(input.to_readers ?? [])]) {
		if (reader !== "*" && (reader.startsWith(GUEST_PREFIX) || !(SURFACES as readonly string[]).includes(reader))) {
			return refuse("invalid", "a reader is a known surface or *");
		}
	}
	if ((input.from_readers?.length ?? 0) > MAX_READERS || (input.to_readers?.length ?? 0) > MAX_READERS) return refuse("invalid", `at most ${MAX_READERS} readers`);
	for (const bank of [from, to]) {
		if (bank.repo !== null && caller.granted !== undefined && !caller.granted(bank.repo)) return refuse("repo-not-granted", "the repository of a repo bank is not granted to this surface");
	}
	if (store === null) return refuse("store-unavailable", "bank topology needs the index (SUBSTRATE_PG_URL)");

	const names = [input.from_bank, input.to_bank];
	const existing = new Map((await store.readMemoryBanks(names)).map((row) => [row.bank, row]));
	const owns = (surface: string | null, row: MemoryBank | undefined): boolean =>
		caller.isOperator || (surface !== null ? surface === caller.writer : row === undefined || row.created_by === caller.writer);
	if (!owns(from.surface, existing.get(input.from_bank))) return refuse("not-owner", "only the owner of from_bank may link from it");
	const mission = input.mission === undefined ? undefined : redact(input.mission.trim()).slice(0, MAX_MISSION);
	const ownsTo = owns(to.surface, existing.get(input.to_bank));
	if (!ownsTo && (input.to_readers !== undefined || mission !== undefined)) return refuse("not-owner", "only the owner of to_bank may set its readers or mission");

	const endpoints = [
		{ name: input.from_bank, parsed: from, readers: input.from_readers, mission: undefined, owned: true },
		{ name: input.to_bank, parsed: to, readers: input.to_readers, mission, owned: ownsTo },
	];
	for (const end of endpoints) {
		// Another surface's unregistered bank stays unregistered: recall never reads it until its owner names its readers.
		if (!end.owned) continue;
		await store.createMemoryBank({
			bank: end.name,
			kind: end.parsed.kind,
			repo: end.parsed.repo,
			mission: end.mission ?? null,
			readers: [...new Set(end.readers ?? [end.parsed.surface ?? caller.writer])],
			created_by: end.parsed.surface ?? caller.writer,
		});
	}
	// Read back before updating: a concurrent first registration may have made another surface the owner.
	const stored = new Map((await store.readMemoryBanks(names)).map((row) => [row.bank, row]));
	for (const end of endpoints) {
		if (!end.owned || (end.readers === undefined && end.mission === undefined)) continue;
		if (!owns(end.parsed.surface, stored.get(end.name))) return refuse("not-owner", `another surface registered ${end.name} first`);
		await store.updateMemoryBank(end.name, {
			...(end.readers === undefined ? {} : { readers: [...new Set(end.readers)] }),
			...(end.mission === undefined ? {} : { mission: end.mission }),
		});
	}
	if (!owns(from.surface, stored.get(input.from_bank))) return refuse("not-owner", "only the owner of from_bank may link from it");
	const edge = {
		from_bank: input.from_bank,
		to_bank: input.to_bank,
		kind: input.kind,
		weight,
		evidence_ref: input.evidence_ref === undefined ? null : redact(input.evidence_ref.trim()).slice(0, MAX_EVIDENCE_REF),
		created_by: caller.writer,
	};
	await store.upsertMemoryBankEdge(edge);
	return { ok: true, edge, banks: await store.readMemoryBanks(names) };
}

export type BankListReply = { ok: true; banks: MemoryBank[]; edges: MemoryBankEdge[] } | BankRefusal;

/** The banks the caller owns or may read, and the edges among them; an operator sees all. */
export async function listTopology(store: MemoryBankStore | null, policy: BankPolicy, caller: BankCaller): Promise<BankListReply> {
	const closed = gate(policy, caller.writer);
	if (closed !== null) return closed;
	if (store === null) return refuse("store-unavailable", "bank topology needs the index (SUBSTRATE_PG_URL)");
	const [allBanks, allEdges] = await Promise.all([store.listMemoryBanks(), store.listMemoryBankEdges()]);
	if (caller.isOperator) return { ok: true, banks: allBanks, edges: allEdges };
	const banks = allBanks.filter(
		(row) =>
			(row.created_by === caller.writer || row.readers.includes(caller.writer) || row.readers.includes("*")) &&
			(row.repo === null || caller.granted === undefined || caller.granted(row.repo)),
	);
	const visible = new Set(banks.map((row) => row.bank));
	const edges = allEdges.filter((edge) => visible.has(edge.from_bank) && (visible.has(edge.to_bank) || edge.created_by === caller.writer));
	return { ok: true, banks, edges };
}
