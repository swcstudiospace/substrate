/** CF-IDENTITY-01: which authenticated principal and credential made each tool call. */
import { z } from "zod";
import type { SubstrateConfig } from "../../../config.ts";
import { startedFabricViewCache } from "../../../fabric-auth.ts";
import type { Surface } from "../../../types.ts";
import type { IdentityPrincipalAttribution } from "../../catalogue/identity.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { NO_INPUT, NOTE, ownOrOperator, SHORT, WHEN } from "./shared.ts";

export const ATTRIBUTION = "CF-IDENTITY-01";

/** The part of the fabric registry view a dispute is judged against. */
export interface Registry {
	readonly principals: ReadonlyMap<string, { readonly status: string }>;
	readonly revokedCredentialIds: ReadonlySet<string>;
}
export type RegistrySource = (config: SubstrateConfig) => Registry | null;
export const fabricRegistry: RegistrySource = (config) => startedFabricViewCache(config.fabric)?.current() ?? null;

/** What the server's own authentication established about one call. Never built from the request body. */
export interface CallAttribution {
	/** Ledger event id or request id. */
	readonly requestId: string;
	readonly tool: string;
	readonly surface: Surface | null;
	/** Set by a `fabric_present` accept of the same request. */
	readonly fabric?: { readonly principalId: string; readonly credentialId: string } | undefined;
}

interface Data extends Omit<IdentityPrincipalAttribution, "eventId" | "principalId" | "credentialId"> {
	readonly requestId: string;
	readonly principalId?: string | undefined;
	readonly credentialId?: string | undefined;
	readonly disputeReason?: string | undefined;
}

const INPUT = z.object({
	requestId: SHORT,
	tool: SHORT,
	surface: SHORT,
	authPath: z.enum(["legacy", "fabric", "anonymous"]),
	principalId: SHORT.optional(),
	credentialId: SHORT.optional(),
	at: WHEN,
});

const inactive = (registry: Registry, data: Data): boolean =>
	registry.principals.get(data.principalId ?? "")?.status !== "active" || registry.revokedCredentialIds.has(data.credentialId ?? "");

export class Attributions {
	/** Calls whose attribution could not be stored. They are never filled in later from a caller's claim. */
	lost = 0;

	async record(context: ServerContext, call: CallAttribution): Promise<boolean> {
		try {
			const fabric = call.fabric;
			const made = await context.features.create(ATTRIBUTION, {
				requestId: call.requestId,
				tool: call.tool,
				surface: call.surface ?? "unknown",
				authPath: fabric !== undefined ? "fabric" : call.surface === null ? "anonymous" : "legacy",
				...(fabric === undefined ? {} : { principalId: fabric.principalId, credentialId: fabric.credentialId }),
				at: context.deps.now().toISOString(),
			});
			if (!made.ok) throw new Error(made.error);
			if (made.record.state === "observed") {
				const moved = await context.features.act(ATTRIBUTION, made.record.key, fabric === undefined ? "unattribute" : "attribute");
				if (!moved.ok) throw new Error(moved.error);
			}
			return true;
		} catch {
			this.lost += 1;
			return false;
		}
	}
}

export function attributionModule(attributions: Attributions, registry: RegistrySource): FeatureModule {
	return feature<Data>({
		id: ATTRIBUTION,
		read: (actor, record) => ownOrOperator(actor, record.data.surface),
		create: creation<Data, z.infer<typeof INPUT>>({
			role: "server",
			input: INPUT,
			key: (input) => `${input.requestId}|${input.tool}`,
			data: ({ input }) => input,
		}),
		actions: {
			attribute: action<Data, unknown>({
				from: ["observed"],
				to: "attributed",
				role: "server",
				input: NO_INPUT,
				guard: ({ record }) => (record.data.authPath === "fabric" && record.data.principalId && record.data.credentialId ? null : "no fabric accept named a principal and credential"),
				event: "identity.attribution.recorded",
			}),
			unattribute: action<Data, unknown>({
				from: ["observed"],
				to: "unattributed",
				role: "server",
				input: NO_INPUT,
				guard: ({ record }) => (record.data.authPath === "fabric" ? "a fabric accept named a principal" : null),
				// No ledger event: nearly every legacy-token call ends here, and the record already holds the fact.
			}),
			dispute: action<Data, { reason: string }>({
				from: ["attributed"],
				to: "disputed",
				role: "operator",
				input: z.object({ reason: NOTE }),
				guard: ({ deps, record }) => {
					const view = registry(deps.config);
					if (view === null) return "the principal registry view is not available";
					return inactive(view, record.data) ? null : "the registry shows the principal active and the credential not revoked";
				},
				data: ({ record, input }) => ({ ...record.data, disputeReason: input.reason }),
				event: "identity.attribution.disputed",
			}),
			restore: action<Data, unknown>({
				from: ["disputed"],
				to: "attributed",
				role: "operator",
				input: NO_INPUT,
				guard: ({ deps, record }) => {
					const view = registry(deps.config);
					if (view === null) return "the principal registry view is not available";
					return inactive(view, record.data) ? "the registry does not show the principal active" : null;
				},
				event: "identity.attribution.recorded",
			}),
		},
		queries: {
			activity: query<{ principalId?: string | undefined }>({
				role: "surface",
				input: z.object({ principalId: SHORT.optional() }),
				run: async (context) => {
					const found = new Map<string, { principalId: string; surfaces: Set<string>; calls: number; firstSeenAt: string; lastSeenAt: string }>();
					for await (const record of walkRecords<Data>(context, ATTRIBUTION, { state: "attributed" })) {
						const { principalId, surface, at } = record.data;
						if (principalId === undefined || !ownOrOperator(context.actor, surface)) continue;
						if (context.input.principalId !== undefined && context.input.principalId !== principalId) continue;
						const row = found.get(principalId) ?? { principalId, surfaces: new Set<string>(), calls: 0, firstSeenAt: at, lastSeenAt: at };
						row.surfaces.add(surface);
						row.calls += 1;
						if (at < row.firstSeenAt) row.firstSeenAt = at;
						if (at > row.lastSeenAt) row.lastSeenAt = at;
						found.set(principalId, row);
					}
					return { principals: [...found.values()].map((row) => ({ ...row, surfaces: [...row.surfaces] })), lost: attributions.lost };
				},
			}),
		},
	});
}
