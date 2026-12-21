/**
 * Graph-native programme memory (Substrate 40 F27): a programme is a graph; its member loops are registered against it,
 * and the live frontier is computed across the whole estate of members.
 *
 * A membership is declared by an authenticated surface as one reserved `programme.member` note on the per-programme chain
 * `programme-members:<programme_id>`: member loop `graph_id` executes programme node `node_id` (optional) in role `role` (optional);
 * `removed: true` retracts one. One membership per loop per programme: the latest note for a `graph_id` wins (its phase node
 * and role replace the earlier ones). Both the programme graph and the member graph must exist and their repositories must be granted.
 *
 * The estate frontier folds each member's own frontier (from the shared graph frontier computation) into one answer:
 * every ready node in every member loop, every blocked node with its blockers, the members that have landed outright,
 * and — when cross-loop dependencies are on — the members held by a dependency on another member.
 *
 * Pure: the input check, the fold and the estate aggregation. `SUBSTRATE_PROGRAMME_GRAPH=on` registers the tools.
 */
export const PROGRAMME_ACTION = "programme.member";
export const PROGRAMME_SESSION = "programme-members";
/** The chain of one programme's membership notes, so one programme's churn cannot push another's standing declarations out of the read window. */
export const programmeSessionOf = (programmeId: string): string => `${PROGRAMME_SESSION}:${programmeId}`;
/** The newest membership notes of one programme read to fold its standing set; a full window is reported as `window_full`, never silently folded. */
export const PROGRAMME_WINDOW = 500;
/** The most members one frontier answer evaluates. */
export const PROGRAMME_MEMBERS_MAX = 100;

/** `SUBSTRATE_PROGRAMME_GRAPH`: `on` enables `programme_member` and `programme_frontier`; anything else is off. */
export function programmeFromEnv(raw: string | undefined): boolean {
	return (raw?.trim().toLowerCase() ?? "") === "on";
}

export interface Member {
	programme_id: string;
	graph_id: string;
	node_id: string | null;
	role: string | null;
}

/** One membership per loop per programme, whatever phase node it was first declared under; the latest note's phase node and role win. */
export const memberKey = (m: Member): string => `${m.programme_id}\u0000${m.graph_id}`;

const GRAPH_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const NODE_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const ROLE_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;

export type MemberParse = { ok: true; member: Member; removed: boolean; reason: string | null } | { ok: false; problem: string };

export function parseMember(input: { programme_id?: unknown; graph_id?: unknown; node_id?: unknown; role?: unknown; remove?: unknown; reason?: unknown }): MemberParse {
	const field = (value: unknown, label: string, re: RegExp, required: boolean): string | null | { problem: string } => {
		if (value === undefined || value === null) return required ? { problem: `${label} is required` } : null;
		return typeof value === "string" && re.test(value) ? value : { problem: `${label} is malformed` };
	};
	const programme = field(input.programme_id, "programme_id", GRAPH_RE, true);
	const graph = field(input.graph_id, "graph_id", GRAPH_RE, true);
	const node = field(input.node_id, "node_id", NODE_RE, false);
	const role = field(input.role, "role", ROLE_RE, false);
	for (const value of [programme, graph, node, role]) if (value !== null && typeof value === "object") return { ok: false, problem: value.problem };
	if (input.remove !== undefined && typeof input.remove !== "boolean") return { ok: false, problem: "remove must be true or false" };
	if (input.reason !== undefined && typeof input.reason !== "string") return { ok: false, problem: "reason must be text" };
	const reason = typeof input.reason === "string" && input.reason.trim() !== "" ? input.reason.trim().slice(0, 240) : null;
	return { ok: true, member: { programme_id: programme as string, graph_id: graph as string, node_id: node as string | null, role: role as string | null }, removed: input.remove === true, reason };
}

export interface MemberRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

/** The standing memberships of one programme, in the order first declared (oldest rows first); the latest note per membership wins. A retracted membership can be declared again; junk rows are skipped. */
export function foldMembers(rows: readonly MemberRow[], programmeId: string): Member[] {
	const standing = new Map<string, Member>();
	for (const row of rows) {
		const p = row.payload;
		if (p["action"] !== PROGRAMME_ACTION || p["programme_id"] !== programmeId) continue;
		const parsed = parseMember({ programme_id: p["programme_id"], graph_id: p["graph_id"], node_id: p["node_id"], role: p["role"] });
		if (!parsed.ok) continue;
		const key = memberKey(parsed.member);
		if (p["removed"] === true) standing.delete(key);
		else standing.set(key, parsed.member);
	}
	return [...standing.values()];
}

export interface MemberFrontier {
	member: Member;
	/** Every node finished: the member loop has landed. */
	landed: boolean;
	nodes: number;
	ready: readonly string[];
	blocked: ReadonlyArray<{ node: string; blockers: readonly string[] }>;
	/** Member graphs this loop waits on through an unmet cross-loop dependency (J9), when dependencies are on. */
	waiting_on: readonly string[];
}

export interface EstateFrontier {
	frontier: Array<{ graph_id: string; node_id: string; phase_node: string | null }>;
	estate_blocked: Array<{ graph_id: string; node_id: string; blockers: string[] }>;
	landed_members: string[];
	waiting: Array<{ graph_id: string; waiting_on: string[] }>;
	counts: { members: number; landed: number; frontier_nodes: number; blocked_nodes: number };
}

/** The estate answer: every member's ready nodes in one frontier list, its blocked nodes with their blockers, and the members that landed. */
export function estateFrontier(rows: readonly MemberFrontier[]): EstateFrontier {
	const frontier: EstateFrontier["frontier"] = [];
	const estate_blocked: EstateFrontier["estate_blocked"] = [];
	const landed_members: string[] = [];
	const waiting: EstateFrontier["waiting"] = [];
	const seen = new Set<string>();
	for (const row of rows) {
		// One entry per loop: a graph declared twice must not double its frontier nodes or its counts.
		if (seen.has(row.member.graph_id)) continue;
		seen.add(row.member.graph_id);
		if (row.landed) landed_members.push(row.member.graph_id);
		for (const node of row.ready) frontier.push({ graph_id: row.member.graph_id, node_id: node, phase_node: row.member.node_id });
		for (const blocked of row.blocked) estate_blocked.push({ graph_id: row.member.graph_id, node_id: blocked.node, blockers: [...blocked.blockers] });
		if (!row.landed && row.waiting_on.length > 0) waiting.push({ graph_id: row.member.graph_id, waiting_on: [...row.waiting_on] });
	}
	return { frontier, estate_blocked, landed_members, waiting, counts: { members: rows.length, landed: landed_members.length, frontier_nodes: frontier.length, blocked_nodes: estate_blocked.length } };
}
