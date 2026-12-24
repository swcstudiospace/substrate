/**
 * Capability-aware routing (Substrate 40 F6, SPE-51534): the fabric knows what each surface can do and routes work to one that can carry it.
 *
 * The profiles are operator-declared (`SUBSTRATE_CAPABILITY_REGISTRY`), not surface-reported: a surface cannot grant itself a capability, so a
 * profile is trustworthy exactly as far as the operator who wrote it. A work order names what it needs as a list of capability tokens, set on
 * open as the input field `trigger.evidence.requires` and read at claim from the stored order's `trigger_evidence.requires`.
 * `SUBSTRATE_CAPABILITY_ROUTING` is off, `advisory` (the claim reply says when the claimant lacks a capability; the
 * `capability_route` tool ranks surfaces) or `enforce` (a claim by a surface that lacks one is refused at the claim, before it is taken).
 *
 * Pure: the registry parse, the requirement read and the ranking test without a service. A surface with no declared profile is `undeclared`,
 * never assumed capable and never assumed incapable by ranking; under `enforce` an undeclared claimant lacking the requirements is refused.
 */
import type { ParseOutcome } from "./repo-scope.ts";
import { isGuestSurface, SURFACES, type Surface } from "./types.ts";

export const CAPABILITY_REGISTRY_ENV = "SUBSTRATE_CAPABILITY_REGISTRY";
export const CAPABILITY_MODES = ["off", "advisory", "enforce"] as const;
export type CapabilityMode = (typeof CAPABILITY_MODES)[number];
export const CAPABILITY_MAX_PER_SURFACE = 100;
export const CAPABILITY_MAX_REQUIRES = 20;
const TOKEN = /^[a-z0-9][a-z0-9._:-]{0,63}$/;

export interface CapabilityProfile {
	/** What the surface can do, as tokens (for example `shell`, `browser`, `model:long-context`). */
	capabilities: readonly string[];
	/** Free-form limits the operator records (context window, concurrency); shown, never matched. */
	limits: Readonly<Record<string, number | string>>;
}

export interface CapabilitySettings {
	mode: CapabilityMode;
	registry: ReadonlyMap<Surface, CapabilityProfile>;
}

const isSurface = (value: string): value is Surface => (SURFACES as readonly string[]).includes(value);

/** `SUBSTRATE_CAPABILITY_ROUTING`: off unless exactly `advisory` or `enforce` (case- and space-insensitive). */
export function parseCapabilityMode(raw: string | undefined): CapabilityMode {
	const value = raw?.trim().toLowerCase() ?? "";
	return value === "advisory" || value === "enforce" ? value : "off";
}

/** Parses the registry: a JSON object of surface -> `{capabilities: string[], limits?: object}`. Every problem is reported, never skipped. */
export function parseCapabilityRegistry(raw: string | undefined): ParseOutcome<Map<Surface, CapabilityProfile>> {
	const registry = new Map<Surface, CapabilityProfile>();
	if (raw === undefined || raw.trim() === "") return { ok: true, value: registry };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, problem: `${CAPABILITY_REGISTRY_ENV} is not valid JSON` };
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, problem: `${CAPABILITY_REGISTRY_ENV} must be a JSON object keyed by surface` };
	for (const [surface, value] of Object.entries(parsed)) {
		if (!isSurface(surface)) return { ok: false, problem: `${CAPABILITY_REGISTRY_ENV} key ${JSON.stringify(surface)} is not a surface` };
		if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, problem: `${CAPABILITY_REGISTRY_ENV}.${surface} must be an object` };
		const fields = value as Record<string, unknown>;
		if (Object.keys(fields).some((key) => key !== "capabilities" && key !== "limits")) return { ok: false, problem: `${CAPABILITY_REGISTRY_ENV}.${surface} takes only capabilities and limits` };
		const caps = fields.capabilities;
		if (!Array.isArray(caps) || caps.length > CAPABILITY_MAX_PER_SURFACE || !caps.every((cap) => typeof cap === "string" && TOKEN.test(cap))) {
			return { ok: false, problem: `${CAPABILITY_REGISTRY_ENV}.${surface}.capabilities must be at most ${CAPABILITY_MAX_PER_SURFACE} lower-case tokens` };
		}
		const limits: Record<string, number | string> = {};
		if (fields.limits !== undefined) {
			const given = fields.limits;
			if (given === null || typeof given !== "object" || Array.isArray(given)) return { ok: false, problem: `${CAPABILITY_REGISTRY_ENV}.${surface}.limits must be an object` };
			for (const [name, limit] of Object.entries(given)) {
				if (typeof limit !== "number" && typeof limit !== "string") return { ok: false, problem: `${CAPABILITY_REGISTRY_ENV}.${surface}.limits.${name} must be a number or a string` };
				limits[name] = limit;
			}
		}
		registry.set(surface, { capabilities: [...new Set(caps as string[])].sort(), limits });
	}
	return { ok: true, value: registry };
}

/** The capability tokens a work order requires (`trigger_evidence.requires`); absent means none. */
export function requirementsOf(evidence: Record<string, unknown> | undefined): ParseOutcome<string[]> {
	const raw = evidence?.requires;
	if (raw === undefined) return { ok: true, value: [] };
	if (!Array.isArray(raw) || raw.length > CAPABILITY_MAX_REQUIRES || !raw.every((item) => typeof item === "string" && TOKEN.test(item))) {
		return { ok: false, problem: `requires must be at most ${CAPABILITY_MAX_REQUIRES} lower-case capability tokens` };
	}
	return { ok: true, value: [...new Set(raw as string[])].sort() };
}

/** The required tokens the surface's profile lacks; an undeclared surface lacks all of them. */
export function missingCapabilities(profile: CapabilityProfile | undefined, requires: readonly string[]): string[] {
	const have = new Set(profile?.capabilities ?? []);
	return requires.filter((cap) => !have.has(cap));
}

export interface RankedSurface {
	surface: Surface;
	missing: string[];
}

export interface Routing {
	requires: string[];
	/** Surfaces that hold every requirement, by name. */
	eligible: Surface[];
	/** Declared surfaces missing some, fewest missing first. */
	partial: RankedSurface[];
	/** Surfaces with no declared profile: unknown, not ranked. */
	undeclared: Surface[];
}

/** Ranks every surface for a requirement set. With no requirements every declared surface is eligible. */
export function routeFor(registry: ReadonlyMap<Surface, CapabilityProfile>, requires: readonly string[]): Routing {
	const eligible: Surface[] = [];
	const partial: RankedSurface[] = [];
	const undeclared: Surface[] = [];
	for (const surface of SURFACES) {
		const profile = registry.get(surface);
		if (profile === undefined) {
			// A guest seat is not one of our workers, so an undeclared one is not reported.
			if (!isGuestSurface(surface)) undeclared.push(surface);
			continue;
		}
		const missing = missingCapabilities(profile, requires);
		if (missing.length === 0) eligible.push(surface);
		else partial.push({ surface, missing });
	}
	partial.sort((a, b) => a.missing.length - b.missing.length || (a.surface < b.surface ? -1 : 1));
	return { requires: [...requires], eligible, partial, undeclared };
}

export type ClaimVerdict = { ok: true; missing: [] } | { ok: false; missing: string[] };

/** Whether `surface` may claim an order needing `requires`: no requirements, or a declared profile holding them all. */
export function claimVerdict(registry: ReadonlyMap<Surface, CapabilityProfile>, surface: Surface | null, requires: readonly string[]): ClaimVerdict {
	if (requires.length === 0) return { ok: true, missing: [] };
	const missing = missingCapabilities(surface === null ? undefined : registry.get(surface), requires);
	return missing.length === 0 ? { ok: true, missing: [] } : { ok: false, missing };
}
