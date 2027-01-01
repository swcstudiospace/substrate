/**
 * XFD-74 (Phase 136): the Hindsight bank -> Anda Space mapping registry.
 *
 * `memory-space-registry.json` beside this module is the registry file: one
 * row per surface mapping its Hindsight bank (`sub-<surface>`, via
 * `bankForSurface`) to its Anda space (`sub-<surface>`, via `spaceForSurface`),
 * plus the shared row. This module parses the file defensively, reports drift
 * against the banks/spaces the live code derives, and answers scope questions.
 * Cross-scope access is default-deny: a surface reaches only its own space and
 * the shared space; an unmapped bank or space reaches nothing.
 */
import { readFileSync } from "node:fs";
import { SHARED_SPACE, spaceForSurface } from "./anda/port.ts";
import { SURFACES } from "./types.ts";
import { bankForSurface, hindsightBankPrefixFromEnv, type HindsightConfig } from "./planes/hindsight.ts";

/** One registry row: a surface, its bank (null only for shared), and its space. */
export interface SpaceMapping {
	surface: string;
	bank: string | null;
	space: string;
}

/** The parsed registry file. */
export interface SpaceRegistry {
	version: 1;
	mappings: SpaceMapping[];
}

/** The drift between the registry and the banks/spaces the code derives today. */
export interface SpaceDrift {
	/** Registry rows whose bank or space no longer matches the derived name. */
	mismatched: { surface: string; expectedBank: string | null; expectedSpace: string | null; foundBank: string | null; foundSpace: string }[];
	/** Surfaces with more than one registry row: its own drift signal, never a (possibly false) mismatch entry. */
	duplicateSurfaces: string[];
	/** Banks claimed by more than one registry row: access denies them, so drift must not read them as mapped. */
	duplicateBanks: string[];
	/** Surfaces the code derives but the registry does not map. */
	unmappedSurfaces: string[];
	/** Banks present on the plane with no registry row. */
	unmappedBanks: string[];
	/** Spaces present on the nexus with no registry row. */
	unmappedSpaces: string[];
	/** True when every list above is empty. */
	clean: boolean;
}

function stringOrNull(value: unknown): string | null {
	return typeof value === "string" && value !== "" && !/[\s\p{Cc}]/u.test(value) ? value : null;
}

/** Only surfaces the code declares (plus `shared`) derive anything: a well-formed but unknown name maps nothing. */
function isKnownSurface(surface: string): boolean {
	return surface === "shared" || (SURFACES as readonly string[]).includes(surface);
}

function derivedSpaceFor(surface: string): string | null {
	if (!isKnownSurface(surface)) return null;
	return surface === "shared" ? SHARED_SPACE : spaceForSurface(surface);
}

function derivedBankFor(surface: string, config: Pick<HindsightConfig, "bankPrefix"> = { bankPrefix: hindsightBankPrefixFromEnv() }): string | null {
	if (!isKnownSurface(surface)) return null; // align with derivedSpaceFor: unknown surfaces derive nothing, not a bank name
	return surface === "shared" ? null : bankForSurface(config, surface);
}

/** Parse the registry JSON defensively: malformed rows are skipped individually (never thrown), preserving the rest so drift reporting localizes the bad row and accessors deny the affected surface (no row => no match). Duplicate/conflicting rows are preserved so drift reporting can localize them; accessors still deny duplicates (exactly-one match + derived equality). */
export function parseSpaceRegistry(raw: unknown): SpaceRegistry {
	const empty: SpaceRegistry = { version: 1, mappings: [] };
	if (raw === null || typeof raw !== "object" || Array.isArray(raw) || !("mappings" in raw)) return empty;
	// A present version other than 1 is unsupported semantics: fail closed to empty rather than parse as v1.
	if ("version" in raw && raw.version !== 1) return empty;
	const rows: unknown = raw.mappings;
	if (!Array.isArray(rows)) return empty;
	const mappings: SpaceMapping[] = [];
	for (const row of rows) {
		// Skip malformed rows individually: one bad row denies only its own surface (no row => no match),
		// instead of emptying the whole registry and reporting every surface unmapped.
		if (row === null || typeof row !== "object" || Array.isArray(row)) continue;
		if (!("surface" in row) || !("space" in row) || !("bank" in row)) continue;
		const surface = stringOrNull(row.surface);
		const space = stringOrNull(row.space);
		const bank = row.bank === null ? null : stringOrNull(row.bank);
		// A present bank must be null or a non-empty string; a non-string bank is malformed, never coerced to null.
		if (row.bank !== null && bank === null) continue;
		if (surface === null || space === null) continue;
		// Duplicates are preserved for driftReport localization; spaceForBank/canAccessSpace deny non-unique matches.
		mappings.push({ surface, bank, space });
	}
	return { version: 1, mappings };
}

/** The registry the code derives today from the surface list: `sub-<surface>` bank and space per surface, plus shared. */
export function derivedRegistry(surfaces: readonly string[], config: Pick<HindsightConfig, "bankPrefix">): SpaceRegistry {
	const mappings: SpaceMapping[] = [];
	const seen = new Set<string>();
	for (const surface of surfaces) {
		// `shared` is the special row pushed below (bank null, space SHARED_SPACE); never also derive a
		// `sub-shared` bank/space row for it, or the registry would carry the shared surface twice.
		if (surface === "shared" || seen.has(surface)) continue;
		const space = spaceForSurface(surface);
		if (space === null) continue;
		seen.add(surface);
		mappings.push({ surface, bank: bankForSurface(config, surface), space });
	}
	// Only append shared when at least one derived row (or `shared` itself) is in scope: an empty
	// deployment derives an empty registry, not a lone shared row driftReport would demand.
	if (mappings.length > 0 || surfaces.includes("shared")) mappings.push({ surface: "shared", bank: null, space: SHARED_SPACE });
	return { version: 1, mappings };
}

/**
 * Drift of `registry` against the surfaces/banks/spaces observed today.
 * `observedBanks`/`observedSpaces` are what the planes actually hold; a bank
 * or space with no registry row is unmapped and therefore unreachable.
 */
export function driftReport(
	registry: SpaceRegistry,
	surfaces: readonly string[],
	config: Pick<HindsightConfig, "bankPrefix">,
	observedBanks: readonly string[] = [],
	observedSpaces: readonly string[] = [],
): SpaceDrift {
	const derived = derivedRegistry(surfaces, config);
	const bySurface = new Map(registry.mappings.map((row) => [row.surface, row]));
	// Duplicate surface rows are drift, never silently last-wins.
	const duplicateSurfaces = [...new Set(registry.mappings.map((row) => row.surface).filter((surface, index, all) => all.indexOf(surface) !== index))];
	const mismatched: SpaceDrift["mismatched"] = [];
	const unmappedSurfaces: string[] = [];
	for (const expected of derived.mappings) {
		// Report the first offending row, not the last-wins row, so a duplicate whose correct row
		// follows a wrong one still localizes to the wrong bank/space instead of found == expected.
		const found = registry.mappings.filter((row) => row.surface === expected.surface).find((row) => row.bank !== expected.bank || row.space !== expected.space) ?? bySurface.get(expected.surface);
		if (found === undefined) {
			unmappedSurfaces.push(expected.surface);
		} else if (found.bank !== expected.bank || found.space !== expected.space) {
			mismatched.push({
				surface: expected.surface,
				expectedBank: expected.bank,
				expectedSpace: expected.space,
				foundBank: found.bank,
				foundSpace: found.space,
			});
		}
	}
	// Registry rows for surfaces the code no longer derives are drift too, even when unique and unobserved.
	const derivedSurfaces = new Set(derived.mappings.map((row) => row.surface));
	for (const row of registry.mappings) {
		if (!derivedSurfaces.has(row.surface) && !mismatched.some((entry) => entry.surface === row.surface)) {
			mismatched.push({ surface: row.surface, expectedBank: null, expectedSpace: null, foundBank: row.bank, foundSpace: row.space });
		}
	}
	const claimsOf = (rows: readonly SpaceMapping[]): Map<string, Map<string, number>> => {
		const claims = new Map<string, Map<string, number>>();
		for (const row of rows) {
			if (row.bank === null) continue;
			const perSurface = claims.get(row.bank) ?? new Map<string, number>();
			perSurface.set(row.surface, (perSurface.get(row.surface) ?? 0) + 1);
			claims.set(row.bank, perSurface);
		}
		return claims;
	};
	const bankClaims = claimsOf(registry.mappings);
	const derivedClaims = claimsOf(derived.mappings);
	const claimsMatchDerived = (bank: string): boolean => {
		const claimed = bankClaims.get(bank);
		const derivedForBank = derivedClaims.get(bank);
		if (claimed === undefined || derivedForBank === undefined || claimed.size !== derivedForBank.size) return false;
		return [...claimed].every(([surface, count]) => derivedForBank.get(surface) === count);
	};
	const claimRowCount = (bank: string): number => [...(bankClaims.get(bank)?.values() ?? [])].reduce((sum, count) => sum + count, 0);
	// A bank shared by exactly the surfaces the derivation shares it across, each exactly once (the
	// bankForSurface alias: muse writes to claude-code's bank), is the derived topology, not drift;
	// any other multi-row claim on one bank — including a duplicated row for a single surface — is
	// duplicate drift, and the bank reads unmapped below, never mapped/clean.
	const duplicateBanks = [...bankClaims.keys()].filter((bank) => claimRowCount(bank) > 1 && !claimsMatchDerived(bank));
	// A bank claimed by duplicate rows is denied by spaceForBank, so it must read unmapped here, never mapped/clean.
	const mappedBanks = new Set([...bankClaims.keys()].filter((bank) => claimsMatchDerived(bank)));
	const mappedSpaces = new Set(registry.mappings.map((row) => row.space));
	const unmappedBanks = observedBanks.filter((bank) => !mappedBanks.has(bank));
	const unmappedSpaces = observedSpaces.filter((space) => !mappedSpaces.has(space));
	return {
		mismatched,
		duplicateSurfaces,
		duplicateBanks,
		unmappedSurfaces,
		unmappedBanks,
		unmappedSpaces,
		clean: mismatched.length === 0 && duplicateSurfaces.length === 0 && duplicateBanks.length === 0 && unmappedSurfaces.length === 0 && unmappedBanks.length === 0 && unmappedSpaces.length === 0,
	};
}

/**
 * Drift report with the bank prefix read from the environment. This is the seam operator scripts use:
 * `planes/hindsight` stays reachable only through substrate-mcp (store-lock), so scripts must not import it.
 */
export function driftReportFromEnv(
	registry: SpaceRegistry,
	surfaces: readonly string[],
	observedBanks: readonly string[] = [],
	observedSpaces: readonly string[] = [],
	env: Record<string, string | undefined> = process.env,
): SpaceDrift {
	return driftReport(registry, surfaces, { bankPrefix: hindsightBankPrefixFromEnv(env) }, observedBanks, observedSpaces);
}

/** The Anda space a Hindsight bank maps to, or null when the bank is unmapped (default-deny). */
export function spaceForBank(registry: SpaceRegistry, bank: string, config: Pick<HindsightConfig, "bankPrefix"> = { bankPrefix: hindsightBankPrefixFromEnv() }): string | null {
	const matches = registry.mappings.filter((row) => row.bank === bank);
	if (matches.length !== 1) return null;
	const row = matches[0] as SpaceMapping;
	// A tampered/duplicate row must not map a bank to an arbitrary space: both halves must be the derived ones for its surface.
	if (row.space !== derivedSpaceFor(row.surface) || row.bank !== derivedBankFor(row.surface, config)) return null;
	return row.space;
}

/** The Hindsight bank a surface writes to, or null when unmapped. */
export function bankForMappedSurface(registry: SpaceRegistry, surface: string, config: Pick<HindsightConfig, "bankPrefix"> = { bankPrefix: hindsightBankPrefixFromEnv() }): string | null {
	const matches = registry.mappings.filter((row) => row.surface === surface);
	if (matches.length !== 1) return null;
	const row = matches[0] as SpaceMapping;
	if (row.space !== derivedSpaceFor(surface) || row.bank !== derivedBankFor(surface, config)) return null;
	return row.bank;
}

/**
 * Cross-scope access, default-deny: a surface reaches its own space and the
 * shared space, nothing else — and an unknown surface reaches nothing at all.
 */
export function canAccessSpace(registry: SpaceRegistry, surface: string, space: string, config: Pick<HindsightConfig, "bankPrefix"> = { bankPrefix: hindsightBankPrefixFromEnv() }): boolean {
	const matches = registry.mappings.filter((row) => row.surface === surface);
	if (matches.length !== 1) return false;
	const own = matches[0] as SpaceMapping;
	// Authorize against the derived space AND bank, not the registry file's claim: a
	// tampered row must match both halves exactly. `shared` is the special
	// SHARED_SPACE row (bank null), not a derived `sub-<surface>` row.
	const derived = derivedSpaceFor(surface);
	const derivedBank = derivedBankFor(surface, config);
	if (derived === null || own.space !== derived || own.bank !== derivedBank) return false;
	if (space === derived) return true;
	if (space !== SHARED_SPACE) return false;
	// The shared leg is granted only by a validated shared registry row (exactly one, bank null,
	// space SHARED_SPACE), never by the SHARED_SPACE constant alone: a missing/tampered/duplicate
	// shared row denies shared access even when the caller's own row is derived-correct.
	const sharedRows = registry.mappings.filter((row) => row.surface === "shared");
	if (sharedRows.length !== 1) return false;
	const shared = sharedRows[0] as SpaceMapping;
	return shared.space === SHARED_SPACE && shared.bank === null;
}

/** The registry file beside this module, resolved the way `client-registry.ts` resolves its own: the release is a git archive of the repo, so the file ships beside the code. */
const SPACE_REGISTRY_URL = new URL("./memory-space-registry.json", import.meta.url);

/**
 * The registry file's rows, parsed defensively. An unreadable or unparseable file is `null`, never an
 * empty registry: "no answer" and "no mappings" are different claims (the client-registry rule).
 */
export function readSpaceRegistry(path: string | URL): SpaceRegistry | null {
	try {
		return parseSpaceRegistry(JSON.parse(readFileSync(path, "utf8")));
	} catch {
		return null;
	}
}

let cachedSpaceRegistry: SpaceRegistry | null | undefined;

/** The repo registry's rows, read once per process; `null` when the file cannot be read. */
export function spaceRegistry(): SpaceRegistry | null {
	if (cachedSpaceRegistry === undefined) cachedSpaceRegistry = readSpaceRegistry(SPACE_REGISTRY_URL);
	return cachedSpaceRegistry;
}

/** One surface's registry-vs-derived comparison: the `memory_space_describe` answer row. */
export interface MemorySpaceDescription {
	surface: string;
	/** The registry file's row for the surface (the first when the file holds several); null when it holds none. */
	registry: SpaceMapping | null;
	/** How many rows the registry file holds for this surface; more than one is drift (verdict `duplicate`). */
	registry_rows: number;
	/** The mapping the code derives today for the surface; null when the surface derives nothing. */
	derived: SpaceMapping | null;
	/** match: the file and the derivation agree. mismatch: both exist and differ. unmapped: the code derives a mapping the file lacks. duplicate: the file holds several rows. stale: the file maps a surface the code no longer derives. unknown: neither side knows the surface. */
	verdict: "match" | "mismatch" | "unmapped" | "duplicate" | "stale" | "unknown";
}

/** The `memory_space_describe` answer: per-surface comparisons plus the registry's whole drift report. */
export interface MemorySpaceReport {
	registry_version: number;
	surfaces: MemorySpaceDescription[];
	drift: SpaceDrift;
	counts: { registry_rows: number; derived_rows: number; matched: number };
}

/**
 * The registry against the derivation, per surface (GAP-T01): what the file claims, what the code derives,
 * and whether they agree. Pure: the caller supplies the parsed registry; `driftReport` supplies the whole-file
 * verdicts (observed banks/spaces are an operator input the tool does not have, so those lists stay empty).
 */
export function describeMemorySpaces(registry: SpaceRegistry, surfaces: readonly string[], config: Pick<HindsightConfig, "bankPrefix">, surface?: string): MemorySpaceReport {
	const derived = derivedRegistry(surfaces, config);
	const derivedBySurface = new Map(derived.mappings.map((row) => [row.surface, row]));
	const names = new Set<string>([...derivedBySurface.keys(), ...registry.mappings.map((row) => row.surface)]);
	if (surface !== undefined) names.add(surface);
	const descriptions: MemorySpaceDescription[] = [];
	for (const name of names) {
		if (surface !== undefined && name !== surface) continue;
		const rows = registry.mappings.filter((row) => row.surface === name);
		const first = rows[0] ?? null;
		const derivedRow = derivedBySurface.get(name) ?? null;
		const verdict: MemorySpaceDescription["verdict"] =
			rows.length > 1 ? "duplicate"
			: rows.length === 0 ? (derivedRow === null ? "unknown" : "unmapped")
			: derivedRow === null ? "stale"
			: first !== null && first.bank === derivedRow.bank && first.space === derivedRow.space ? "match"
			: "mismatch";
		descriptions.push({ surface: name, registry: first, registry_rows: rows.length, derived: derivedRow, verdict });
	}
	descriptions.sort((a, b) => a.surface.localeCompare(b.surface));
	return {
		registry_version: registry.version,
		surfaces: descriptions,
		drift: driftReport(registry, surfaces, config),
		counts: { registry_rows: registry.mappings.length, derived_rows: derived.mappings.length, matched: descriptions.filter((entry) => entry.verdict === "match").length },
	};
}

/** {@link describeMemorySpaces} with the bank prefix read from the environment, the seam the served tool uses. */
export function describeMemorySpacesFromEnv(registry: SpaceRegistry, surface?: string, env: Record<string, string | undefined> = process.env): MemorySpaceReport {
	return describeMemorySpaces(registry, SURFACES, { bankPrefix: hindsightBankPrefixFromEnv(env) }, surface);
}
