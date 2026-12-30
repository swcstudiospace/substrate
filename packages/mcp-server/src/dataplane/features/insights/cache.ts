/** CF-INSIGHTS-14: cache hits and misses per key class and window, judged against an operator's floor. */
import { z } from "zod";
import type { CacheClassEpisode, CacheClassSample } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { InsightsPorts } from "./ports.ts";
import { floorTo, iso, MINUTE, NONE, nowMs } from "./shared.ts";

export const CACHE_CLASS = "CF-INSIGHTS-14";
export const CACHE_WINDOW_MS = 5 * MINUTE;
export const CACHE_MIN_LOOKUPS = 50;
const DEFAULT_FLOOR = 0.5;

/** A window's counts, with the process counters they were taken from. */
export interface Sample extends CacheClassSample {
	readonly startedAt: string;
	readonly totalHits: number;
	readonly totalMisses: number;
	readonly takenAt: string;
}
export interface ClassData {
	readonly keyClass: string;
	readonly episode: CacheClassEpisode | null;
}
interface Floor {
	readonly keyClass: string;
	readonly floor: number;
}
type Data = Sample | ClassData | Floor;

const KeyClass = z.string().regex(/^[a-z0-9-]{1,40}$/);
const Count = z.number().int().min(0);
const create = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("floor"), keyClass: KeyClass, floor: z.number().min(0).max(1), since: z.iso.datetime() }),
	z.strictObject({ kind: z.literal("class"), keyClass: KeyClass }),
	z.strictObject({ kind: z.literal("sample"), keyClass: KeyClass, windowStart: z.iso.datetime(), hits: Count, misses: Count, startedAt: z.iso.datetime(), totalHits: Count, totalMisses: Count }),
]);

async function samplesOf(context: ServerContext, keyClass: string, limit: number): Promise<Sample[]> {
	return (await context.features.list<Sample>(CACHE_CLASS, { keyPrefix: `sample|${keyClass}|`, order: "newest", limit })).map((record) => record.data);
}

async function floorOf(context: ServerContext, keyClass: string): Promise<number> {
	const [set] = await context.features.list<Floor>(CACHE_CLASS, { keyPrefix: `floor|${keyClass}|`, order: "newest", limit: 1 });
	return set?.data.floor ?? DEFAULT_FLOOR;
}

interface Window {
	readonly lookups: number;
	readonly above: boolean;
}

/** The last two closed windows, newest first; a window without a sample held no lookups. */
async function windows(context: ServerContext, keyClass: string): Promise<Window[]> {
	const current = floorTo(nowMs(context), CACHE_WINDOW_MS);
	const samples = await samplesOf(context, keyClass, 3);
	const floor = await floorOf(context, keyClass);
	return [1, 2].map((back) => {
		const start = iso(current - back * CACHE_WINDOW_MS);
		const sample = samples.find((entry) => entry.windowStart === start);
		const lookups = sample === undefined ? 0 : sample.hits + sample.misses;
		return { lookups, above: sample !== undefined && lookups > 0 && sample.hits / lookups >= floor };
	});
}

const enough = (window: Window): boolean => window.lookups >= CACHE_MIN_LOOKUPS;

export function cacheClassModule(ports: InsightsPorts): FeatureModule {
	const move = (from: string, to: string, wanted: (seen: Window[]) => boolean, event?: string) =>
		action<Data, unknown>({
			from: [from],
			to,
			role: "server",
			input: NONE,
			guard: async (context) => {
				if (!context.record.key.startsWith("class|")) return "only a class has a standing";
				return wanted(await windows(context, context.record.data.keyClass)) ? null : "the closed windows do not support this move";
			},
			data: async (context) => {
				const { keyClass } = context.record.data;
				const episode = to === "ineffective" ? { keyClass, floor: await floorOf(context, keyClass), since: iso(nowMs(context)) } : null;
				return { keyClass, episode };
			},
			...(event === undefined ? {} : { event }),
		});
	const latest = (test: (window: Window) => boolean) => (seen: Window[]) => seen[0] !== undefined && test(seen[0]);
	const both = (test: (window: Window) => boolean) => (seen: Window[]) => seen.every(test);
	return feature<Data>({
		id: CACHE_CLASS,
		read: "surface",
		create: creation<Data, z.infer<typeof create>>({
			// Floors are the operator's; classes and samples are only ever made by the server, which passes every role.
			role: "operator",
			input: create,
			key: (input) => (input.kind === "class" ? `class|${input.keyClass}` : input.kind === "floor" ? `floor|${input.keyClass}|${input.since}` : `sample|${input.keyClass}|${input.windowStart}`),
			guard: ({ input, actor }) => (input.kind === "floor" || actor.isServer ? null : "the server samples its own counters"),
			data: ({ input, deps }) => {
				if (input.kind === "class") return { keyClass: input.keyClass, episode: null };
				if (input.kind === "floor") return { keyClass: input.keyClass, floor: input.floor };
				const { kind: _kind, ...sample } = input;
				return { ...sample, takenAt: deps.now().toISOString() };
			},
		}),
		actions: {
			found_effective: move("observing", "effective", latest((window) => enough(window) && window.above)),
			found_ineffective: move("observing", "ineffective", latest((window) => enough(window) && !window.above), "insights.cache.ineffective"),
			drop: move("effective", "ineffective", both((window) => enough(window) && !window.above), "insights.cache.ineffective"),
			recover: move("ineffective", "effective", both((window) => enough(window) && window.above), "insights.cache.recovered"),
			idle_effective: move("effective", "idle", latest((window) => !enough(window))),
			idle_ineffective: move("ineffective", "idle", latest((window) => !enough(window))),
			resume: move("idle", "observing", latest((window) => window.lookups > 0)),
		},
		queries: {
			classes: query({
				role: "surface",
				input: NONE,
				run: async (context) => {
					const records = await context.features.list<ClassData>(CACHE_CLASS, { keyPrefix: "class|", limit: 100 });
					return {
						classes: await Promise.all(
							records.map(async (record) => {
								const [sample] = await samplesOf(context, record.data.keyClass, 1);
								return { keyClass: record.data.keyClass, state: record.state, windowStart: sample?.windowStart ?? null, hits: sample?.hits ?? 0, misses: sample?.misses ?? 0 };
							}),
						),
					};
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				const counters = await ports.cacheCounters(context.deps);
				const windowStart = iso(floorTo(nowMs(context), CACHE_WINDOW_MS) - CACHE_WINDOW_MS);
				for (const count of counters?.classes ?? []) {
					if (counters === null) break;
					const [previous] = await samplesOf(context, count.keyClass, 1);
					if (previous?.windowStart === windowStart) continue;
					// Counters restart with their process: after a restart they count only since then, and against another
					// process's older total there is no difference to take, so that window is a baseline of nothing.
					const same = previous !== undefined && previous.startedAt === counters.startedAt;
					const fresh = previous === undefined || counters.startedAt >= previous.takenAt;
					const delta = (total: number, before: number): number => (same ? Math.max(0, total - before) : fresh ? total : 0);
					await context.features.create(CACHE_CLASS, {
						kind: "sample",
						keyClass: count.keyClass,
						windowStart,
						hits: delta(count.hits, previous?.totalHits ?? 0),
						misses: delta(count.misses, previous?.totalMisses ?? 0),
						startedAt: counters.startedAt,
						totalHits: count.hits,
						totalMisses: count.misses,
					});
					await context.features.create(CACHE_CLASS, { kind: "class", keyClass: count.keyClass });
				}
				for await (const record of walkRecords<ClassData>(context, CACHE_CLASS, { keyPrefix: "class|" })) {
					const moves: Record<string, readonly string[]> = { observing: ["found_effective", "found_ineffective"], effective: ["idle_effective", "drop"], ineffective: ["idle_ineffective", "recover"], idle: ["resume"] };
					for (const name of moves[record.state] ?? []) if ((await context.features.act(CACHE_CLASS, record.key, name)).ok) break;
				}
			},
		},
	});
}
