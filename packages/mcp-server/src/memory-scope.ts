/**
 * F14 (SPE-51519): memory scopes & tenancy — the `repo_scope_status` pattern applied to memory scopes.
 *
 * Two operator variables, both JSON, both read once at boot:
 *
 * - `SUBSTRATE_MEMORY_SCOPE_REGISTRY`: `{"<scope>": {"kind": "programme"|"repo"|"agent", "owner": "<surface>",
 *   "bank": "sub-<surface>" (optional)}}`. A scope names the canonical scope string `memory_write` accepts
 *   (as `parseScope` canonicalises it). Registering a scope is what brings it under governance: an
 *   unregistered (legacy free-form) scope keeps today's behaviour, exactly as an unregistered repository
 *   did before Phase 72. The optional `bank` is the bank→scope mapping built from the 2026-12-18 bank
 *   inventory (wave3/f14-bank-inventory.md): the Hindsight writer bank whose retained memories resolve to
 *   this scope. It is descriptive — enforcement never reads it, and no memory moves because it is set.
 * - `SUBSTRATE_MEMORY_SCOPE_GRANTS`: a JSON array of grant records
 *   `[{"scope", "grantee", "access": "read"|"write"|"read-write", "granted_by", "granted_at"}]`.
 *   Grants are owner-only in posture: the only other way a grant appears is the operator-gated
 *   `memory_scope_grant` tool, which appends a record at runtime (see `service.ts`). With no grant, a
 *   surface's access to a registered scope other than its own is refused — gates closed until granted.
 *
 * The decisions are pure. A refusal names a reason code only; the requested scope is digested for the
 * audit, never stored (the `repoRefusalPayload` precedent).
 */
import { parseScope } from "./memory-policy.ts";
import { refusalDigest, type ParseOutcome } from "./repo-scope.ts";
import { SURFACES, type Surface } from "./types.ts";

export const MEMORY_SCOPE_REGISTRY_ENV = "SUBSTRATE_MEMORY_SCOPE_REGISTRY";
export const MEMORY_SCOPE_GRANTS_ENV = "SUBSTRATE_MEMORY_SCOPE_GRANTS";

/** The tenancy kind of a registered scope. `agent` scopes are `agent:<surface>`, `repo` scopes are `repo:<name>`; a `programme` scope is any other canonical scope (a graph, a person, the global scope). */
export type MemoryScopeKind = "programme" | "repo" | "agent";
export const MEMORY_SCOPE_KINDS: readonly MemoryScopeKind[] = ["programme", "repo", "agent"];

/** What a grant covers. `read-write` covers both single accesses. */
export type MemoryScopeAccess = "read" | "write" | "read-write";
export const MEMORY_SCOPE_ACCESSES: readonly MemoryScopeAccess[] = ["read", "write", "read-write"];

/** One access a memory call site asks for: a write, or a read (search / recall / page). */
export type MemoryAccess = "read" | "write";

export interface MemoryScopeRegistration {
	readonly scope: string;
	readonly kind: MemoryScopeKind;
	/** The owning principal: the surface that owns the scope and needs no grant for it. */
	readonly owner: Surface;
	/** The Hindsight writer bank this scope's retained memories resolve to, from the bank inventory; null when no bank maps to it. */
	readonly bank: string | null;
}

export interface MemoryScopeGrantRecord {
	readonly scope: string;
	readonly grantee: Surface;
	readonly access: MemoryScopeAccess;
	readonly granted_by: string;
	readonly granted_at: string;
}

/** The memory scope the two variables describe. An empty registry governs nothing (today's behaviour). */
export interface MemoryScopeConfig {
	readonly registry: ReadonlyMap<string, MemoryScopeRegistration>;
	readonly grants: readonly MemoryScopeGrantRecord[];
}

export const MEMORY_SCOPE_EMPTY: MemoryScopeConfig = { registry: new Map(), grants: [] };

/** Why a memory-scope request is refused. Closed; the audit and the reply body carry these codes and nothing else. */
export type MemoryScopeRefusalReason = "memory-scope-not-granted" | "memory-scope-not-registered";

export const MEMORY_SCOPE_REFUSAL_MESSAGES: Readonly<Record<MemoryScopeRefusalReason, string>> = {
	"memory-scope-not-granted": "the caller holds no grant for this registered memory scope",
	"memory-scope-not-registered": "the memory scope is not in the registry, so no grant can be issued for it",
};

export type MemoryScopeGate = { ok: true; governed: boolean } | { ok: false; reason: MemoryScopeRefusalReason };

function parseObject(raw: string, name: string): ParseOutcome<Record<string, unknown>> {
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return { ok: false, problem: `${name} is not valid JSON` };
	}
	if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, problem: `${name} must be a JSON object` };
	return { ok: true, value: value as Record<string, unknown> };
}

function isSurface(value: unknown): value is Surface {
	return typeof value === "string" && (SURFACES as readonly string[]).includes(value);
}

/** The canonical form of a scope string, or null when `parseScope` cannot classify it. */
export function canonicalMemoryScope(raw: unknown): string | null {
	return parseScope(raw)?.canonical ?? null;
}

/**
 * Parses `SUBSTRATE_MEMORY_SCOPE_REGISTRY`. Unset or blank is an empty registry. Every problem is
 * reported, never skipped: a registration silently dropped would leave its scope ungoverned while the
 * operator believes it governed — the fail-open direction.
 */
export function parseMemoryScopeRegistry(raw: string | undefined): ParseOutcome<Map<string, MemoryScopeRegistration>> {
	const registry = new Map<string, MemoryScopeRegistration>();
	if (raw === undefined || raw.trim() === "") return { ok: true, value: registry };
	const object = parseObject(raw, MEMORY_SCOPE_REGISTRY_ENV);
	if (!object.ok) return object;
	for (const [key, value] of Object.entries(object.value)) {
		const canonical = canonicalMemoryScope(key);
		if (canonical === null || canonical !== key) return { ok: false, problem: `${MEMORY_SCOPE_REGISTRY_ENV} keys must be canonical memory scopes` };
		if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, problem: `${MEMORY_SCOPE_REGISTRY_ENV} entries must be objects` };
		const fields = value as Record<string, unknown>;
		const extra = Object.keys(fields).filter((field) => field !== "kind" && field !== "owner" && field !== "bank");
		if (extra.length > 0) return { ok: false, problem: `${MEMORY_SCOPE_REGISTRY_ENV} entries take only kind, owner and bank` };
		const kind = fields.kind;
		if (typeof kind !== "string" || !(MEMORY_SCOPE_KINDS as readonly string[]).includes(kind)) {
			return { ok: false, problem: `${MEMORY_SCOPE_REGISTRY_ENV} entry for ${key} names no kind (programme | repo | agent)` };
		}
		if (kind === "agent" && !key.startsWith("agent:")) return { ok: false, problem: `${MEMORY_SCOPE_REGISTRY_ENV} entry for ${key}: kind agent needs an agent: scope` };
		if (kind === "repo" && !key.startsWith("repo:")) return { ok: false, problem: `${MEMORY_SCOPE_REGISTRY_ENV} entry for ${key}: kind repo needs a repo: scope` };
		if (!isSurface(fields.owner)) return { ok: false, problem: `${MEMORY_SCOPE_REGISTRY_ENV} entry for ${key} names an owner that is not a surface` };
		const bank = fields.bank ?? null;
		if (bank !== null && (typeof bank !== "string" || !bank.startsWith("sub-") || bank.length <= 4)) {
			return { ok: false, problem: `${MEMORY_SCOPE_REGISTRY_ENV} entry for ${key} names a bank that is not a sub-* bank` };
		}
		registry.set(key, { scope: key, kind: kind as MemoryScopeKind, owner: fields.owner, bank: bank as string | null });
	}
	return { ok: true, value: registry };
}

/** Parses `SUBSTRATE_MEMORY_SCOPE_GRANTS`. A record naming an unknown surface, an unclassifiable scope or a bad access/timestamp is a boot problem, not a dropped grant. */
export function parseMemoryScopeGrants(raw: string | undefined): ParseOutcome<MemoryScopeGrantRecord[]> {
	if (raw === undefined || raw.trim() === "") return { ok: true, value: [] };
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return { ok: false, problem: `${MEMORY_SCOPE_GRANTS_ENV} is not valid JSON` };
	}
	if (!Array.isArray(value)) return { ok: false, problem: `${MEMORY_SCOPE_GRANTS_ENV} must be a JSON array of grant records` };
	const grants: MemoryScopeGrantRecord[] = [];
	for (const [position, candidate] of value.entries()) {
		const where = `${MEMORY_SCOPE_GRANTS_ENV}[${position}]`;
		if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) return { ok: false, problem: `${where} must be an object` };
		const fields = candidate as Record<string, unknown>;
		const scope = canonicalMemoryScope(fields.scope);
		if (scope === null || scope !== fields.scope) return { ok: false, problem: `${where} names a scope that is not canonical` };
		if (!isSurface(fields.grantee)) return { ok: false, problem: `${where} names a grantee that is not a surface` };
		if (typeof fields.access !== "string" || !(MEMORY_SCOPE_ACCESSES as readonly string[]).includes(fields.access)) {
			return { ok: false, problem: `${where} names no access (read | write | read-write)` };
		}
		if (typeof fields.granted_by !== "string" || fields.granted_by === "") return { ok: false, problem: `${where} names no granted_by` };
		if (typeof fields.granted_at !== "string" || !Number.isFinite(Date.parse(fields.granted_at))) return { ok: false, problem: `${where} names no granted_at timestamp` };
		grants.push({ scope, grantee: fields.grantee, access: fields.access as MemoryScopeAccess, granted_by: fields.granted_by, granted_at: fields.granted_at });
	}
	return { ok: true, value: grants };
}

/** The memory scope the two variables describe. Both unset is {@link MEMORY_SCOPE_EMPTY}: nothing is governed. */
export function memoryScopeFromEnv(env: Record<string, string | undefined>): ParseOutcome<MemoryScopeConfig> {
	const registry = parseMemoryScopeRegistry(env[MEMORY_SCOPE_REGISTRY_ENV]);
	if (!registry.ok) return registry;
	const grants = parseMemoryScopeGrants(env[MEMORY_SCOPE_GRANTS_ENV]);
	if (!grants.ok) return grants;
	return { ok: true, value: { registry: registry.value, grants: grants.value } };
}

/** Whether a grant's access covers the access a call site needs. */
export function accessCovers(grant: MemoryScopeAccess, needed: MemoryAccess): boolean {
	return grant === "read-write" || grant === needed;
}

/**
 * The gate for one memory access to one scope. An unregistered scope is not governed and answers
 * `governed: false` — today's behaviour, unchanged. A registered scope is the owner's own (always
 * allowed), or needs a grant record covering the access; anonymous callers hold no grants.
 */
export function authorizeMemoryScope(
	config: MemoryScopeConfig,
	surface: Surface | null,
	scope: string,
	access: MemoryAccess,
): MemoryScopeGate {
	const registration = config.registry.get(scope);
	if (registration === undefined) return { ok: true, governed: false };
	if (surface !== null && registration.owner === surface) return { ok: true, governed: true };
	if (surface !== null && config.grants.some((grant) => grant.scope === scope && grant.grantee === surface && accessCovers(grant.access, access))) {
		return { ok: true, governed: true };
	}
	return { ok: false, reason: "memory-scope-not-granted" };
}

/** Whether `scope` is registered, so governance applies to it at all. */
export function isGovernedScope(config: MemoryScopeConfig, scope: string): boolean {
	return config.registry.has(scope);
}

/** The audit payload of one memory-scope refusal. The requested scope is digested, never stored. */
export function memoryScopeRefusalPayload(route: string, reason: MemoryScopeRefusalReason, requested: string): Record<string, unknown> {
	return { action: "memory.scope-refused", route, reason, requested_sha256: refusalDigest(requested) };
}

/** One registered scope in the operator status reply. */
export interface MemoryScopeRegistryEntry {
	readonly scope: string;
	readonly kind: MemoryScopeKind;
	readonly owner: string;
	readonly bank: string | null;
}

/** One surface's grant records in the operator status reply. */
export interface MemoryScopeGrantEntry {
	readonly surface: string;
	readonly scopes: readonly MemoryScopeGrantRecord[];
}

/** In-process refusal counts, by reason code and by route, as the status reply reports them. */
export interface MemoryScopeRefusalCounts {
	readonly byReason: Readonly<Record<string, number>>;
	readonly byRoute: Readonly<Record<string, number>>;
}

/** The read-only operator view of the memory scope: registry, grants and refusal counts. No memory body and no credential is ever in it. */
export interface MemoryScopeDescription {
	readonly enforced: boolean;
	readonly registry: readonly MemoryScopeRegistryEntry[];
	readonly grants: readonly MemoryScopeGrantEntry[];
	readonly refusals: MemoryScopeRefusalCounts;
}

/**
 * The operator view of `config`: every registered scope with its kind, owner and mapped bank, every
 * known surface and its grant records (including surfaces granted nothing), and the refusal counts
 * the caller passes in. `enforced` is true when at least one scope is registered — registering a
 * scope is what brings it under governance.
 */
export function describeMemoryScope(
	config: MemoryScopeConfig,
	refusals: MemoryScopeRefusalCounts = { byReason: {}, byRoute: {} },
): MemoryScopeDescription {
	const registry: MemoryScopeRegistryEntry[] = [...config.registry.values()]
		.sort((a, b) => (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0))
		.map((registration) => ({ scope: registration.scope, kind: registration.kind, owner: registration.owner, bank: registration.bank }));
	const grants: MemoryScopeGrantEntry[] = SURFACES.map((surface) => ({
		surface,
		scopes: config.grants
			.filter((grant) => grant.grantee === surface)
			.map((grant) => ({ ...grant }))
			.sort((a, b) => (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0)),
	}));
	const sortedCounts = (counts: Readonly<Record<string, number>>): Record<string, number> =>
		Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
	return {
		enforced: config.registry.size > 0,
		registry,
		grants,
		refusals: { byReason: sortedCounts(refusals.byReason), byRoute: sortedCounts(refusals.byRoute) },
	};
}
