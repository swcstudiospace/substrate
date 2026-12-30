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
 *      place: an item whose project names another surface — in either the
 *      bare spelling (`omp`) or the scoped spelling (`agent:omp`) — is
 *      that surface's memory and is not served to anyone else.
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
 * Matching is normalized before it is compared (review F-1/F-2): withheld
 * entries are trimmed at parse, and a project is trimmed — and, for the
 * surface-name check, lowercased — before mapping, so a padded or
 * case-variant spelling of a surface's name claims that surface's scope
 * instead of slipping past both the mapping and the fallback.
 *
 * Sole egress: this filter is applied in `claudeMemRecallGroups`
 * (`memory-recall.ts`), the only path that serves claude-mem item content
 * to a caller. The one other connector consumer, the memory-health probe,
 * reads a timeline COUNT and surfaces only an empty/non-empty account
 * reading — no id, text or project ever leaves through it (review F-3).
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
 *
 * This module sits beside `memory-recall.ts`, not under `planes/`:
 * architecture rule R1 bars plane modules from importing the memory
 * cognition modules this filter is built on.
 */
import { authorizeMemoryScope, canonicalMemoryScope, isGovernedScope, type MemoryScopeConfig } from "./memory-scope.ts";
import type { ClaudeMemItem } from "./planes/claude-mem.ts";
import type { ParseOutcome } from "./repo-scope.ts";
import { SURFACES, type Surface } from "./types.ts";

/** The env name of the withholding mapping; registered in `flag-registry.ts`, resolved by `config.ts`. */
export const CLAUDE_MEM_WITHHELD_IDS_ENV = "CLAUDE_MEM_WITHHELD_IDS";

/**
 * Parse `CLAUDE_MEM_WITHHELD_IDS`: a JSON array of provider item ids.
 * Unset or blank is an empty mapping. Entries are stored TRIMMED: an
 * entry the operator padded must still match the provider id it names —
 * storing it raw would withhold nothing while reporting success, the
 * fail-open direction (review F-1). Every other problem is reported,
 * never skipped: a silently dropped entry would serve an item the
 * operator believes withheld.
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
		ids.add(entry.trim());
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
 * none. The project is trimmed first, and the surface-name check is
 * case-insensitive (surfaces are lowercase by definition), so a padded
 * or case-variant spelling of a surface's name maps to that surface's
 * scope instead of to none (review F-2). A project that itself parses
 * as a canonical scope keeps that scope (`parseScope` applies its own
 * per-family case rules: `agent:` ids lowercase, `repo:` ids keep case).
 * Anything else — a repo name, a free-form project — names no scope and
 * makes no governance claim.
 */
export function claudeMemProjectScope(project: string): string | null {
	const trimmed = project.trim();
	const direct = canonicalMemoryScope(trimmed);
	if (direct !== null) return direct;
	const lowered = trimmed.toLowerCase();
	if ((SURFACES as readonly string[]).includes(lowered)) return `agent:${lowered}`;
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
 *   3. when its project maps to an UNREGISTERED `agent:` scope, the W3
 *      per-surface rule applied to the surface the scope names: the
 *      scoped spelling (`agent:omp`) claims that surface's identity
 *      exactly as the bare spelling (`omp`) does, so it is served only
 *      to that surface (review F-4);
 *   4. otherwise the W3 per-surface project rule on the trimmed project:
 *      a project naming another known surface is that surface's memory
 *      and is not served; a project naming no surface makes no surface
 *      claim and is served.
 *
 * An item naming no project passes 2–4 untouched (withholding still
 * applies). A broken withholding mapping serves nothing.
 */
export function filterClaudeMemItemsForServing(items: readonly ClaudeMemItem[], callerSurface: string | null, governance: ClaudeMemGovernance): ClaudeMemItem[] {
	if (governance.withholdingBroken) return [];
	const surface = asSurface(callerSurface);
	// The caller is normalized with the same rules as the project (F-2/F-5):
	// a padded or case-variant caller spelling still names its own surface,
	// so the scoped-spelling rule and the per-surface rule compare canonical
	// forms on both sides. (Callers through claudeMemLegAllowed are always
	// canonical already; this keeps the pure function honest for any caller.)
	const caller = callerSurface === null ? null : callerSurface.trim().toLowerCase();
	return items.filter((item) => {
		if (governance.withheldIds.has(item.provenance.id)) return false;
		if (item.project === null) return true;
		const project = item.project.trim();
		const scope = claudeMemProjectScope(project);
		if (scope !== null && isGovernedScope(governance.scope, scope)) {
			return authorizeMemoryScope(governance.scope, surface, scope, "read").ok;
		}
		if (scope?.startsWith("agent:")) return scope === `agent:${caller}`;
		return project === caller || !(SURFACES as readonly string[]).includes(project.toLowerCase());
	});
}
