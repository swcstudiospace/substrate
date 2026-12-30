/**
 * The client names registered in `infra/identity/clients.json`, served on `GET /metrics`.
 *
 * Surface names only. A registry that cannot be read is `null`, never an empty list:
 * "no answer" and "no clients" are different claims.
 */
import { readFileSync } from "node:fs";

/** Resolved against this file: the release is a git archive of the repo, so the registry ships beside it. */
const REGISTRY_URL = new URL("../../../infra/identity/clients.json", import.meta.url);

/** The sorted unique surfaces that are neither `not-installed` nor `dormant*`. */
export function readClientSurfaces(path: string | URL): string[] | null {
	try {
		const registry: unknown = JSON.parse(readFileSync(path, "utf8"));
		if (typeof registry !== "object" || registry === null || !("clients" in registry) || !Array.isArray(registry.clients)) return null;
		const surfaces = new Set<string>();
		for (const entry of registry.clients) {
			const { surface, state } = entry ?? {};
			if (typeof surface !== "string" || typeof state !== "string") return null;
			if (state !== "not-installed" && !state.startsWith("dormant")) surfaces.add(surface);
		}
		return surfaces.size > 0 ? [...surfaces].sort() : null;
	} catch {
		return null;
	}
}

let cached: string[] | null | undefined;

/** The repo registry's surfaces, read once per process. */
export function registeredClients(): string[] | null {
	if (cached === undefined) cached = readClientSurfaces(REGISTRY_URL);
	return cached;
}

/** One client's full registry row (GAP-T06): the `/metrics` read keeps only surfaces; this keeps the row. */
export interface ClientRegistryEntry {
	id: string | null;
	surface: string;
	/** The state string, verbatim — the registry's states are its own vocabulary (`live`, `not-installed`, `dormant:24`, …). */
	state: string;
	evidence: string | null;
	delivery_kind: string | null;
}

export interface ClientRegistryFile {
	version: number | null;
	clients: ClientRegistryEntry[];
}

/**
 * The registry file's full rows, parsed defensively. Like {@link readClientSurfaces}, an unreadable
 * or malformed file is `null`, never an empty registry: "no answer" and "no clients" are different claims.
 */
export function readClientRegistry(path: string | URL): ClientRegistryFile | null {
	try {
		const registry: unknown = JSON.parse(readFileSync(path, "utf8"));
		if (typeof registry !== "object" || registry === null || !("clients" in registry) || !Array.isArray(registry.clients)) return null;
		const clients: ClientRegistryEntry[] = [];
		for (const entry of registry.clients) {
			const { id, surface, state, evidence, delivery } = entry ?? {};
			if (typeof surface !== "string" || typeof state !== "string") return null;
			const deliveryKind = typeof delivery === "object" && delivery !== null ? (delivery as { kind?: unknown }).kind : undefined;
			clients.push({
				id: typeof id === "string" ? id : null,
				surface,
				state,
				evidence: typeof evidence === "string" ? evidence : null,
				delivery_kind: typeof deliveryKind === "string" ? deliveryKind : null,
			});
		}
		const version = (registry as { version?: unknown }).version;
		return { version: typeof version === "number" ? version : null, clients };
	} catch {
		return null;
	}
}

let cachedRegistry: ClientRegistryFile | null | undefined;

/** The repo registry's full rows, read once per process; `null` when the file cannot be read. */
export function clientRegistry(): ClientRegistryFile | null {
	if (cachedRegistry === undefined) cachedRegistry = readClientRegistry(REGISTRY_URL);
	return cachedRegistry;
}

/** The `registered_clients_describe` answer: the rows asked for, with counts over the whole file by verbatim state. */
export interface ClientRegistryReport {
	version: number | null;
	/** Every row in the file, whether or not the state filter kept it. */
	total: number;
	counts_by_state: Record<string, number>;
	clients: ClientRegistryEntry[];
}

/** All rows, or only the rows in one verbatim state when `state` is given (GAP-T06). */
export function describeClients(registry: ClientRegistryFile, state?: string): ClientRegistryReport {
	const countsByState: Record<string, number> = {};
	for (const client of registry.clients) countsByState[client.state] = (countsByState[client.state] ?? 0) + 1;
	const clients = (state === undefined ? [...registry.clients] : registry.clients.filter((client) => client.state === state)).sort((a, b) => a.surface.localeCompare(b.surface) || (a.id ?? "").localeCompare(b.id ?? ""));
	return { version: registry.version, total: registry.clients.length, counts_by_state: countsByState, clients };
}
