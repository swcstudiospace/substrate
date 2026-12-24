/**
 * Distributed memory banks and the directed edges between them (`HINDSIGHT_BANK_TOPOLOGY`, off by default).
 *
 * A bank is a surface's own (`sub-<surface>`), a repository's (`sub-repo-<owner>--<name>`) or a topic's
 * (`sub-topic-<slug>`). `memory_bank_link` records an edge `from_bank -> to_bank`; under `enforce`, a recall that reads
 * `from_bank` also reads `to_bank`, one hop only, when the registered `to_bank` lists the caller among its readers.
 *
 * Ownership: a surface bank belongs to its surface, a repo or topic bank to the surface that first registered it (an
 * operator may act for any owner). A repo or topic bank in the operator's fan-out (`HINDSIGHT_BANKS`) is the operator's
 * alone, because every recall reads it: squatting its name must not let a surface steer everyone's one-hop reads. That
 * holds for edges written before the bank entered the fan-out too: recall follows an edge out of such a bank only when
 * an operator wrote it (`by_operator`). Only the owner of `from_bank` adds an edge from it, and only a bank's owner sets
 * its readers, so nobody widens what another surface reads or who reads another owner's bank.
 *
 * First registration is the only claim on a repo or topic name, and ownership does not move afterwards. The remedy for a
 * squatted name is the operator, who may rewrite its readers and mission (`readers: []` closes it to edges).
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
const MAX_LISTED_BANKS = 500;
const MAX_LISTED_EDGES = 2000;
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
	/** Whether the writer was an operator: the only edges recall follows out of a repo or topic bank in the fan-out. */
	by_operator: boolean;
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
	by_operator: boolean;
}

export interface Neighbour {
	bank: string;
	bankKind: BankKind;
	via: { from_bank: string; kind: BankEdgeKind };
}

/** Everything one link writes. */
export interface MemoryBankLinkWrite {
	/** Each is inserted unless a row with its name exists. */
	create: Array<Omit<MemoryBank, "created_at">>;
	/** Asked with the stored rows of both ends after the inserts; a refusal rolls everything back. */
	check: (stored: ReadonlyMap<string, MemoryBank>) => BankRefusal | null;
	/** The given fields are set; an absent one keeps its value. */
	updates: Array<{ bank: string; readers?: string[]; mission?: string }>;
	edge: Omit<MemoryBankEdge, "created_at">;
}

export interface MemoryBankStore {
	readMemoryBanks(banks: readonly string[]): Promise<MemoryBank[]>;
	/** All or nothing: the refusal `check` returned, or null once every row is written. */
	writeMemoryBankLink(write: MemoryBankLinkWrite): Promise<BankRefusal | null>;
	/** By name, at most `limit` after the name `after`; with a `reader`, only the banks it registered or is listed to read. */
	listMemoryBanks(reader: string | null, limit: number, after?: string): Promise<MemoryBank[]>;
	/** At most `limit`; with `among`, only the edges whose two ends are both in it. */
	listMemoryBankEdges(among: readonly string[] | null, limit: number): Promise<MemoryBankEdge[]>;
}

export type ParsedBank = { kind: BankKind; repo: string | null; surface: string | null } | { problem: string };

const REPO_OWNER = /^[a-z0-9](?:-?[a-z0-9])*$/;
const REPO_NAME = /^[a-z0-9.-][a-z0-9._-]*$/;
const TOPIC_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** What a bank name names, or why it is not a bank name. A repo name may hold dots anywhere (`.github`), as on GitHub. */
export function parseBankName(name: string, prefix: string): ParsedBank {
	if (name.length > MAX_BANK_NAME) return { problem: `a bank name is at most ${MAX_BANK_NAME} characters` };
	if (name.startsWith("_") || !name.startsWith(prefix)) return { problem: `a bank name starts with ${prefix}` };
	const rest = name.slice(prefix.length);
	if ((SURFACES as readonly string[]).includes(rest) && !rest.startsWith(GUEST_PREFIX)) return { kind: "surface", repo: null, surface: rest };
	if (rest.startsWith("repo-")) { // No surface in a repo or topic name: `gate` and `mayFollowEdges` keep guests off these.
		const slug = rest.slice("repo-".length);
		const split = slug.indexOf("--");
		const owner = slug.slice(0, split);
		const repo = slug.slice(split + 2);
		if (split < 1 || !REPO_OWNER.test(owner) || !REPO_NAME.test(repo) || repo === "." || repo === "..") {
			return { problem: `a repo bank is ${prefix}repo-<owner>--<name>, lowercase, and neither part starts with _` };
		}
		return { kind: "repo", repo: `${owner}/${repo}`, surface: null };
	}
	if (rest.startsWith("topic-") && TOPIC_SLUG.test(rest.slice("topic-".length))) return { kind: "topic", repo: null, surface: null }; // No repository, so only its readers gate it.
	return { problem: `a bank is ${prefix}<surface>, ${prefix}repo-<owner>--<name> or ${prefix}topic-<slug>` };
}

/** Whether recall looks up edges for this caller at all: a known surface that is not a guest. */
export function mayFollowEdges(surface: string | null): surface is string {
	return surface !== null && !surface.startsWith(GUEST_PREFIX) && (SURFACES as readonly string[]).includes(surface);
}

/** The repo and topic banks of the fan-out: every recall reads them, so only an operator's edges out of them count. */
export function operatorOnlyBanks(fanout: readonly string[], prefix: string): string[] {
	return fanout.filter((name) => {
		const parsed = parseBankName(name, prefix);
		return !("problem" in parsed) && parsed.surface === null;
	});
}

/**
 * The banks a recall over `base` adds: targets of one outgoing edge whose readers allow `surface`, heaviest edge first,
 * each once, at most {@link MAX_NEIGHBOUR_BANKS}. A guest surface and an unauthenticated caller get none. An edge out of
 * a bank in `operatorOnly` counts only when an operator wrote it.
 */
export function selectNeighbours(
	rows: readonly BankNeighbourRow[],
	base: readonly string[],
	surface: string | null,
	granted?: ((repo: string) => boolean) | undefined,
	operatorOnly: readonly string[] = [],
): Neighbour[] {
	// Guests and unknown surfaces get no neighbour, whatever a bank's readers say.
	if (!mayFollowEdges(surface)) return [];
	const readable = rows.filter(
		(row) =>
			base.includes(row.from_bank) &&
			(row.by_operator || !operatorOnly.includes(row.from_bank)) &&
			!base.includes(row.to_bank) &&
			(row.readers.includes(surface) || row.readers.includes("*")) &&
			// `granted` is absent only when repository scope is off. This gates the bank; each hit of a neighbour bank is
			// also filtered by its own scope and repository in `recallAcrossBanks`, like any other bank's.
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
	/** On top of the default grants. None matches the writer `unknown`, so an operator token needs a surface too. */
	grants: readonly MemoryGrant[];
	prefix: string;
	/** `HINDSIGHT_BANKS`: the banks every recall reads. */
	fanout: readonly string[];
}

export interface BankCaller {
	/** The token's surface, or `unknown` without one. */
	writer: string;
	isOperator: boolean;
	/** Absent exactly when repository scope is off; under it, whether the writer is granted a repository. */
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
	// An operator overrides ownership, not the grant: a caller with no surface (`unknown`) is refused here.
	const closed = gate(policy, caller.writer);
	if (closed !== null) return closed;
	const from = parseBankName(input.from_bank, policy.prefix);
	if ("problem" in from) return refuse("invalid", `from_bank: ${from.problem}`);
	const to = parseBankName(input.to_bank, policy.prefix);
	if ("problem" in to) return refuse("invalid", `to_bank: ${to.problem}`);
	if (input.from_bank === input.to_bank) return refuse("invalid", "a bank is not linked to itself");
	const weight = input.weight ?? 1;
	// Negated, so that NaN is refused too.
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
	const owns = (name: string, surface: string | null, row: MemoryBank | undefined): boolean => {
		if (caller.isOperator) return true;
		if (surface !== null) return surface === caller.writer;
		return !policy.fanout.includes(name) && (row === undefined || row.created_by === caller.writer);
	};
	const notFromOwner = refuse("not-owner", "only the owner of from_bank may link from it");
	if (!owns(input.from_bank, from.surface, existing.get(input.from_bank))) return notFromOwner;
	const mission = input.mission === undefined ? undefined : redact(input.mission.trim()).slice(0, MAX_MISSION);
	const ownsTo = owns(input.to_bank, to.surface, existing.get(input.to_bank));
	if (!ownsTo && (input.to_readers !== undefined || mission !== undefined)) return refuse("not-owner", "only the owner of to_bank may set its readers or mission");

	// Another surface's unregistered bank stays unregistered: recall never reads it until its owner names its readers.
	const owned = [
		{ name: input.from_bank, parsed: from, readers: input.from_readers, mission: undefined },
		...(ownsTo ? [{ name: input.to_bank, parsed: to, readers: input.to_readers, mission }] : []),
	];
	const changed = owned.filter((end) => end.readers !== undefined || end.mission !== undefined);
	const edge = {
		from_bank: input.from_bank,
		to_bank: input.to_bank,
		kind: input.kind,
		weight,
		evidence_ref: input.evidence_ref === undefined ? null : redact(input.evidence_ref.trim()).slice(0, MAX_EVIDENCE_REF),
		created_by: caller.writer,
		by_operator: caller.isOperator,
	};
	const refused = await store.writeMemoryBankLink({
		create: owned.map((end) => ({
			bank: end.name,
			kind: end.parsed.kind,
			repo: end.parsed.repo,
			mission: end.mission ?? null,
			readers: [...new Set(end.readers ?? [end.parsed.surface ?? caller.writer])],
			created_by: end.parsed.surface ?? caller.writer,
		})),
		// A concurrent first registration may have made another surface the owner since the read above.
		check: (stored) => {
			if (!owns(input.from_bank, from.surface, stored.get(input.from_bank))) return notFromOwner;
			const lost = changed.find((end) => !owns(end.name, end.parsed.surface, stored.get(end.name)));
			return lost === undefined ? null : refuse("not-owner", `another surface registered ${lost.name} first`);
		},
		updates: changed.map((end) => ({
			bank: end.name,
			...(end.readers === undefined ? {} : { readers: [...new Set(end.readers)] }),
			...(end.mission === undefined ? {} : { mission: end.mission }),
		})),
		edge,
	});
	if (refused !== null) return refused;
	return { ok: true, edge, banks: await store.readMemoryBanks(names) };
}

/** `truncated` is set when there were more banks or edges than one reply holds. */
export type BankListReply = { ok: true; banks: MemoryBank[]; edges: MemoryBankEdge[]; truncated?: true } | BankRefusal;

/** The banks the caller owns or may read, and the edges among them; an operator sees all. */
export async function listTopology(store: MemoryBankStore | null, policy: BankPolicy, caller: BankCaller): Promise<BankListReply> {
	const closed = gate(policy, caller.writer);
	if (closed !== null) return closed;
	if (store === null) return refuse("store-unavailable", "bank topology needs the index (SUBSTRATE_PG_URL)");
	// One row past each limit tells a full reply from a cut one. The repository grant is a predicate the store cannot
	// run, so pages are read until the reply is full of banks that pass it or there are none left.
	const found: MemoryBank[] = [];
	for (let after = ""; found.length <= MAX_LISTED_BANKS; ) {
		const page = await store.listMemoryBanks(caller.isOperator ? null : caller.writer, MAX_LISTED_BANKS + 1, after);
		found.push(...page.filter((row) => caller.isOperator || row.repo === null || caller.granted === undefined || caller.granted(row.repo)));
		const last = page.at(-1);
		if (last === undefined || page.length <= MAX_LISTED_BANKS) break;
		after = last.bank;
	}
	const banks = found.slice(0, MAX_LISTED_BANKS);
	const edges = await store.listMemoryBankEdges(caller.isOperator ? null : banks.map((row) => row.bank), MAX_LISTED_EDGES + 1);
	const truncated = found.length > MAX_LISTED_BANKS || edges.length > MAX_LISTED_EDGES;
	return { ok: true, banks, edges: edges.slice(0, MAX_LISTED_EDGES), ...(truncated ? { truncated: true as const } : {}) };
}
