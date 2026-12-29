/**
 * W4.4: the governance-equivalence subset for the claude-mem plane — what
 * stands between a provider item and a caller, mirroring what Hindsight
 * items pass before they are served:
 *
 *   1. **Per-scope grants.** Hindsight serving is gated by the memory-scope
 *      registry (`memory-scope.ts`): a registered scope is served to its
 *      owner, or to a surface holding a grant for it. A claude-mem item's
 *      only scope signal is its provider project, so the project is mapped
 *      to a memory scope (`claudeMemProjectScope`): a project that itself
 *      parses as a scope keeps that scope, and a project named after a
 *      surface (the W1 identity default: one project per surface, named
 *      after the surface) maps to that surface's `agent:` scope. When the
 *      mapped scope is REGISTERED, `authorizeMemoryScope` decides — owner
 *      or grant, exactly as for Hindsight. When it is not registered, the
 *      scope law's own rule applies (registering a scope is what brings it
 *      under governance) and the W3 per-surface project rule stands in its
 *      place: an item whose project names another known surface is not
 *      served to this caller.
 *   2. **Forgotten-entry withholding.** Hindsight withholding works in the
 *      substrate's index id space; the provider's ids are a different space
 *      and no provider call in the connector surface deletes or forgets an
 *      item. The enforceable subset is a withholding MAPPING held by the
 *      operator: `CLAUDE_MEM_WITHHELD_IDS`, a JSON array of provider item
 *      ids that must never be served. A withheld id is dropped before
 *      grouping, whatever its project. A mapping that is present but
 *      unparseable fails CLOSED: nothing is served, because serving
 *      unfiltered on a broken withholding list is the fail-open direction.
 *
 * What this does NOT claim (the recorded remainder, not equivalence):
 * the provider returns no per-item grant or scope metadata beyond the
 * project name, so governance can only ever be as precise as the project
 * mapping; a substrate forget of a governed index entry cannot name a
 * provider item, so withholding covers only the ids the operator maps;
 * and nothing here deletes anything provider-side.
 *
 * Exposure note (W4 record): the provider account holds no synced
 * memories today, so this filter currently guards an empty set — it is
 * built and tested now so the first synced item is served under it.
 */
import { authorizeMemoryScope, canonicalMemoryScope, isGovernedScope, type MemoryScopeConfig } from "../memory-scope.ts";
import type { ParseOutcome } from "../repo-scope.ts";
import { SURFACES, type Surface } from "../types.ts";
import type { ClaudeMemItem } from "./claude-mem.ts";

/** The env name of the withholding mapping; registered in `flag-registry.ts`, resolved by `config.ts`. */
export const CLAUDE_MEM_WITHHELD_IDS_ENV = "CLAUDE_MEM_WITHHELD_IDS";

/**
 * Parse `CLAUDE_MEM_WITHHELD_IDS`: a JSON array of provider item ids.
 * Unset or blank is an empty mapping. Every problem is reported, never
 * skipped: a silently dropped entry would serve an item the operator
 * believes withheld — the fail-open direction.
 */
export function parseClaudeMemWithheldIds(raw: string | undefined): ParseOutcome<ReadonlySet<string>> {
	if (raw === undefined || raw.trim() === "") return { ok: true, value: new Set<string>() };
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return { ok: false, problem: `${CLAUDE_MEM_WITHHELD_IDS_ENV} is not valid JSON` };
	}
	if (!Array.isArray(value)) return { ok: false, problem: `${CLAUDE_MEM_WITHHELD_IDS_ENV} must be a JSON array of provider item ids` };
	const ids = new Set<string>();
	for (const entry of value) {
		if (typeof entry !== "string" || entry.trim() === "") return { ok: false, problem: `${CLAUDE_MEM_WITHHELD_IDS_ENV} entries must be non-empty provider item ids` };
		ids.add(entry);
	}
	return { ok: true, value: ids };
}

/** The governance a claude-mem recall leg serves under: the memory-scope registry and grants, plus the withholding mapping. */
export interface ClaudeMemGovernance {
	/** The same registry and grants the Hindsight gates decide on (`service.memoryScopeState`). */
	scope: MemoryScopeConfig;
	/** Provider item ids that must never be served. */
	withheldIds: ReadonlySet<string>;
	/**
	 * True when a withholding mapping was configured but could not be
	 * parsed. Serving fails closed (no claude-mem items at all) rather
	 * than serving without the withholding the operator asked for.
	 */
	withholdingBroken: boolean;
}

/**
 * The memory scope a provider project maps to, or null when it maps to
 * none: a project that itself parses as a canonical scope keeps that
 * scope; a project named after a surface maps to that surface's `agent:`
 * scope (the identity default names one project per surface, after the
 * surface). Anything else — a repo name, a free-form project — names no
 * scope and makes no governance claim.
 */
export function claudeMemProjectScope(project: string): string | null {
	const direct = canonicalMemoryScope(project);
	if (direct !== null) return direct;
	if ((SURFACES as readonly string[]).includes(project)) return `agent:${project}`;
	return null;
}

function asSurface(callerSurface: string | null): Surface | null {
	return callerSurface !== null && (SURFACES as readonly string[]).includes(callerSurface) ? (callerSurface as Surface) : null;
}

/**
 * The serving filter: the items of one claude-mem recall that may be
 * served to `callerSurface`, in the provider's order. An item is served
 * only when it passes, in order:
 *
 *   1. the withholding mapping (a withheld id is never served);
 *   2. when its project maps to a REGISTERED scope, the scope gate
 *      (`authorizeMemoryScope` read: owner, or a grant covering read) —
 *      a grant here can allow a cross-surface read the W3 rule would
 *      refuse, which is the point of a grant;
 *   3. otherwise the W3 per-surface project rule: a project naming
 *      another known surface is that surface's memory and is not served;
 *      a project naming no surface makes no surface claim and is served.
 *
 * An item naming no project passes 2–3 untouched (withholding still
 * applies). A broken withholding mapping serves nothing.
 */
export function filterClaudeMemItemsForServing(items: readonly ClaudeMemItem[], callerSurface: string | null, governance: ClaudeMemGovernance): ClaudeMemItem[] {
	if (governance.withholdingBroken) return [];
	const surface = asSurface(callerSurface);
	return items.filter((item) => {
		if (governance.withheldIds.has(item.provenance.id)) return false;
		if (item.project === null) return true;
		const scope = claudeMemProjectScope(item.project);
		if (scope !== null && isGovernedScope(governance.scope, scope)) {
			return authorizeMemoryScope(governance.scope, surface, scope, "read").ok;
		}
		return item.project === callerSurface || !(SURFACES as readonly string[]).includes(item.project);
	});
}
