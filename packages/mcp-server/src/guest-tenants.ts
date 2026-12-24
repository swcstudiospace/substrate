/**
 * Guest tenants: an outside operator's agents reach this substrate over the public MCP door, one token per guest surface.
 * This module is the whole of what such a caller may do. It is default-deny: a guest surface no tenant holds is refused
 * everything, and a tool, route or JSON-RPC method that is not named here is refused, including ones added later.
 *
 * Pure: the configuration and the decisions. The HTTP door, the MCP registry and the room gate apply them.
 */
import { GRAPH_ID_PATTERN, GUEST_SURFACES, isGuestSurface, type GuestSurface } from "./types.ts";
import { isTeachable } from "./teachable.ts";

export interface GuestTenants {
	/** The tenant holding each guest surface. A guest surface that is absent here may do nothing. */
	tenantOf: ReadonlyMap<string, string>;
	/** The Graph IDs of ours each tenant may hold rooms and huddles on. */
	shared: ReadonlyMap<string, ReadonlySet<string>>;
}

export const NO_GUEST_TENANTS: GuestTenants = { tenantOf: new Map(), shared: new Map() };

/** No hyphen, so `guest-<tenant>-` names exactly one tenant. */
const TENANT_NAME = /^[a-z][a-z0-9]{0,23}$/;
const OWNED_GRAPH = /^guest-([a-z][a-z0-9]{0,23})-[a-z0-9][a-z0-9-]{0,47}$/;

/** `name:members` entries separated by `;`; null when an entry has no name or no members. */
function entries(raw: string | undefined, separator: string): Array<[string, string[]]> | null {
	const out: Array<[string, string[]]> = [];
	for (const part of (raw ?? "").split(";")) {
		if (part.trim() === "") continue;
		const colon = part.indexOf(":");
		if (colon < 0) return null;
		const members = part.slice(colon + 1).split(separator).map((member) => member.trim());
		if (members.some((member) => member === "")) return null;
		out.push([part.slice(0, colon).trim(), members]);
	}
	return out;
}

/**
 * `SUBSTRATE_GUEST_TENANTS` (`friend:guest-01,guest-02;acme:guest-03`), `SUBSTRATE_GUEST_SHARED_GRAPHS`
 * (`friend:ut-…|ut-…`) and `SUBSTRATE_GUEST_RETIRED_SEATS` (`guest-01,guest-02`). A problem names variables only, never a value.
 *
 * A retired seat is held by no tenant, whatever the tenant list says: memory rows are scoped to the seat, so a second
 * holder could supersede the first one's.
 */
export function parseGuestTenants(env: Record<string, string | undefined>): { ok: true; value: GuestTenants } | { ok: false; problem: string } {
	const problem = (text: string) => ({ ok: false as const, problem: text });
	const tenants = entries(env.SUBSTRATE_GUEST_TENANTS, ",");
	if (tenants === null) return problem("SUBSTRATE_GUEST_TENANTS must be tenant:guest-NN,guest-NN entries separated by ;");
	const tenantOf = new Map<string, string>();
	const names = new Set<string>();
	for (const [tenant, surfaces] of tenants) {
		if (!TENANT_NAME.test(tenant)) return problem("SUBSTRATE_GUEST_TENANTS holds a tenant name that is not lowercase letters and digits, starting with a letter");
		if (names.has(tenant)) return problem("SUBSTRATE_GUEST_TENANTS names a tenant twice");
		names.add(tenant);
		for (const surface of surfaces) {
			if (!isGuestSurface(surface)) return problem(`SUBSTRATE_GUEST_TENANTS names a surface that is not one of ${GUEST_SURFACES[0]} to ${GUEST_SURFACES.at(-1)}`);
			const holder = tenantOf.get(surface);
			if (holder !== undefined) return problem(holder === tenant ? "SUBSTRATE_GUEST_TENANTS names a surface twice" : "SUBSTRATE_GUEST_TENANTS gives one surface to two tenants");
			tenantOf.set(surface, tenant);
		}
	}
	const graphs = entries(env.SUBSTRATE_GUEST_SHARED_GRAPHS, "|");
	if (graphs === null) return problem("SUBSTRATE_GUEST_SHARED_GRAPHS must be tenant:graph-id|graph-id entries separated by ;");
	const shared = new Map<string, Set<string>>();
	for (const [tenant, ids] of graphs) {
		if (!names.has(tenant)) return problem("SUBSTRATE_GUEST_SHARED_GRAPHS names a tenant SUBSTRATE_GUEST_TENANTS does not");
		if (!ids.every((id) => GRAPH_ID_PATTERN.test(id))) return problem("SUBSTRATE_GUEST_SHARED_GRAPHS holds a value that is not a Graph ID (ut-<ts36>-<8hex>)");
		if (shared.has(tenant)) return problem("SUBSTRATE_GUEST_SHARED_GRAPHS names a tenant twice");
		shared.set(tenant, new Set(ids));
	}
	for (const part of (env.SUBSTRATE_GUEST_RETIRED_SEATS ?? "").split(",")) {
		const surface = part.trim();
		if (surface === "") continue;
		if (!isGuestSurface(surface)) return problem("SUBSTRATE_GUEST_RETIRED_SEATS holds a value that is not a guest surface");
		tenantOf.delete(surface);
	}
	return { ok: true, value: { tenantOf, shared } };
}

/** The tenant a guest-owned graph id (`guest-<tenant>-…`) belongs to, or null when it is not one. */
export function guestGraphOwner(graphId: string): string | null {
	return OWNED_GRAPH.exec(graphId)?.[1] ?? null;
}

/**
 * Whether `surface` may sit in `graphId`'s room. A guest needs the graph to be its tenant's own or shared with it. Any other
 * surface is as it always was, except that a guest's own graph is not one of its rooms.
 *
 * Sharing a graph is the whole grant, by design: the tenant's agents read the room's full history, what was said before the
 * share included, and are among the default participants of huddles opened on it afterwards.
 */
export function mayUseGraphRoom(guests: GuestTenants, surface: string, graphId: string): boolean {
	const owner = guestGraphOwner(graphId);
	if (!isGuestSurface(surface)) return owner === null;
	const tenant = guests.tenantOf.get(surface);
	if (tenant === undefined) return false;
	return owner === null ? guests.shared.get(tenant)?.has(graphId) === true : owner === tenant;
}

export const GUEST_TOOLS: ReadonlySet<string> = new Set([
	"room_open",
	"room_post",
	"room_read",
	"huddle_open",
	"huddle_say",
	"huddle_close",
	"huddle_status",
	"memory_write",
	"memory_search",
	"memory_recall",
	"events_emit",
]);

/** The only routes a guest may request. */
const GUEST_ROUTES: ReadonlySet<string> = new Set(["/mcp", "/healthz"]);
/** The JSON-RPC methods a guest may send, notifications included by exact name. */
const GUEST_METHODS: ReadonlySet<string> = new Set(["initialize", "ping", "tools/list", "tools/call", "notifications/initialized", "notifications/cancelled"]);

export type GuestReason = "guest-unassigned" | "guest-route" | "guest-method" | "guest-tool" | "guest-arguments";

export interface GuestRefusal {
	refused: true;
	error: "guest-refused";
	reason: GuestReason;
	problem: string;
}

export function guestRefusal(reason: GuestReason, problem: string): GuestRefusal {
	return { refused: true, error: "guest-refused", reason, problem };
}

const unassigned = () => guestRefusal("guest-unassigned", "this guest surface is in no tenant of SUBSTRATE_GUEST_TENANTS");

/** Why a guest's HTTP request is refused, or null. What it sends to /mcp is judged by `guestMcpRefusal`: exact method names, notifications included. */
export function guestRouteRefusal(guests: GuestTenants, surface: GuestSurface, pathname: string): GuestRefusal | null {
	if (!guests.tenantOf.has(surface)) return unassigned();
	return GUEST_ROUTES.has(pathname) ? null : guestRefusal("guest-route", "a guest may request /mcp and /healthz only");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Why one JSON-RPC message of a guest's is refused, or null. */
function messageRefusal(message: unknown): GuestRefusal | null {
	if (!isRecord(message) || typeof message.method !== "string") return guestRefusal("guest-method", "that is not a JSON-RPC request a guest may send");
	const { method, params } = message;
	if (!GUEST_METHODS.has(method)) return guestRefusal("guest-method", "a guest may not use that JSON-RPC method");
	if (method !== "tools/call") return null;
	const name = isRecord(params) ? params.name : undefined;
	return typeof name === "string" && GUEST_TOOLS.has(name) ? null : guestRefusal("guest-tool", "that tool is not open to guests");
}

/**
 * The answer to a guest's MCP body when any message in it is refused, so none of it is dispatched: a JSON-RPC reply for each
 * message that expects one. Undefined when the whole body may proceed; an empty list when only notifications were refused.
 */
export function guestMcpRefusal(body: unknown): unknown {
	const messages: unknown[] = Array.isArray(body) ? body : [body];
	const refusals = messages.map(messageRefusal);
	if (refusals.every((refusal) => refusal === null)) return undefined;
	const replies = messages.flatMap((message, at): unknown[] => {
		if (!isRecord(message) || !Object.hasOwn(message, "id")) return [];
		const refusal = refusals[at] ?? null;
		const id = message.id ?? null;
		if (refusal === null) return [{ jsonrpc: "2.0", id, error: { code: -32000, message: "batch not dispatched", data: { code: "batch-not-dispatched" } } }];
		if (message.method === "tools/call") return [{ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(refusal) }], isError: true } }];
		return [{ jsonrpc: "2.0", id, error: { code: -32000, message: refusal.problem, data: { code: refusal.reason } } }];
	});
	return Array.isArray(body) ? replies : (replies[0] ?? []);
}

/** The repository every guest row and event carries: the tenant's own, so none is mistaken for work in one of ours. */
export function guestRepo(tenant: string): string {
	return `guest/${tenant}`;
}

/** Whether an `action` key sits anywhere in a payload. Walked without recursion: the depth is the caller's. */
function namesAction(payload: unknown): boolean {
	const pending: unknown[] = [payload];
	while (pending.length > 0) {
		const value = pending.pop();
		if (typeof value !== "object" || value === null) continue;
		if (Object.hasOwn(value, "action")) return true;
		for (const child of Object.values(value)) pending.push(child);
	}
	return false;
}

/** The arguments of a guest's `memory_*` or `events_emit` call as the server will run it, or why it is refused. */
export type GuestCall = { ok: true; args: Record<string, unknown> } | { ok: false; refusal: GuestRefusal };

const MEMORY_WRITE_ARGS = ["scope", "kind", "text", "subject", "trust", "ttl", "session_id", "repo", "expected_version", "idempotency_key", "surface"];
const MEMORY_SEARCH_ARGS = ["query", "scope", "limit", "repo"];
const MEMORY_RECALL_ARGS = ["query", "repo"];
const EVENT_ARGS = ["kind", "summary", "surface", "session_id", "graph_id", "repo", "actor", "payload"];
const EVENT_KINDS_OPEN: ReadonlySet<unknown> = new Set(["note", "warning"]);

/**
 * Confines one allowed call. Memory is the guest's own agent scope in its tenant's repository; an event is attributed to the
 * guest, in that repository, on a session of its own. Room and huddle arguments pass as they are: the room gate judges the graph.
 */
export function guestCall(surface: GuestSurface, tenant: string, tool: string, args: Record<string, unknown>): GuestCall {
	const refuse = (problem: string): GuestCall => ({ ok: false, refusal: guestRefusal("guest-arguments", problem) });
	if (!GUEST_TOOLS.has(tool)) return { ok: false, refusal: guestRefusal("guest-tool", "that tool is not open to guests") };
	const allowed = tool === "memory_write" ? MEMORY_WRITE_ARGS : tool === "memory_search" ? MEMORY_SEARCH_ARGS : tool === "memory_recall" ? MEMORY_RECALL_ARGS : tool === "events_emit" ? EVENT_ARGS : null;
	if (allowed === null) return { ok: true, args };
	const given = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
	const extra = Object.keys(given).find((key) => !allowed.includes(key));
	if (extra !== undefined) return refuse(`a guest may not pass ${extra} to ${tool}`);
	const repo = guestRepo(tenant);
	if (given.repo !== undefined && given.repo !== repo) return refuse(`repo must be omitted or ${repo}`);
	if (given.surface !== undefined && given.surface !== surface) return refuse(`this token is ${surface} and cannot act as another surface`);
	const own = `agent:${surface}`;
	if (tool === "memory_search" || tool === "memory_recall") {
		if (given.scope !== undefined && given.scope !== own) return refuse(`a guest reads ${own} only`);
		if (typeof given.query !== "string" || given.query === "") return refuse("query is required");
		return { ok: true, args: { ...given, repo } };
	}
	const session = typeof given.session_id === "string" ? { session_id: `guest-${tenant}:${given.session_id}` } : {};
	if (tool === "memory_write") {
		if (given.scope !== own) return refuse(`a guest writes ${own} only`);
		if (given.trust !== undefined && given.trust !== "agent-claimed") return refuse("a guest's writes are agent-claimed");
		if (isTeachable(String(given.kind), given.subject)) return refuse("a guest may not write teachable entries");
		// The write's idempotency key is the guest's own, so it can never answer with another writer's entry.
		const key = typeof given.idempotency_key === "string" ? { idempotency_key: `${surface}:${given.idempotency_key}` } : {};
		return { ok: true, args: { ...given, ...session, ...key, repo } };
	}
	if (!EVENT_KINDS_OPEN.has(given.kind)) return refuse("a guest may emit note and warning events only");
	if (given.actor !== undefined && given.actor !== "agent") return refuse("a guest's events are an agent's");
	// An event goes on the tenant's own graphs only, the ids `mayUseGraphRoom` gives it as owner. A shared graph is one of
	// ours: sharing it grants its rooms and huddles, never a place in its event trail.
	if (given.graph_id !== undefined && (typeof given.graph_id !== "string" || guestGraphOwner(given.graph_id) !== tenant)) return refuse(`graph_id must be omitted or one of your tenant's own, guest-${tenant}-<name>`);
	// Readers trust a note by its payload.action, so a guest's payload is a plain object that names none at any depth.
	if (given.payload !== undefined && (!isRecord(given.payload) || namesAction(given.payload))) return refuse("a guest's payload is an object that names no action");
	return { ok: true, args: { ...given, ...session, surface, repo } };
}
