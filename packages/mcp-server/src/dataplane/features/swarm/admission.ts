/** CF-SWARM-22: provider slots shared between projects across every host, by operator-set weights. */
import { z } from "zod";
import type { SwarmAdmissionTicket, SwarmShare } from "../../catalogue/swarm.ts";
import { SURFACES } from "../../../types.ts";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, query } from "../../engine/types.ts";
import type { FeatureRecord, ServerContext } from "../../engine/types.ts";
import { byAge, everyRecord } from "./shared.ts";

const ID = "CF-SWARM-22";
export const DEFAULT_CEILING = 8;

export interface TicketData {
	readonly ticket: SwarmAdmissionTicket;
	readonly ttlSeconds: number;
	/** Operator configuration carried by a ticket that never takes a slot. */
	readonly policy: { readonly weight?: number | undefined; readonly ceiling?: number | undefined } | null;
	/** Set on the record that says which surface a host name belongs to; such a record never takes a slot either. */
	readonly claim?: Surface;
}

const id = z.string().min(1).max(128);
const provider = z.string().min(1).max(64);
const INPUT = z.object({
	/* The prefixes name the keyed policy and host records. */
	ticketId: id.refine((value) => !/^(policy|host):/.test(value), "policy: and host: are reserved"),
	project: id,
	host: z.string().min(1).max(64),
	provider,
	ttlSeconds: z.number().int().min(30).max(86_400),
	policy: z.object({ weight: z.number().min(0.1).max(100).optional(), ceiling: z.number().int().min(1).max(10_000).optional() }).optional(),
	/** Written by the server only: the surface the host name belongs to. */
	claim: z.enum(SURFACES).optional(),
});
const NONE = z.object({}).strict();

interface Pool {
	readonly ceiling: number;
	readonly inFlight: number;
	readonly shares: ReadonlyMap<string, SwarmShare>;
	/** Waiting and refused requests, oldest first. */
	readonly queued: readonly FeatureRecord<TicketData>[];
	/** When each project was last granted. */
	readonly lastGrant: ReadonlyMap<string, string>;
}

const policyPrefix = (name: string): string => `policy:${name}:`;

const expired = (data: TicketData, now: number): boolean => Date.parse(data.ticket.expiresAt) <= now;

async function poolOf(context: Pick<ServerContext, "features" | "deps">, name: string): Promise<Pool> {
	const { features, deps } = context;
	const open = await everyRecord<TicketData>(context, ID, { state: ["waiting", "refused", "granted"] });
	const returned = await features.list<TicketData>(ID, { state: "returned", limit: 200 });
	const mine = open.filter((record) => record.data.ticket.provider === name).sort(byAge);
	/* Policies are read by key, so one set long ago still holds. The prefix of provider `a` also matches `a:b`'s. */
	const policies = (await everyRecord<TicketData>(context, ID, { keyPrefix: policyPrefix(name) })).filter((record) => record.data.ticket.provider === name).sort(byAge).reverse();
	const ceiling = policies.find((record) => record.data.policy?.ceiling !== undefined)?.data.policy?.ceiling ?? DEFAULT_CEILING;
	const weightOf = (project: string): number => policies.find((record) => record.data.ticket.project === project && record.data.policy?.weight !== undefined)?.data.policy?.weight ?? 1;
	const now = deps.now().getTime();
	const live = mine.filter((record) => record.state === "granted" && !expired(record.data, now));
	const queued = mine.filter((record) => record.state !== "granted" && !expired(record.data, now));
	const projects = new Set([...live, ...queued].map((record) => record.data.ticket.project));
	const total = [...projects].reduce((sum, project) => sum + weightOf(project), 0);
	const shares = new Map<string, SwarmShare>();
	for (const project of projects) {
		const weight = weightOf(project);
		shares.set(project, { project, weight, inFlight: live.filter((record) => record.data.ticket.project === project).length, ceiling: Math.max(1, Math.ceil((ceiling * weight) / total)) });
	}
	const lastGrant = new Map<string, string>();
	for (const record of [...mine, ...returned]) {
		const { project, grantedAt, provider: of } = record.data.ticket;
		if (of === name && grantedAt !== undefined && grantedAt > (lastGrant.get(project) ?? "")) lastGrant.set(project, grantedAt);
	}
	return { ceiling, inFlight: live.length, shares, queued, lastGrant };
}

/** The one ticket the next free slot goes to: the least served project by weight, ties to the one served longest ago. */
function next(pool: Pool): FeatureRecord<TicketData> | null {
	if (pool.inFlight >= pool.ceiling) return null;
	const eligible = pool.queued.filter((record) => {
		const share = pool.shares.get(record.data.ticket.project);
		return record.state === "waiting" && share !== undefined && share.inFlight < share.ceiling;
	});
	const ratio = (project: string): number => {
		const share = pool.shares.get(project);
		return share === undefined ? 0 : share.inFlight / share.weight;
	};
	const since = (project: string): string => pool.lastGrant.get(project) ?? "";
	eligible.sort(
		(a, b) => ratio(a.data.ticket.project) - ratio(b.data.ticket.project) || since(a.data.ticket.project).localeCompare(since(b.data.ticket.project)) || byAge(a, b),
	);
	return eligible[0] ?? null;
}

const lockName = (name: string): string => `${ID}:${name}`;

/** Reopens refused requests when there is room, then fills the free slots in fair order. Call under the provider lock. */
async function fill(context: Pick<ServerContext, "features" | "deps">, name: string): Promise<void> {
	const { features } = context;
	const before = await poolOf(context, name);
	if (before.inFlight < before.ceiling) {
		for (const record of before.queued) if (record.state === "refused") await features.act(ID, record.key, "reopen");
	}
	for (;;) {
		const candidate = next(await poolOf(context, name));
		if (candidate === null || !(await features.act(ID, candidate.key, "grant")).ok) return;
	}
}

const rebalance = (context: ServerContext, name: string): Promise<void> => context.lock(lockName(name), () => fill(context, name));

export const fairShare = feature<TicketData>({
	id: ID,
	create: creation<TicketData, z.infer<typeof INPUT>>({
		role: "surface",
		input: INPUT,
		key: (input) => (input.claim !== undefined ? `host:${input.host}` : input.policy !== undefined ? `${policyPrefix(input.provider)}${input.ticketId}` : input.ticketId),
		state: ({ input }) => (input.claim === undefined && input.policy === undefined ? "waiting" : "returned"),
		guard: async ({ input, actor, features }) => {
			if (input.claim !== undefined) return actor.isServer ? null : "a host claim is written by the server";
			if (actor.isOperator || actor.isServer) return null;
			if (input.policy !== undefined) return "weights and ceilings are operator configuration";
			// A host belongs to the first surface that asks for it: its claim is one record, stored if absent.
			const claim = await features.create<TicketData>(ID, { ...input, claim: actor.surface });
			if (!claim.ok) return claim.error;
			return claim.record.data.claim === actor.surface ? null : `host ${input.host} belongs to another principal`;
		},
		data: ({ input, deps }) => ({
			ticket: {
				ticketId: input.ticketId,
				project: input.project,
				host: input.host,
				provider: input.provider,
				expiresAt: new Date(deps.now().getTime() + input.ttlSeconds * 1000).toISOString(),
			},
			ttlSeconds: input.ttlSeconds,
			policy: input.policy ?? null,
			...(input.claim === undefined ? {} : { claim: input.claim }),
		}),
		effect: async (context) => {
			const { features, record } = context;
			if (record.data.claim !== undefined) return;
			const name = record.data.ticket.provider;
			await context.lock(lockName(name), async () => {
				await fill(context, name);
				if (record.data.policy === null) await features.act(ID, record.key, "refuse");
			});
		},
	}),
	actions: {
		grant: action<TicketData, z.infer<typeof NONE>>({
			from: ["waiting"],
			to: "granted",
			role: "server",
			input: NONE,
			guard: async (context) =>
				next(await poolOf(context, context.record.data.ticket.provider))?.key === context.record.key ? null : "the project is not next under its weighted share",
			data: ({ record, deps }) => {
				const now = deps.now();
				return { ...record.data, ticket: { ...record.data.ticket, grantedAt: now.toISOString(), expiresAt: new Date(now.getTime() + record.data.ttlSeconds * 1000).toISOString() } };
			},
			event: "swarm.admission.granted",
		}),
		refuse: action<TicketData, z.infer<typeof NONE>>({
			from: ["waiting"],
			to: "refused",
			role: "server",
			input: NONE,
			guard: async (context) => {
				const pool = await poolOf(context, context.record.data.ticket.provider);
				return pool.inFlight >= pool.ceiling ? null : "the hard ceiling is not reached";
			},
			event: "swarm.admission.refused",
		}),
		reopen: action<TicketData, z.infer<typeof NONE>>({
			from: ["refused"],
			to: "waiting",
			role: "server",
			input: NONE,
			guard: async (context) => {
				const pool = await poolOf(context, context.record.data.ticket.provider);
				return pool.inFlight < pool.ceiling ? null : "no capacity has freed";
			},
		}),
		return: action<TicketData, z.infer<typeof NONE>>({
			from: ["granted"],
			to: "returned",
			role: "owner",
			input: NONE,
			guard: ({ record, actor, deps }) => (actor.isServer && !expired(record.data, deps.now().getTime()) ? "the ticket has not expired" : null),
			effect: (context) => rebalance(context, context.moved.data.ticket.provider),
		}),
		/* An abandoned request leaves the queue; it held no slot, so nothing is rebalanced. */
		expire: action<TicketData, z.infer<typeof NONE>>({
			from: ["waiting", "refused"],
			to: "returned",
			role: "server",
			input: NONE,
			guard: ({ record, deps }) => (expired(record.data, deps.now().getTime()) ? null : "the ticket has not expired"),
		}),
	},
	queries: {
		share: query<{ provider: string }>({
			role: "surface",
			input: z.object({ provider }),
			run: async (context) => {
				const pool = await poolOf(context, context.input.provider);
				/* A host that cannot reach the shared store limits itself to this. */
				return { ceiling: pool.ceiling, inFlight: pool.inFlight, localFallbackCeiling: Math.max(1, Math.floor(pool.ceiling / 2)), shares: [...pool.shares.values()] };
			},
		}),
	},
	sweep: {
		everySeconds: 10,
		run: async (context) => {
			const { features, deps } = context;
			for (const record of await everyRecord<TicketData>(context, ID, { state: "granted" })) {
				if (expired(record.data, deps.now().getTime())) await features.act(ID, record.key, "return");
			}
			const providers = new Set<string>();
			for (const record of await everyRecord<TicketData>(context, ID, { state: ["waiting", "refused"] })) {
				if (expired(record.data, deps.now().getTime())) await features.act(ID, record.key, "expire");
				else providers.add(record.data.ticket.provider);
			}
			for (const name of providers) await rebalance(context, name);
		},
	},
});
