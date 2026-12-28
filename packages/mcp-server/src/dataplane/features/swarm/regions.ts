/** CF-SWARM-20: fleet-wide leases over path prefixes, so two hosts never hold overlapping write regions. */
import { z } from "zod";
import type { SwarmRegion, SwarmRegionLease } from "../../catalogue/swarm.ts";
import { action, creation, feature } from "../../engine/types.ts";
import type { FeatureRecord, ServerContext } from "../../engine/types.ts";
import { byAge, everyRecord, sha256Hex } from "./shared.ts";

const ID = "CF-SWARM-20";

export interface RegionData {
	readonly lease: SwarmRegionLease;
	readonly sessionId: string;
	readonly host: string;
	readonly ttlSeconds: number;
	readonly grantedAt: string | null;
	readonly blockedBy: readonly string[];
}

const INPUT = z.object({
	taskId: z.string().min(1).max(128),
	sessionId: z.string().min(1).max(200),
	host: z.string().min(1).max(64),
	repo: z.string().max(200).regex(/^[^/\s]+\/[^/\s]+$/),
	regions: z.array(z.object({ pathPrefix: z.string().max(300), mode: z.enum(["read", "write"]) })).min(1).max(50),
	ttlSeconds: z.number().int().min(30).max(86_400),
});
const NONE = z.object({}).strict();

/** "" is the whole repository. */
const clean = (prefix: string): string => prefix.replace(/^(\.?\/)+/, "").replace(/\/+$/, "").replace(/^\.$/, "");

const within = (a: string, b: string): boolean => b === "" || a === b || a.startsWith(`${b}/`);

function overlap(a: readonly SwarmRegion[], b: readonly SwarmRegion[]): boolean {
	return a.some((left) => b.some((right) => (left.mode === "write" || right.mode === "write") && (within(left.pathPrefix, right.pathPrefix) || within(right.pathPrefix, left.pathPrefix))));
}

/** The leases and earlier waiters standing between this request and its regions. */
async function blockers(context: Pick<ServerContext, "features" | "deps">, record: FeatureRecord<RegionData>): Promise<FeatureRecord<RegionData>[]> {
	const others = await everyRecord<RegionData>(context, ID, { state: ["held", "contended"], ...(record.repo === null ? {} : { repo: record.repo }) });
	return others.filter(
		(other) =>
			other.key !== record.key &&
			overlap(other.data.lease.regions, record.data.lease.regions) &&
			(other.state === "held" || record.state === "requested" || byAge(other, record) < 0),
	);
}

/**
 * The fencing epoch is the grant time, and above every overlapping lease still on the newest page: it keeps rising after
 * old leases are too many to read, without a counter of its own.
 */
async function granted(context: Pick<ServerContext, "features" | "deps">, record: FeatureRecord<RegionData>): Promise<RegionData> {
	const recent = await context.features.list<RegionData>(ID, { ...(record.repo === null ? {} : { repo: record.repo }), limit: 500 });
	const top = recent.reduce((top, other) => (overlap(other.data.lease.regions, record.data.lease.regions) ? Math.max(top, other.data.lease.epoch) : top), 0);
	const now = context.deps.now();
	const epoch = Math.max(now.getTime(), top + 1);
	return {
		...record.data,
		grantedAt: now.toISOString(),
		blockedBy: [],
		lease: { ...record.data.lease, epoch, expiresAt: new Date(now.getTime() + record.data.ttlSeconds * 1000).toISOString() },
	};
}

const lockName = (repo: string | null): string => `${ID}:${repo ?? ""}`;

async function arbitrate({ features, lock }: ServerContext, record: FeatureRecord<RegionData>): Promise<void> {
	await lock(lockName(record.repo), async () => {
		if (!(await features.act(ID, record.key, "grant")).ok) await features.act(ID, record.key, "contend");
	});
}

async function promoteWaiters(context: ServerContext, repo: string | null): Promise<void> {
	const { features, lock } = context;
	await lock(lockName(repo), async () => {
		const waiting = await everyRecord<RegionData>(context, ID, { state: "contended", ...(repo === null ? {} : { repo }) });
		for (const record of waiting.sort(byAge)) await features.act(ID, record.key, "promote");
	});
}

export const regionLease = feature<RegionData>({
	id: ID,
	create: creation<RegionData, z.infer<typeof INPUT>>({
		role: "surface",
		input: INPUT,
		key: (input) => {
			const set = input.regions.map((region) => `${region.mode}:${clean(region.pathPrefix)}`).sort();
			return `${input.taskId}:${sha256Hex(JSON.stringify([input.repo, set])).slice(0, 24)}`;
		},
		repo: (input) => input.repo,
		data: ({ input }) => ({
			lease: {
				leaseId: `${input.taskId}@${input.host}`,
				holder: input.taskId,
				epoch: 0,
				expiresAt: "",
				regions: input.regions.map((region) => ({ repo: input.repo, pathPrefix: clean(region.pathPrefix), mode: region.mode })),
			},
			sessionId: input.sessionId,
			host: input.host,
			ttlSeconds: input.ttlSeconds,
			grantedAt: null,
			blockedBy: [],
		}),
		effect: (context) => arbitrate(context, context.record),
	}),
	actions: {
		grant: action<RegionData, z.infer<typeof NONE>>({
			from: ["requested"],
			to: "held",
			role: "server",
			input: NONE,
			guard: async (context) => ((await blockers(context, context.record)).length === 0 ? null : "an overlapping write lease exists"),
			data: (context) => granted(context, context.record),
			event: "swarm.region.granted",
		}),
		contend: action<RegionData, z.infer<typeof NONE>>({
			from: ["requested"],
			to: "contended",
			role: "server",
			input: NONE,
			guard: async (context) => ((await blockers(context, context.record)).length === 0 ? "nothing overlaps" : null),
			data: async (context) => ({ ...context.record.data, blockedBy: (await blockers(context, context.record)).slice(0, 20).map((other) => other.key) }),
			event: "swarm.region.contended",
		}),
		promote: action<RegionData, z.infer<typeof NONE>>({
			from: ["contended"],
			to: "held",
			role: "server",
			input: NONE,
			guard: async (context) => ((await blockers(context, context.record)).length === 0 ? null : "the blocker still holds its regions"),
			data: (context) => granted(context, context.record),
			event: "swarm.region.granted",
		}),
		release: action<RegionData, z.infer<typeof NONE>>({
			from: ["held"],
			to: "released",
			role: "owner",
			input: NONE,
			effect: (context) => promoteWaiters(context, context.moved.repo),
		}),
		expire: action<RegionData, z.infer<typeof NONE>>({
			from: ["held"],
			to: "expired",
			role: "server",
			input: NONE,
			/* Any ledger event of the holder's session is a heartbeat. An unreadable ledger expires nothing. */
			guard: async ({ record, deps }) => {
				try {
					const [latest] = await deps.ledger({ session_id: record.data.sessionId, limit: 1 });
					const last = Math.max(Date.parse(record.data.grantedAt ?? record.updatedAt), latest === undefined ? 0 : Date.parse(latest.ts));
					return deps.now().getTime() - last > record.data.ttlSeconds * 1000 ? null : "the holder is still heartbeating";
				} catch {
					return "heartbeats cannot be read";
				}
			},
			effect: (context) => promoteWaiters(context, context.moved.repo),
		}),
	},
	sweep: {
		everySeconds: 15,
		run: async (context) => {
			for (const record of await everyRecord<RegionData>(context, ID, { state: "held" })) await context.features.act(ID, record.key, "expire");
			for (const record of (await everyRecord<RegionData>(context, ID, { state: "requested" })).sort(byAge)) await arbitrate(context, record);
			const waiting = await everyRecord<RegionData>(context, ID, { state: "contended" });
			for (const repo of new Set(waiting.map((record) => record.repo))) await promoteWaiters(context, repo);
		},
	},
});
