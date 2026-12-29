/** CF-IDENTITY-07, 08 and 13: authority that expires by itself — operator elevation, memory write grants, rate limits. */
import { z } from "zod";
import type { AdmissionClass } from "@substrate/observability";
import type { BucketLimit } from "../../../admission.ts";
import type { MemoryGrant } from "../../../memory-policy.ts";
import { isGuestSurface, isSwarmSurface, MEMORY_KINDS, MEMORY_SCOPE_CLASSES, SURFACES, type MemoryKind, type MemoryScopeClass, type Surface } from "../../../types.ts";
import type { IdentityBudgetOverride, IdentityOperatorElevation, IdentityWriteGrantLease } from "../../catalogue/identity.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { configuredOperator, digestOf, message, NO_INPUT, NOTE, note, ownOrOperator, SHORT, WHEN } from "./shared.ts";

export const ELEVATION = "CF-IDENTITY-07";
export const GRANT = "CF-IDENTITY-08";
export const BUDGET = "CF-IDENTITY-13";
export const REQUEST_WINDOW_MS = 15 * 60_000;
/** The request window a retried request falls into. */
const windowOf = (): number => Math.floor(Date.now() / REQUEST_WINDOW_MS);
const past = (context: ServerContext, at: string | undefined): boolean => at !== undefined && context.deps.now().toISOString() >= at;
const inMinutes = (context: ServerContext, minutes: number): string => new Date(context.deps.now().getTime() + minutes * 60_000).toISOString();

interface Elevation extends IdentityOperatorElevation {
	readonly requestEndsAt: string;
	readonly approvedBy?: string;
	readonly expiresAt?: string;
}

const ELEVATE = z.object({ operations: z.array(SHORT).min(1).max(20), reason: NOTE, minutes: z.number().int().min(1).max(480) });
/** A grant never widens an unattended or outside surface. */
const unelevatable = (surface: string): boolean => surface === "substrate" || isGuestSurface(surface) || isSwarmSurface(surface as Surface);

/** The generic data plane tools reach every feature's approvals, so no grant ever covers them. */
const generic = (operation: string): boolean => operation.startsWith("dataplane_");

/** Whether `surface` holds a live elevation for `operation`. A grant that cannot be read is no grant. */
export async function elevationAllows(context: ServerContext, surface: Surface, operation: string): Promise<boolean> {
	if (unelevatable(surface) || generic(operation)) return false;
	try {
		for await (const record of walkRecords<Elevation>(context, ELEVATION, { keyPrefix: `${surface}:`, state: "active" })) {
			const { operations, expiresAt } = record.data;
			if (!operations.includes(operation) || expiresAt === undefined || past(context, expiresAt)) continue;
			await note(context, "identity.elevation.used", `${surface} used an elevation`, { elevationId: record.key, operation, at: context.deps.now().toISOString() }, surface);
			return true;
		}
		return false;
	} catch (cause) {
		process.stderr.write(`[substrate] elevation not readable: ${message(cause)}\n`);
		return false;
	}
}

export function elevationModule(): FeatureModule {
	const ended = (from: string, to: string, role: "server" | "operator", guard?: (context: ServerContext & { readonly record: FeatureRecord<Elevation> }) => string | null) =>
		action<Elevation, unknown>({ from: [from], to, role, input: NO_INPUT, ...(guard === undefined ? {} : { guard }), event: "identity.elevation.ended" });
	return feature<Elevation>({
		id: ELEVATION,
		create: creation<Elevation, z.infer<typeof ELEVATE>>({
			role: "surface",
			input: ELEVATE,
			key: (input, actor) => `${actor.surface}:${digestOf(input.reason)}:${windowOf()}`,
			guard: ({ input }) => (input.operations.some(generic) ? "the generic data plane tools are never elevated" : null),
			data: (context) => ({
				...context.input,
				surface: context.actor.surface,
				requestedAt: context.deps.now().toISOString(),
				requestEndsAt: new Date(context.deps.now().getTime() + REQUEST_WINDOW_MS).toISOString(),
			}),
			event: "identity.elevation.requested",
		}),
		actions: {
			approve: action<Elevation, unknown>({
				from: ["requested"],
				to: "active",
				role: "peer",
				input: NO_INPUT,
				guard: (context) => {
					if (!configuredOperator(context.deps.config, context.actor)) return "only a configured operator approves an elevation";
					if (unelevatable(context.record.data.surface)) return "a swarm, guest or host-job surface is never elevated";
					return past(context, context.record.data.requestEndsAt) ? "the request has expired" : null;
				},
				data: (context) => ({ ...context.record.data, approvedBy: context.actor.surface, expiresAt: inMinutes(context, context.record.data.minutes) }),
				event: "identity.elevation.granted",
			}),
			deny: ended("requested", "denied", "operator"),
			lapse: ended("requested", "expired", "server", (context) => (past(context, context.record.data.requestEndsAt) ? null : "the request window is still open")),
			expire: ended("active", "expired", "server", (context) => (past(context, context.record.data.expiresAt) ? null : "the minutes have not elapsed")),
			revoke: ended("active", "revoked", "operator"),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for await (const record of walkRecords(context, ELEVATION, { state: ["requested", "active"] })) {
					await context.features.act(ELEVATION, record.key, record.state === "active" ? "expire" : "lapse");
				}
			},
		},
	});
}

interface Grant extends IdentityWriteGrantLease {
	readonly requestedBy: string;
	readonly approvedBy?: string;
}

const PROPOSE = z.object({
	surfaces: z.array(SHORT).min(1).max(20),
	scopes: z.array(SHORT).min(1).max(10),
	kinds: z.array(SHORT).min(1).max(20),
	expiresAt: WHEN,
	reason: NOTE,
});
const sorted = (values: readonly string[]): string[] => [...new Set(values)].sort();

function invalidGrant(context: ServerContext, data: Grant): string | null {
	const surface = data.surfaces.find((name) => !(SURFACES as readonly string[]).includes(name) || isGuestSurface(name));
	if (surface !== undefined) return `unknown or guest surface ${surface}`;
	const scope = data.scopes.find((name) => !(MEMORY_SCOPE_CLASSES as readonly string[]).includes(name));
	if (scope !== undefined) return `unknown scope ${scope}`;
	const kind = data.kinds.find((name) => !(MEMORY_KINDS as readonly string[]).includes(name));
	if (kind !== undefined) return `unknown kind ${kind}`;
	return past(context, data.expiresAt) ? "the expiry has passed" : null;
}

/** The live leases as grants, to be checked after the built-in and environment ones. None when they cannot be read. */
export async function leaseGrants(context: ServerContext): Promise<MemoryGrant[]> {
	try {
		const grants: MemoryGrant[] = [];
		for await (const record of walkRecords<Grant>(context, GRANT, { state: "active" })) {
			const { surfaces, scopes, kinds, expiresAt } = record.data;
			if (past(context, expiresAt)) continue;
			grants.push({ name: `lease:${record.key}`, surfaces, scopes: scopes as readonly MemoryScopeClass[], kinds: kinds as readonly MemoryKind[] });
		}
		return grants;
	} catch (cause) {
		process.stderr.write(`[substrate] write leases not readable: ${message(cause)}\n`);
		return [];
	}
}

/** Called when a write was allowed by the grant named `lease:…`. */
export async function noteGrantUse(context: ServerContext, grantName: string, surface: Surface, entryId: string): Promise<void> {
	if (!grantName.startsWith("lease:")) return;
	await note(context, "identity.grant.used", `${surface} wrote under a lease`, { leaseId: grantName.slice(6), surface, entryId, at: context.deps.now().toISOString() }, surface);
}

export function writeGrantModule(): FeatureModule {
	const ended = (from: string, to: string, role: "surface" | "operator" | "server", guard?: (context: ServerContext & { readonly record: FeatureRecord<Grant>; readonly actor: { readonly isOperator: boolean; readonly isServer: boolean } }) => string | null) =>
		action<Grant, unknown>({ from: [from], to, role, input: NO_INPUT, ...(guard === undefined ? {} : { guard }), event: "identity.grant.ended" });
	return feature<Grant>({
		id: GRANT,
		read: (actor, record) => ownOrOperator(actor, record.data.requestedBy) || record.data.surfaces.includes(actor.surface),
		create: creation<Grant, z.infer<typeof PROPOSE>>({
			role: "surface",
			input: PROPOSE,
			key: (input) => digestOf(JSON.stringify([sorted(input.surfaces), sorted(input.scopes), sorted(input.kinds), input.expiresAt])),
			data: ({ input, actor }) => ({ surfaces: sorted(input.surfaces), scopes: sorted(input.scopes), kinds: sorted(input.kinds), expiresAt: input.expiresAt, reason: input.reason, requestedBy: actor.surface }),
			event: "identity.grant.proposed",
			effect: async (context) => {
				if (invalidGrant(context, context.record.data) !== null) await context.features.act(GRANT, context.record.key, "reject");
			},
		}),
		actions: {
			approve: action<Grant, unknown>({
				from: ["proposed"],
				to: "active",
				role: "peer",
				input: NO_INPUT,
				guard: (context) => {
					if (!configuredOperator(context.deps.config, context.actor)) return "only a configured operator approves a grant";
					if (context.record.data.surfaces.includes(context.actor.surface)) return "a grantee may not approve its own grant";
					return invalidGrant(context, context.record.data);
				},
				data: ({ record, actor }) => ({ ...record.data, approvedBy: actor.surface }),
				event: "identity.grant.activated",
			}),
			reject: ended("proposed", "rejected", "surface", ({ actor }) => (actor.isOperator || actor.isServer ? null : "only an operator declines a grant")),
			expire: ended("active", "expired", "server", (context) => (past(context, context.record.data.expiresAt) ? null : "the expiry has not passed")),
			revoke: ended("active", "revoked", "operator"),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for await (const record of walkRecords(context, GRANT, { state: "active" })) await context.features.act(GRANT, record.key, "expire");
			},
		},
	});
}

interface Budget extends IdentityBudgetOverride {
	readonly requestEndsAt: string;
	readonly approvedBy?: string;
	readonly expiresAt?: string;
	readonly admitted?: number;
	readonly limited?: number;
}

const RAISE = z.object({
	klass: z.enum(["read", "write", "coordination"]),
	rps: z.number().positive().max(100_000),
	burst: z.number().int().positive().max(100_000),
	minutes: z.number().int().min(1).max(1440),
	reason: NOTE,
});
/** The most an override may raise a class to, as a multiple of its configured limit. */
const MAX_FACTOR = 10;

function overMaximum(context: ServerContext, data: Budget): boolean {
	const limit = context.deps.config.admission.classes[data.klass];
	return data.rps > limit.rps * MAX_FACTOR || data.burst > limit.burst * MAX_FACTOR;
}

/** The process's view of live overrides, and what happened under each. */
export class Budgets {
	private readonly effects = new Map<string, { admitted: number; limited: number }>();

	/** The override of a surface and class, or null so the configured limit applies. */
	async limitFor(context: ServerContext, surface: Surface, klass: AdmissionClass): Promise<(BucketLimit & { readonly overrideId: string }) | null> {
		try {
			for await (const record of walkRecords<Budget>(context, BUDGET, { keyPrefix: `${surface}:${klass}:`, state: "active" })) {
				const { rps, burst, expiresAt } = record.data;
				if (expiresAt !== undefined && !past(context, expiresAt)) return { rps, burst, overrideId: record.key };
			}
		} catch (cause) {
			process.stderr.write(`[substrate] budget override not readable: ${message(cause)}\n`);
		}
		return null;
	}

	decided(overrideId: string, admitted: boolean): void {
		const effect = this.effects.get(overrideId) ?? { admitted: 0, limited: 0 };
		effect[admitted ? "admitted" : "limited"] += 1;
		this.effects.set(overrideId, effect);
	}

	effect(overrideId: string): { readonly admitted: number; readonly limited: number } {
		return this.effects.get(overrideId) ?? { admitted: 0, limited: 0 };
	}
}

export function budgetModule(budgets: Budgets): FeatureModule {
	const ended = (from: string, to: string, role: "server" | "operator", guard?: (context: ServerContext & { readonly record: FeatureRecord<Budget> }) => string | null, event?: string) =>
		action<Budget, unknown>({
			from: [from],
			to,
			role,
			input: NO_INPUT,
			...(guard === undefined ? {} : { guard }),
			data: ({ record }) => ({ ...record.data, ...budgets.effect(record.key) }),
			...(event === undefined ? {} : { event }),
		});
	return feature<Budget>({
		id: BUDGET,
		create: creation<Budget, z.infer<typeof RAISE>>({
			role: "surface",
			input: RAISE,
			key: (input, actor) => `${actor.surface}:${input.klass}:${windowOf()}`,
			guard: ({ actor }) => (isGuestSurface(actor.surface) ? "a guest cannot request a budget" : null),
			data: (context) => ({
				...context.input,
				surface: context.actor.surface,
				requestEndsAt: new Date(context.deps.now().getTime() + REQUEST_WINDOW_MS).toISOString(),
			}),
			event: "identity.budget.requested",
			effect: async (context) => {
				if (overMaximum(context, context.record.data)) await context.features.act(BUDGET, context.record.key, "deny");
			},
		}),
		actions: {
			approve: action<Budget, unknown>({
				from: ["requested"],
				to: "active",
				role: "peer",
				input: NO_INPUT,
				guard: (context) => {
					if (!configuredOperator(context.deps.config, context.actor)) return "only a configured operator approves an override";
					if (overMaximum(context, context.record.data)) return "the limit is above the configured maximum";
					return past(context, context.record.data.requestEndsAt) ? "the request has expired" : null;
				},
				data: (context) => ({ ...context.record.data, approvedBy: context.actor.surface, expiresAt: inMinutes(context, context.record.data.minutes) }),
				event: "identity.budget.raised",
			}),
			deny: ended("requested", "denied", "operator"),
			lapse: ended("requested", "expired", "server", (context) => (past(context, context.record.data.requestEndsAt) ? null : "the request window is still open")),
			expire: ended("active", "expired", "server", (context) => (past(context, context.record.data.expiresAt) ? null : "the minutes have not elapsed"), "identity.budget.restored"),
			revoke: ended("active", "revoked", "operator", undefined, "identity.budget.restored"),
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for await (const record of walkRecords(context, BUDGET, { state: ["requested", "active"] })) {
					await context.features.act(BUDGET, record.key, record.state === "active" ? "expire" : "lapse");
				}
			},
		},
	});
}
