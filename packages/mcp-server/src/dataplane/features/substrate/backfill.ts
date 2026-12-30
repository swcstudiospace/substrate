/**
 * CF-SUBSTRATE-11: backfills with a durable cursor, one runner, a fence and a rate that follows live latency.
 * A job is a chain of records, one per batch: each is keyed by the job and the cursor it starts at, and finishing one
 * schedules the next, so a restarted runner resumes at the last finished batch.
 */
import { z } from "zod";
import type { BackfillLease } from "../../catalogue/substrate.ts";
import { action, creation, feature, walkRecords } from "../../engine/types.ts";
import type { ActionContext, FeatureApi, FeatureDeps, FeatureModule, FeatureRecord } from "../../engine/types.ts";
import { ident, listByPrefix, noInput } from "./shared.ts";

const ID = "CF-SUBSTRATE-11";

export interface SegmentData extends BackfillLease {
	/** Numeric position this batch starts at; `cursor` is its text form. */
	readonly from: number;
	/** Where this batch ends, exclusive. */
	readonly upto: number;
	readonly end: number;
	readonly batch: number;
	readonly latencyLimitMs: number;
	readonly minRate: number;
	readonly maxRate: number;
	readonly holder: string | null;
	readonly leaseExpiresAt: string | null;
	readonly leaseSeconds: number;
}

/** The latency live traffic sees now, or null when it cannot be measured. */
export type LatencyProbe = (deps: FeatureDeps) => Promise<number | null>;

const indexRoundTrip: LatencyProbe = async (deps) => {
	if (deps.sql === null) return null;
	const from = performance.now();
	try {
		await deps.sql`select 1`;
	} catch {
		return null;
	}
	return performance.now() - from;
};

const fenced = z.object({ fence: z.number().int().min(1) }).strict();

const jobInput = z
	.object({
		job: ident(100),
		cursor: z.number().int().min(0),
		end: z.number().int().min(1),
		batch: z.number().int().min(1).max(100_000),
		latencyLimitMs: z.number().min(1).max(60_000).default(250),
		minRate: z.number().min(1).max(100_000).default(1),
		maxRate: z.number().min(1).max(100_000).default(100),
		/** Carried from the previous batch so that fences only grow. */
		fence: z.number().int().min(0).default(0),
	})
	.strict();

function staleFence(data: SegmentData, fence: number): string | null {
	return fence === data.fence ? null : `stale fence ${fence}: the lease is at ${data.fence}`;
}

function liveLease({ record, deps, input }: ActionContext<SegmentData, { fence: number }>): string | null {
	const { leaseExpiresAt } = record.data;
	return staleFence(record.data, input.fence) ?? (leaseExpiresAt !== null && Date.parse(leaseExpiresAt) > deps.now().getTime() ? null : "the lease has expired");
}

const lease = (deps: FeatureDeps, seconds: number): string => new Date(deps.now().getTime() + seconds * 1000).toISOString();

export function backfillModule(options: { readonly latency?: LatencyProbe } = {}): FeatureModule {
	const latency = options.latency ?? indexRoundTrip;
	return feature<SegmentData>({
		id: ID,
		create: creation({
			role: "operator",
			input: jobInput,
			key: (input) => `${input.job}|${input.cursor}`,
			guard: async ({ input, features }) => {
				if (input.cursor >= input.end) return "the cursor is already at the end";
				const open = (await listByPrefix<SegmentData>(features, ID, `${input.job}|`)).some((segment) => segment.state !== "DONE");
				return open ? "this job already has an unfinished batch" : null;
			},
			data: ({ input }) => ({
				job: input.job,
				cursor: String(input.cursor),
				from: input.cursor,
				upto: Math.min(input.cursor + input.batch, input.end),
				end: input.end,
				batch: input.batch,
				latencyLimitMs: input.latencyLimitMs,
				minRate: input.minRate,
				maxRate: input.maxRate,
				ratePerSecond: input.minRate,
				fence: input.fence,
				holder: null,
				leaseExpiresAt: null,
				leaseSeconds: 60,
			}),
		}),
		actions: {
			acquire: action({
				from: ["SCHEDULED"],
				to: "RUNNING",
				role: "operator",
				input: z.object({ runner: ident(64), leaseSeconds: z.number().int().min(1).max(3600).default(60) }).strict(),
				data: async ({ record, input, deps }) => {
					const seen = await latency(deps);
					return {
						...record.data,
						holder: input.runner,
						fence: record.data.fence + 1,
						leaseSeconds: input.leaseSeconds,
						leaseExpiresAt: lease(deps, input.leaseSeconds),
						ratePerSecond: seen === null || seen > record.data.latencyLimitMs ? record.data.minRate : record.data.maxRate,
					};
				},
			}),
			pause: action({
				from: ["RUNNING"],
				to: "PAUSED",
				role: "operator",
				input: fenced,
				guard: async (context) => {
					const stale = staleFence(context.record.data, context.input.fence);
					if (stale !== null) return stale;
					const seen = await latency(context.deps);
					return seen !== null && seen > context.record.data.latencyLimitMs ? null : "live latency is within the limit";
				},
			}),
			resume: action({
				from: ["PAUSED"],
				to: "RUNNING",
				role: "operator",
				input: fenced,
				guard: async (context) => {
					const stale = staleFence(context.record.data, context.input.fence);
					if (stale !== null) return stale;
					const seen = await latency(context.deps);
					return seen === null || seen <= context.record.data.latencyLimitMs ? null : "live latency is still over the limit";
				},
				data: async ({ record, deps }) => ({
					...record.data,
					leaseExpiresAt: lease(deps, record.data.leaseSeconds),
					ratePerSecond: (await latency(deps)) === null ? record.data.minRate : record.data.maxRate,
				}),
			}),
			advance: action({
				from: ["RUNNING"],
				to: "DONE",
				role: "operator",
				input: fenced,
				event: "substrate.backfill.progress",
				guard: (context) => liveLease(context) ?? (context.record.data.upto < context.record.data.end ? null : "this is the last batch"),
				data: ({ record }) => ({ ...record.data, leaseExpiresAt: null }),
				effect: async ({ moved, features }) => {
					const { job, upto, end, batch, latencyLimitMs, minRate, maxRate, fence } = moved.data;
					await features.create(ID, { job, cursor: upto, end, batch, latencyLimitMs, minRate, maxRate, fence });
				},
			}),
			finish: action({
				from: ["RUNNING"],
				to: "DONE",
				role: "operator",
				input: fenced,
				event: "substrate.backfill.done",
				guard: (context) => liveLease(context) ?? (context.record.data.upto === context.record.data.end ? null : "the cursor has not reached the end"),
				data: ({ record }) => ({ ...record.data, leaseExpiresAt: null }),
			}),
			expire: action({
				from: ["RUNNING"],
				to: "SCHEDULED",
				role: "server",
				input: noInput,
				guard: ({ record, deps }) => (record.data.leaseExpiresAt !== null && Date.parse(record.data.leaseExpiresAt) <= deps.now().getTime() ? null : "the lease is live"),
				data: ({ record }) => ({ ...record.data, holder: null, leaseExpiresAt: null }),
			}),
		},
		sweep: {
			everySeconds: 15,
			run: async (context) => {
				const { features } = context;
				for await (const record of walkRecords<SegmentData>(context, ID, { state: "RUNNING" })) await features.act(ID, record.key, "expire");
				// A crash between finishing a batch and scheduling the next one is repaired here; only a recent batch can lack its successor.
				for (const record of await features.list<SegmentData>(ID, { state: "DONE", limit: 200 })) {
					const { job, upto, end, batch, latencyLimitMs, minRate, maxRate, fence } = record.data;
					if (upto < end && (await features.get(ID, `${job}|${upto}`)) === null) {
						await features.create(ID, { job, cursor: upto, end, batch, latencyLimitMs, minRate, maxRate, fence });
					}
				}
			},
		},
	});
}

export type BackfillRun = "done" | "refused" | "paused" | "lost";

/**
 * Runs a job from its durable cursor. `convert` converts `[from, upto)` at the given rate and must write under `fence`.
 * `refused`: another runner holds the job. `lost`: the lease moved on while this runner worked.
 */
export async function runBackfill(
	features: FeatureApi,
	job: string,
	runner: string,
	convert: (batch: { readonly from: number; readonly upto: number; readonly ratePerSecond: number; readonly fence: number }) => Promise<void>,
): Promise<BackfillRun> {
	for (;;) {
		const segments: FeatureRecord<SegmentData>[] = await listByPrefix<SegmentData>(features, ID, `${job}|`);
		const open = segments.find((segment) => segment.state !== "DONE");
		if (open === undefined) return segments.length === 0 ? "refused" : "done";
		if (open.state === "PAUSED") {
			if (open.data.holder !== runner || !(await features.act(ID, open.key, "resume", { fence: open.data.fence })).ok) return "paused";
			continue;
		}
		const acquired = await features.act<SegmentData>(ID, open.key, "acquire", { runner });
		if (!acquired.ok || acquired.replayed) return "refused";
		const { from, upto, end, fence, ratePerSecond } = acquired.record.data;
		if ((await features.act(ID, open.key, "pause", { fence })).ok) return "paused";
		await convert({ from, upto, ratePerSecond, fence });
		if (!(await features.act(ID, open.key, upto < end ? "advance" : "finish", { fence })).ok) return "lost";
	}
}
