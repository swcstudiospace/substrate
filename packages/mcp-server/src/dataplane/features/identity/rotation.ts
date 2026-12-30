/** CF-IDENTITY-03: a token rotation that moves only on recorded use, never on missing data. */
import { z } from "zod";
import { operatorSurfaces, type SubstrateConfig } from "../../../config.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { lastUse } from "./holders.ts";
import { configuredSurface, DIGEST, NO_INPUT, ownOrOperator, SHORT } from "./shared.ts";

export const ROTATION = "CF-IDENTITY-03";
const DAY = 86_400_000;

export interface RotationData {
	readonly surface: string;
	readonly oldDigest: string;
	readonly newDigest: string;
	readonly windowMinutes: number;
	readonly windowEndsAt: string;
	readonly startedBy: string;
	/** When the new digest was first known configured beside the old one. */
	readonly issuedAt?: string;
	readonly cutoverAt?: string;
	readonly newLastAcceptedAt?: string | null;
	readonly oldLastAcceptedAt?: string | null;
	readonly oldStillConfigured?: boolean;
}

const WINDOW = z.number().int().min(1).max(43_200);
const INPUT = z.object({ surface: SHORT, oldDigest: DIGEST, newDigest: DIGEST, windowMinutes: WINDOW });

/** A gateway or operator credential is only completed by an operator. */
function privileged(config: SubstrateConfig, surface: string): boolean {
	return surface === "substrate" || (operatorSurfaces(config) as ReadonlySet<string>).has(surface);
}

async function revoked(context: ServerContext, digest: string): Promise<boolean> {
	return (await context.features.list("CF-IDENTITY-02", { keyPrefix: `${digest}:`, state: "active", limit: 1 })).length > 0;
}

export function rotationModule(): FeatureModule {
	const evidence = async (context: ServerContext, data: RotationData): Promise<RotationData> => ({
		...data,
		newLastAcceptedAt: await lastUse(context, data.newDigest),
		oldLastAcceptedAt: await lastUse(context, data.oldDigest),
		oldStillConfigured: configuredSurface(context.deps.config, data.oldDigest) !== null,
	});
	const after = (at: string | null | undefined, than: string | undefined): boolean => typeof at === "string" && than !== undefined && Date.parse(at) > Date.parse(than);

	return feature<RotationData>({
		id: ROTATION,
		read: (actor, record) => ownOrOperator(actor, record.data.surface),
		create: creation<RotationData, z.infer<typeof INPUT>>({
			role: "surface",
			input: INPUT,
			key: (input) => `${input.surface}:${input.newDigest}`,
			lock: ({ input }) => `identity:rotation:${input.oldDigest}`,
			guard: async (context) => {
				const { input, actor } = context;
				if (!actor.isServer && !ownOrOperator(actor, input.surface)) return "only the surface that owns the credential, or an operator, starts its rotation";
				if (input.oldDigest === input.newDigest) return "the new digest equals the old one";
				for await (const record of walkRecords<RotationData>(context, ROTATION, { state: ["planned", "dual_accept", "cutover_due"] })) {
					if (record.data.oldDigest === input.oldDigest) return `that credential is already rotating (${record.key})`;
				}
				return null;
			},
			data: ({ input, actor, deps }) => ({ ...input, startedBy: actor.surface, windowEndsAt: new Date(deps.now().getTime() + input.windowMinutes * 60_000).toISOString() }),
			effect: async ({ features, record }) => {
				await features.act(ROTATION, record.key, "open");
			},
		}),
		actions: {
			open: action<RotationData, unknown>({
				from: ["planned"],
				to: "dual_accept",
				role: "surface",
				input: NO_INPUT,
				guard: ({ deps, record }) => {
					const { surface, oldDigest, newDigest } = record.data;
					return configuredSurface(deps.config, oldDigest) === surface && configuredSurface(deps.config, newDigest) === surface
						? null
						: "both the old and the new digest must be configured for the surface";
				},
				data: ({ record, deps }) => ({ ...record.data, issuedAt: deps.now().toISOString(), windowEndsAt: new Date(deps.now().getTime() + record.data.windowMinutes * 60_000).toISOString() }),
				event: "identity.rotation.started",
			}),
			cutover: action<RotationData, unknown>({
				from: ["dual_accept"],
				to: "cutover_due",
				role: "server",
				input: NO_INPUT,
				guard: async (context) => {
					const data = await evidence(context, context.record.data);
					if (data.newLastAcceptedAt === null && data.oldLastAcceptedAt === null) return "no use of either digest is recorded";
					if (after(data.newLastAcceptedAt, data.issuedAt) || context.deps.now().toISOString() >= data.windowEndsAt) return null;
					return "the new digest is unused and the window has not ended";
				},
				data: async (context) => ({ ...(await evidence(context, context.record.data)), cutoverAt: context.deps.now().toISOString() }),
				event: "identity.rotation.cutover_due",
			}),
			complete: action<RotationData, unknown>({
				from: ["cutover_due"],
				to: "revoked",
				role: "surface",
				input: NO_INPUT,
				guard: async (context) => {
					const { data } = context.record;
					const { actor, deps } = context;
					if (privileged(deps.config, data.surface) && !actor.isOperator) return "only an operator completes a gateway or operator credential rotation";
					if (!actor.isServer && !ownOrOperator(actor, data.surface)) return "only the surface owner or an operator completes this rotation";
					if (configuredSurface(deps.config, data.oldDigest) !== null && !(await revoked(context, data.oldDigest))) return "the old digest is still configured and not revoked";
					const old = await lastUse(context, data.oldDigest);
					return after(old, data.cutoverAt) ? `the old digest was used at ${old}` : null;
				},
				data: (context) => evidence(context, context.record.data),
				event: "identity.rotation.completed",
			}),
			extend: action<RotationData, { windowMinutes: number }>({
				from: ["cutover_due"],
				to: "dual_accept",
				role: "surface",
				input: z.object({ windowMinutes: WINDOW }),
				guard: async (context) => {
					const data = await evidence(context, context.record.data);
					if (!context.actor.isServer && !ownOrOperator(context.actor, data.surface)) return "only the surface owner or an operator extends the window";
					const old = data.oldLastAcceptedAt;
					return typeof old === "string" && (data.newLastAcceptedAt == null || old > data.newLastAcceptedAt) ? null : "the old digest was not used after the new one";
				},
				data: ({ record, input, deps }) => {
					const { cutoverAt: _cutover, ...data } = record.data;
					return { ...data, windowMinutes: input.windowMinutes, windowEndsAt: new Date(deps.now().getTime() + input.windowMinutes * 60_000).toISOString() };
				},
			}),
			// A plan whose new digest was never configured (a typo) must not block the credential's next rotation.
			withdraw: action<RotationData, unknown>({
				from: ["planned"],
				to: "aborted",
				role: "surface",
				input: NO_INPUT,
				guard: (context) => {
					const data = context.record.data;
					if (!context.actor.isServer && !ownOrOperator(context.actor, data.surface)) return "only the surface owner or an operator withdraws";
					if (configuredSurface(context.deps.config, data.newDigest) !== null) return "the new digest is configured";
					return context.actor.isServer && context.deps.now().toISOString() < data.windowEndsAt ? "the window has not ended" : null;
				},
				event: "identity.rotation.aborted",
			}),
			abort: action<RotationData, unknown>({
				from: ["dual_accept"],
				to: "aborted",
				role: "surface",
				input: NO_INPUT,
				guard: async (context) => {
					const data = context.record.data;
					if (!context.actor.isServer && !ownOrOperator(context.actor, data.surface)) return "only the surface owner or an operator aborts";
					if (configuredSurface(context.deps.config, data.newDigest) !== null) return "the new digest is still configured";
					return (await lastUse(context, data.newDigest)) === null ? null : "the new digest has already been used";
				},
				event: "identity.rotation.aborted",
			}),
		},
		queries: {
			token_age: query<unknown>({
				role: "surface",
				input: NO_INPUT,
				run: async (context) => {
					const now = context.deps.now().getTime();
					const tokens = [];
					for await (const record of walkRecords<RotationData>(context, ROTATION, { state: ["dual_accept", "cutover_due", "revoked"] })) {
						const { surface, newDigest, issuedAt, windowEndsAt } = record.data;
						if (!ownOrOperator(context.actor, surface) || issuedAt === undefined) continue;
						tokens.push({ surface, credentialDigest: newDigest, issuedAt, ageDays: Math.floor((now - Date.parse(issuedAt)) / DAY), state: record.state, overdue: record.state === "dual_accept" && now >= Date.parse(windowEndsAt) });
					}
					return { tokens };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for await (const record of walkRecords<RotationData>(context, ROTATION, { state: ["planned", "dual_accept", "cutover_due"] })) {
					if (record.state === "planned") {
						if (!(await context.features.act(ROTATION, record.key, "open")).ok) await context.features.act(ROTATION, record.key, "withdraw");
					}
					else if (record.state === "cutover_due") await context.features.act(ROTATION, record.key, "complete");
					else if (!(await context.features.act(ROTATION, record.key, "abort")).ok) await context.features.act(ROTATION, record.key, "cutover");
				}
			},
		},
	});
}
