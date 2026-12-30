/** CF-IDENTITY-09: a guest share of one of our graphs that expires and starts at a history floor. */
import { z } from "zod";
import { mayUseGraphRoom } from "../../../guest-tenants.ts";
import { GRAPH_ID_PATTERN, type Surface } from "../../../types.ts";
import type { IdentityGuestGraphShare } from "../../catalogue/identity.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { SEAT } from "./seats.ts";
import { configuredOperator, message, NO_INPUT, note, ownOrOperator, WHEN } from "./shared.ts";

export const SHARE = "CF-IDENTITY-09";

interface Data extends IdentityGuestGraphShare {
	readonly generation: number;
	readonly approvedBy?: string;
}

const INPUT = z.object({
	tenant: z.string().regex(/^[a-z][a-z0-9]{0,23}$/),
	graphId: z.string().regex(GRAPH_ID_PATTERN),
	historyFrom: WHEN.optional(),
	expiresAt: WHEN,
	generation: z.number().int().min(1).max(10_000).default(1),
});

/** Whether the tenant holds a seat: a configured one, or one assigned and unexpired under CF-IDENTITY-10. */
async function holdsSeat(context: ServerContext, tenant: string): Promise<boolean> {
	const now = context.deps.now().toISOString();
	const recorded = new Set<string>();
	for await (const record of walkRecords<{ seat: string; tenant: string; expiresAt: string }>(context, SEAT)) {
		recorded.add(record.data.seat);
		if (record.state === "assigned" && record.data.tenant === tenant && record.data.expiresAt > now) return true;
	}
	for (const [seat, holder] of context.deps.config.guests.tenantOf) if (holder === tenant && !recorded.has(seat)) return true;
	return false;
}

/** The live dynamic share of a graph with a tenant. A share that cannot be read is absent. */
export async function activeShare(context: ServerContext, tenant: string, graphId: string): Promise<FeatureRecord<Data> | null> {
	try {
		const now = context.deps.now().toISOString();
		for await (const record of walkRecords<Data>(context, SHARE, { keyPrefix: `${tenant}:${graphId}:`, state: "active" })) {
			if (record.data.expiresAt > now) return (await holdsSeat(context, tenant)) ? record : null;
		}
	} catch (cause) {
		process.stderr.write(`[substrate] guest shares not readable: ${message(cause)}\n`);
	}
	return null;
}

/** The room gate's answer: the configured shares as before, else a live dynamic one. */
export async function mayUseSharedRoom(context: ServerContext, surface: Surface, graphId: string): Promise<boolean> {
	const guests = context.deps.config.guests;
	if (mayUseGraphRoom(guests, surface, graphId)) return true;
	const tenant = guests.tenantOf.get(surface);
	return tenant !== undefined && (await activeShare(context, tenant, graphId)) !== null;
}

/** What a guest sees of a room: everything on a configured share, from the history floor on a dynamic one. */
export async function shareHistory<M extends { readonly sent_at: string | null }>(context: ServerContext, surface: Surface, graphId: string, messages: readonly M[]): Promise<{ messages: M[]; withheld: number }> {
	const guests = context.deps.config.guests;
	const tenant = guests.tenantOf.get(surface);
	if (tenant === undefined) return { messages: [...messages], withheld: 0 };
	if (mayUseGraphRoom(guests, surface, graphId)) return { messages: [...messages], withheld: 0 };
	const share = await activeShare(context, tenant, graphId);
	if (share === null) return { messages: [], withheld: messages.length };
	const floor = Date.parse(share.data.historyFrom);
	const kept = messages.filter((item) => item.sent_at !== null && Date.parse(item.sent_at) >= floor);
	const withheld = messages.length - kept.length;
	await note(context, "identity.share.read", `${surface} read a shared room`, { shareId: share.key, surface, messages: kept.length, withheld }, surface);
	return { messages: kept, withheld };
}

export function shareModule(): FeatureModule {
	return feature<Data>({
		id: SHARE,
		read: (actor, record) => ownOrOperator(actor, record.data.sharedBy),
		create: creation<Data, z.infer<typeof INPUT>>({
			role: "surface",
			input: INPUT,
			key: (input) => `${input.tenant}:${input.graphId}:${input.generation}`,
			guard: ({ input, deps }) => (input.expiresAt > deps.now().toISOString() ? null : "the expiry has passed"),
			data: ({ input, actor, deps }) => ({ ...input, historyFrom: input.historyFrom ?? deps.now().toISOString(), sharedBy: actor.surface }),
			event: "identity.share.proposed",
		}),
		actions: {
			approve: action<Data, unknown>({
				from: ["proposed"],
				to: "active",
				role: "peer",
				input: NO_INPUT,
				guard: async (context) => {
					if (!configuredOperator(context.deps.config, context.actor)) return "only a configured operator approves a share";
					if (context.record.data.expiresAt <= context.deps.now().toISOString()) return "the expiry has passed";
					return (await holdsSeat(context, context.record.data.tenant)) ? null : "the tenant holds no seat";
				},
				data: ({ record, actor }) => ({ ...record.data, approvedBy: actor.surface }),
				event: "identity.share.activated",
			}),
			withdraw: action<Data, unknown>({ from: ["proposed"], to: "revoked", role: "owner", input: NO_INPUT, event: "identity.share.ended" }),
			expire: action<Data, unknown>({
				from: ["active"],
				to: "expired",
				role: "server",
				input: NO_INPUT,
				guard: ({ record, deps }) => (deps.now().toISOString() >= record.data.expiresAt ? null : "the expiry has not passed"),
				event: "identity.share.ended",
			}),
			revoke: action<Data, unknown>({
				from: ["active"],
				to: "revoked",
				role: "surface",
				input: NO_INPUT,
				guard: async (context) => {
					if (context.actor.isOperator) return null;
					if (!context.actor.isServer) return "only an operator revokes a share";
					return (await holdsSeat(context, context.record.data.tenant)) ? "the tenant still holds a seat" : null;
				},
				event: "identity.share.ended",
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for await (const record of walkRecords(context, SHARE, { state: "active" })) {
					if (!(await context.features.act(SHARE, record.key, "expire")).ok) await context.features.act(SHARE, record.key, "revoke");
				}
			},
		},
	});
}
