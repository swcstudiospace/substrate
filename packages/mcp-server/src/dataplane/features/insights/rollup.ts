/** CF-INSIGHTS-12: the hourly rollup freshness rows, one bucket per layer at a time. */
import { z } from "zod";
import type { RollupLayerCursor, RollupRefreshRun } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, type ServerContext, WALK_MAX, walkLedger } from "../../engine/types.ts";
import type { InsightsPorts, RollupLayer } from "./ports.ts";
import { floorTo, HOUR, iso, MINUTE, NONE, nowMs } from "./shared.ts";

export const ROLLUP = "CF-INSIGHTS-12";
const RETRY_MS = 5 * MINUTE;
const STALL_MS = 10 * MINUTE;
const REBUILD_LIMIT_MS = 7 * 24 * HOUR;
/** The cache layer keeps no change times, so it has nothing to count. */
const LAYERS: readonly RollupLayer[] = ["ledger", "index"];

export interface RollupData extends RollupLayerCursor {
	readonly bucketStart: string;
	readonly heartbeatAt: string | null;
	readonly failedAt: string | null;
	readonly runs: readonly RollupRefreshRun[];
}

const closed = (context: ServerContext, data: RollupData): boolean => nowMs(context) >= Date.parse(data.bucketStart) + HOUR;

/** The bucket's count, or why the layer cannot be read in full. */
async function count(context: ServerContext, ports: InsightsPorts, data: RollupData): Promise<{ rowCount: number } | { failure: string }> {
	const from = data.bucketStart;
	const to = iso(Date.parse(from) + HOUR - 1);
	try {
		if (data.layer === "ledger") {
			let rows = 0;
			for await (const _event of walkLedger(context.deps, { since: from, until: to })) rows += 1;
			return rows >= WALK_MAX ? { failure: `the bucket holds ${WALK_MAX} or more events` } : { rowCount: rows };
		}
		const rows = await ports.rollupCount(context.deps, data.layer, from, to);
		return rows === null ? { failure: `the ${data.layer} layer cannot be read` } : { rowCount: rows };
	} catch (cause) {
		return { failure: (cause instanceof Error ? cause.message : String(cause)).slice(0, 300) };
	}
}

const committed = z.strictObject({ rowCount: z.number().int().min(0) });
const failure = z.strictObject({ failure: z.string().max(400) });

export function rollupModule(ports: InsightsPorts): FeatureModule {
	const refresh = async (context: ServerContext, key: string, data: RollupData): Promise<void> => {
		const counted = await count(context, ports, data);
		if ("rowCount" in counted) {
			let written = false;
			try {
				written = await ports.writeRollup(context.deps, data.layer, data.bucketStart, counted.rowCount, iso(nowMs(context)));
			} catch {
				written = false;
			}
			await context.features.act(ROLLUP, key, written ? "commit" : "fail", written ? counted : { failure: "the freshness row could not be written" });
		} else await context.features.act(ROLLUP, key, "fail", counted);
	};
	const run = (from: "due" | "failed", wanted: (context: ServerContext, data: RollupData) => string | null) =>
		action<RollupData, unknown>({
			from: [from],
			to: "refreshing",
			role: "server",
			input: NONE,
			// A second process starting the same bucket is refused, not answered as a replay.
			repeat: "move",
			guard: (context) => wanted(context, context.record.data),
			data: (context) => ({ ...context.record.data, heartbeatAt: iso(nowMs(context)) }),
			effect: (context) => refresh(context, context.record.key, context.moved.data),
		});
	const logged = (data: RollupData, rowCount: number | null, why: string | null): readonly RollupRefreshRun[] =>
		[...data.runs, { layer: data.layer, bucketStart: data.bucketStart, rowCount, failure: why }].slice(-48);
	return feature<RollupData>({
		id: ROLLUP,
		read: "surface",
		create: creation<RollupData, { layer: RollupLayer }>({
			role: "server",
			input: z.strictObject({ layer: z.enum(["ledger", "index", "cache"]) }),
			key: (input) => input.layer,
			data: ({ input, deps }) => ({ layer: input.layer, bucketStart: iso(floorTo(deps.now().getTime(), HOUR) - HOUR), newestBucket: null, refreshedAt: null, heartbeatAt: null, failedAt: null, runs: [] }),
		}),
		actions: {
			start: run("due", (context, data) => (closed(context, data) ? null : "the hourly bucket has not closed")),
			retry: run("failed", (context, data) => (data.failedAt !== null && nowMs(context) - Date.parse(data.failedAt) >= RETRY_MS ? null : "the retry delay has not passed")),
			commit: action<RollupData, z.infer<typeof committed>>({
				from: ["refreshing"],
				to: "fresh",
				role: "server",
				input: committed,
				data: (context) => {
					const data = context.record.data;
					const newestBucket = data.newestBucket === null || data.bucketStart > data.newestBucket ? data.bucketStart : data.newestBucket;
					return { ...data, newestBucket, refreshedAt: iso(nowMs(context)), heartbeatAt: null, failedAt: null, runs: logged(data, context.input.rowCount, null) };
				},
				event: "insights.rollup.refreshed",
			}),
			fail: action<RollupData, z.infer<typeof failure>>({
				from: ["refreshing"],
				to: "failed",
				role: "server",
				input: failure,
				data: (context) => ({ ...context.record.data, heartbeatAt: null, failedAt: iso(nowMs(context)), runs: logged(context.record.data, null, context.input.failure) }),
				event: "insights.rollup.failed",
			}),
			stall: action<RollupData, unknown>({
				from: ["refreshing"],
				to: "due",
				role: "server",
				input: NONE,
				guard: (context) => {
					const { heartbeatAt } = context.record.data;
					return heartbeatAt !== null && nowMs(context) - Date.parse(heartbeatAt) >= STALL_MS ? null : "the run is still beating";
				},
				data: ({ record }) => ({ ...record.data, heartbeatAt: null }),
			}),
			next: action<RollupData, unknown>({
				from: ["fresh"],
				to: "due",
				role: "server",
				input: NONE,
				guard: (context) => (nowMs(context) >= Date.parse(context.record.data.bucketStart) + 2 * HOUR ? null : "the next bucket has not closed"),
				data: ({ record }) => ({ ...record.data, bucketStart: iso(Date.parse(record.data.bucketStart) + HOUR) }),
			}),
			/** An operator's rebuild: the cursor goes back and every bucket from there is refreshed again. */
			rebuild: action<RollupData, { bucketStart: string }>({
				from: ["fresh"],
				to: "due",
				role: "operator",
				input: z.strictObject({ bucketStart: z.iso.datetime() }),
				guard: (context) => {
					const from = Date.parse(context.input.bucketStart);
					if (from % HOUR !== 0) return "a bucket starts on the hour";
					return from + HOUR <= nowMs(context) && nowMs(context) - from <= REBUILD_LIMIT_MS ? null : "only closed buckets of the last seven days are rebuilt";
				},
				data: ({ record, input }) => ({ ...record.data, bucketStart: iso(Date.parse(input.bucketStart)) }),
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for (const layer of LAYERS) {
					const made = await context.features.create<RollupData>(ROLLUP, { layer });
					if (!made.ok) continue;
					const moves = { due: ["start"], refreshing: ["stall"], failed: ["retry"], fresh: ["next"] }[made.record.state as "due" | "refreshing" | "failed" | "fresh"];
					for (const name of moves) await context.features.act(ROLLUP, layer, name);
				}
			},
		},
	});
}
