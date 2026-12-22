/**
 * XFD-73 (Phase 136): Anda Space provisioning PLAN — dry-run diff only.
 *
 * Desired spaces are `sub-<surface>` for every substrate surface plus the one
 * shared space `sub-shared` (see {@link spaceForSurface} / {@link SHARED_SPACE}).
 * A plan compares desired against existing and labels each space `create`,
 * `exists` or `refuse` (an invalid or non-`sub-` name is refused, never
 * created). There is deliberately NO apply path in this module: the port
 * surface is read-only (`listSpaces`), so nothing here can provision a space.
 * An operator applies a reviewed plan through the nexus's own admin path,
 * outside this codebase.
 */
import { SHARED_SPACE, spaceForSurface } from "./port.ts";

/** The read-only edge a plan needs: which spaces already exist. No create/write method exists on this port by design. */
export interface SpaceListPort {
	listSpaces(): Promise<readonly string[]>;
}

/** One desired space and one existing space, or the reason a desired name is refused. */
export type SpacePlanEntry =
	| { space: string; action: "create" }
	| { space: string; action: "exists" }
	| { space: string; action: "refuse"; reason: string };

/** The full dry-run diff: one entry per desired space, in desired order, duplicates collapsed. */
export interface SpacePlan {
	entries: SpacePlanEntry[];
	creates: number;
	existing: number;
	refused: number;
}

/** Why a name may not be provisioned: only `sub-<surface>` and `sub-shared` are substrate spaces. */
function refusalReason(space: string): string | null {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: rejects C0/DEL control characters in untrusted space names
	if (typeof space !== "string" || /[\s\u0000-\u001f\u007f]/.test(space)) return "space name contains whitespace or control characters";
	if (space === SHARED_SPACE) return null;
	if (!space.startsWith("sub-")) return `space ${space} is not a substrate space (must be sub-<surface> or sub-shared)`;
	const suffix = space.slice("sub-".length);
	// The shared space is only the exact SHARED_SPACE row above, never a derived sub-<surface> for surface "shared".
	if (suffix === "shared" || spaceForSurface(suffix) !== space) return `space ${space} does not name a valid surface`;
	return null;
}

/** The desired spaces: one `sub-<surface>` per surface that may name a space, plus `sub-shared`, first occurrence wins. */
export function desiredSpaces(surfaces: readonly string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const surface of surfaces) {
		if (surface === "shared") continue; // shared is appended once below, matching derivedRegistry's special row
		const space = spaceForSurface(surface);
		if (space !== null && !seen.has(space)) {
			seen.add(space);
			out.push(space);
		}
	}
	if (!seen.has(SHARED_SPACE)) out.push(SHARED_SPACE);
	return out;
}

/** The dry-run diff of `desired` against `existing`. Pure; provisions nothing. */
export function planSpaceProvisioning(desired: readonly string[], existing: readonly string[]): SpacePlan {
	const existingSet = new Set(existing);
	const seen = new Set<string>();
	const entries: SpacePlanEntry[] = [];
	for (const space of desired) {
		if (seen.has(space)) continue;
		seen.add(space);
		const reason = refusalReason(space);
		if (reason !== null) entries.push({ space, action: "refuse", reason });
		else if (existingSet.has(space)) entries.push({ space, action: "exists" });
		else entries.push({ space, action: "create" });
	}
	return {
		entries,
		creates: entries.filter((entry) => entry.action === "create").length,
		existing: entries.filter((entry) => entry.action === "exists").length,
		refused: entries.filter((entry) => entry.action === "refuse").length,
	};
}

/** Plan against a live-read port. Still dry-run: the port has no provisioning method to call. */
export async function planSpacesFromPort(port: SpaceListPort, surfaces: readonly string[]): Promise<SpacePlan> {
	return planSpaceProvisioning(desiredSpaces(surfaces), await port.listSpaces());
}

/** The apply path is absent by design (XFD-73): a plan never provisions without an operator, outside this code. */
export function applySpacePlan(_plan: SpacePlan): { ok: false; reason: string } {
	return { ok: false, reason: "apply path absent: space provisioning is an operator action outside this codebase; this command is plan-only" };
}
