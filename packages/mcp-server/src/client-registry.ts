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
