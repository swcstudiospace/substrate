/** CF-PLANES-13 embedding usage windows, CF-PLANES-15 cache eviction, CF-PLANES-16 signer runway, CF-PLANES-17 read copies. */
import { z } from "zod";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { CacheEvictionEpisode, CacheEvictionSample, EmbedPlaneEpisode, EmbedPlaneWindow, ReadCopyFreshness, SignerBalanceSample, SignerFundingRunway } from "../../catalogue/planes.ts";
import { planesPort, type ReadCopyStore } from "./port.ts";
import { eachIsolated, newest, newestFirst, stored } from "./shared.ts";

export const EMBED = "CF-PLANES-13";
export const EVICTION = "CF-PLANES-15";
export const FUNDING = "CF-PLANES-16";
export const FRESHNESS = "CF-PLANES-17";
const none = z.object({});
const count = z.number().int().min(0);
const HOUR_MS = 3_600_000;

// ---------------------------------------------------------------------------
// CF-PLANES-13
// ---------------------------------------------------------------------------

export const EMBED_WINDOW_MS = 5 * 60_000;

interface Counters {
	readonly attempts: number;
	readonly served: number;
	readonly failures: number;
	readonly falloversServed: number;
}

export interface WindowData extends EmbedPlaneWindow {
	/** The router's counters since boot when the window closed. */
	readonly total: Counters;
}

type EmbedData = EmbedPlaneEpisode | WindowData;

/** A counter lower than the last total means the router restarted: what it counts now is all this window can know. */
const delta = (now: number, before: number | undefined): number => (before === undefined || now < before ? now : now - before);

type Shape = "quiet" | "failing" | "failing_over" | "clean" | "mixed";

const shapeOf = (window: EmbedPlaneWindow): Shape => {
	if (window.attempts === 0) return "quiet";
	if (window.fallovers > 0) return "failing_over";
	if (window.served === 0) return "failing";
	return window.failures === 0 ? "clean" : "mixed";
};

async function windows(context: Pick<ServerContext, "features">, plane: string, limit: number): Promise<WindowData[]> {
	return (await newest<WindowData>(context, EMBED, `~window/${plane}/`, limit)).map((record) => record.data);
}

let dropped = 0;

/** Stores the window that just closed for each configured plane, then moves each plane's episode by it. */
async function closeWindows(context: ServerContext): Promise<void> {
	const planes = context.deps.substrate.insightEmbeddingPlanes().filter((snapshot) => snapshot.configured);
	const start = new Date(Math.floor(context.deps.now().getTime() / EMBED_WINDOW_MS) * EMBED_WINDOW_MS - EMBED_WINDOW_MS).toISOString();
	const measured: { plane: string; total: Counters; diff: Counters; p95Ms: number | null }[] = [];
	for (const { plane, stats } of planes) {
		const [previous] = await windows(context, plane, 1);
		if (previous?.windowStart === start) continue;
		const total = { attempts: stats.attempts, served: stats.served, failures: stats.failures, falloversServed: stats.falloversServed };
		const before = previous?.total;
		measured.push({
			plane,
			total,
			diff: {
				attempts: delta(total.attempts, before?.attempts),
				served: delta(total.served, before?.served),
				failures: delta(total.failures, before?.failures),
				falloversServed: delta(total.falloversServed, before?.falloversServed),
			},
			p95Ms: stats.latencyP95Ms,
		});
	}
	await eachIsolated(measured, async ({ plane, total, diff, p95Ms }) => {
		// The plane's own failures that another plane served.
		const elsewhere = measured.reduce((sum, other) => (other.plane === plane ? sum : sum + other.diff.falloversServed), 0);
		const window: WindowData = { plane, windowStart: start, attempts: diff.attempts, served: diff.served, failures: diff.failures, fallovers: Math.min(diff.failures, elsewhere), p95Ms, total };
		const outcome = await context.features.create(EMBED, { kind: "window", window });
		if (!outcome.ok) {
			dropped += 1;
			return;
		}
		const episode = stored(await context.features.create(EMBED, { kind: "plane", plane }));
		const act = async (name: string) => stored(await context.features.act(EMBED, plane, name)).state;
		const shape = shapeOf(window);
		let state = episode.state;
		if (state === "unobserved" && window.served > 0) state = await act("observe");
		if (state === "normal") {
			if (shape === "quiet") await act("quiet");
			else if (shape === "failing_over") await act("fallOver");
			else if (shape === "failing") await act("fail");
		} else if (state === "failing_over") {
			if (shape === "failing") await act("fail");
			else if (shape === "clean" && (await windows(context, plane, 2)).every((each) => each.fallovers === 0 && each.attempts > 0)) await act("endFallover");
		} else if (state === "failing" && shape === "clean" && (await windows(context, plane, 2)).every((each) => shapeOf(each) === "clean")) await act("endFailure");
	});
}

const since = ({ record, deps }: { record: FeatureRecord<EmbedData>; deps: FeatureDeps }): EmbedData => ({ plane: record.data.plane, since: deps.now().toISOString() });

const lastWindows = (context: Pick<ServerContext, "features"> & { record: FeatureRecord<EmbedData> }, limit: number) => windows(context, context.record.data.plane, limit);

const windowInput = z.object({
	plane: z.string().min(1).max(40),
	windowStart: z.iso.datetime(),
	attempts: count,
	served: count,
	failures: count,
	fallovers: count,
	p95Ms: z.number().nullable(),
	total: z.object({ attempts: count, served: count, failures: count, falloversServed: count }),
});

export const embedModule: FeatureModule = feature<EmbedData>({
	id: EMBED,
	read: "surface",
	create: creation({
		role: "server",
		input: z.discriminatedUnion("kind", [z.object({ kind: z.literal("window"), window: windowInput }), z.object({ kind: z.literal("plane"), plane: z.string().min(1).max(40) })]),
		key: (input) => (input.kind === "plane" ? input.plane : `~window/${input.window.plane}/${input.window.windowStart}`),
		state: "unobserved",
		data: ({ input, deps }): EmbedData => (input.kind === "window" ? input.window : { plane: input.plane, since: deps.now().toISOString() }),
	}),
	actions: {
		observe: action({
			from: ["unobserved"],
			to: "normal",
			role: "server",
			input: none,
			guard: async (context) => (((await lastWindows(context, 1))[0]?.served ?? 0) > 0 ? null : "no window records served calls"),
			data: since,
		}),
		fallOver: action({
			from: ["normal"],
			to: "failing_over",
			role: "server",
			input: none,
			guard: async (context) => (((await lastWindows(context, 1))[0]?.fallovers ?? 0) > 0 ? null : "the window records no fallover"),
			data: since,
			event: "planes.embed.failing_over",
		}),
		fail: action({
			from: ["normal", "failing_over"],
			to: "failing",
			role: "server",
			input: none,
			guard: async (context) => {
				const [last] = await lastWindows(context, 1);
				return last !== undefined && shapeOf(last) === "failing" ? null : "the window does not record attempts that nothing served";
			},
			data: since,
			event: "planes.embed.failing",
		}),
		endFallover: action({
			from: ["failing_over"],
			to: "normal",
			role: "server",
			input: none,
			guard: async (context) => {
				const two = await lastWindows(context, 2);
				return two.length === 2 && two.every((window) => window.fallovers === 0 && window.attempts > 0) ? null : "two windows without a fallover are needed";
			},
			data: since,
			event: "planes.embed.recovered",
		}),
		endFailure: action({
			from: ["failing"],
			to: "normal",
			role: "server",
			input: none,
			guard: async (context) => {
				const two = await lastWindows(context, 2);
				return two.length === 2 && two.every((window) => shapeOf(window) === "clean") ? null : "two windows served without failure are needed";
			},
			data: since,
			event: "planes.embed.recovered",
		}),
		quiet: action({
			from: ["normal"],
			to: "unobserved",
			role: "server",
			input: none,
			guard: async (context) => ((await lastWindows(context, 1))[0]?.attempts === 0 ? null : "the window has calls"),
			data: since,
		}),
	},
	queries: {
		history: {
			role: "surface",
			input: z.object({ plane: z.string().min(1).max(40), limit: z.number().int().min(1).max(500).default(100) }),
			run: async (context) => {
				const input = context.input as { plane: string; limit: number };
				return { windows: (await windows(context, input.plane, input.limit)).map(({ total: _total, ...window }) => window), dropped };
			},
		},
	},
	sweep: { everySeconds: EMBED_WINDOW_MS / 1000, run: closeWindows },
});

// ---------------------------------------------------------------------------
// CF-PLANES-15
// ---------------------------------------------------------------------------

const CACHE_KEY = "dragonfly";
/** Samples in a row without growth that end an episode. */
const CALM_SAMPLES = 2;

export interface EvictionData {
	readonly episode: CacheEvictionEpisode | null;
	/** The counter as the episode opened from, and the growth once it ended. */
	readonly baseline: number;
}

export interface SampleData extends CacheEvictionSample {
	/** Growth since the sample before; a counter that went down (a cache restart) grew nothing. */
	readonly grew: number;
}

type CacheData = EvictionData | SampleData;

const samples = async (context: Pick<ServerContext, "features">, limit: number): Promise<SampleData[]> => (await newest<SampleData>(context, EVICTION, "~sample/", limit)).map((record) => record.data);

async function episodeTotal(context: Pick<ServerContext, "features" | "deps">, startedAt: string): Promise<number> {
	let total = 0;
	for await (const record of newestFirst<SampleData>(context, EVICTION, "~sample/")) {
		if (record.data.at < startedAt) break;
		total += record.data.grew;
	}
	return total;
}

async function probeEvictions(context: ServerContext): Promise<void> {
	const read = planesPort(context.deps).cacheEvictions;
	if (read === undefined) return;
	const record = stored(await context.features.create<EvictionData>(EVICTION, { kind: "cache" }));
	let reading: Awaited<ReturnType<typeof read>>;
	try {
		reading = await read();
	} catch {
		if (record.state !== "unmeasured") stored(await context.features.act(EVICTION, CACHE_KEY, "lose"));
		return;
	}
	const [previous] = await samples(context, 1);
	const at = context.deps.now().toISOString();
	const grew = previous === undefined ? 0 : Math.max(0, reading.evictedKeys - previous.evictedKeys);
	stored(await context.features.create(EVICTION, { kind: "sample", sample: { at, evictedKeys: reading.evictedKeys, usedRatio: reading.usedRatio, grew } }));
	let state = record.state;
	const act = async (name: string) => stored(await context.features.act(EVICTION, CACHE_KEY, name)).state;
	if (state === "unmeasured") state = await act("baseline");
	if (state === "calm" && grew > 0) await act("grow");
	else if (state === "evicting" && (await samples(context, CALM_SAMPLES)).every((sample) => sample.grew === 0)) await act("settle");
}

export const evictionModule: FeatureModule = feature<CacheData>({
	id: EVICTION,
	read: "surface",
	create: creation({
		role: "server",
		input: z.discriminatedUnion("kind", [
			z.object({ kind: z.literal("cache") }),
			z.object({ kind: z.literal("sample"), sample: z.object({ at: z.iso.datetime(), evictedKeys: count, usedRatio: z.number().nullable(), grew: count }) }),
		]),
		key: (input) => (input.kind === "cache" ? CACHE_KEY : `~sample/${input.sample.at}`),
		state: "unmeasured",
		data: ({ input }): CacheData => (input.kind === "sample" ? input.sample : { episode: null, baseline: 0 }),
	}),
	actions: {
		baseline: action<CacheData, unknown>({
			from: ["unmeasured"],
			to: "calm",
			role: "server",
			input: none,
			guard: async (context) => ((await samples(context, 1)).length > 0 ? null : "no sample is stored"),
			data: () => ({ episode: null, baseline: 0 }),
		}),
		grow: action<CacheData, unknown>({
			from: ["calm"],
			to: "evicting",
			role: "server",
			input: none,
			guard: async (context) => (((await samples(context, 1))[0]?.grew ?? 0) > 0 ? null : "the counter has not grown"),
			data: async (context) => {
				const [last] = await samples(context, 1);
				return { episode: { startedAt: last?.at ?? context.deps.now().toISOString(), evicted: last?.grew ?? 0 }, baseline: (last?.evictedKeys ?? 0) - (last?.grew ?? 0) };
			},
			event: "planes.eviction.started",
		}),
		settle: action<CacheData, unknown>({
			from: ["evicting"],
			to: "calm",
			role: "server",
			input: none,
			guard: async (context) => {
				const two = await samples(context, CALM_SAMPLES);
				return two.length === CALM_SAMPLES && two.every((sample) => sample.grew === 0) ? null : "the counter has grown too recently";
			},
			data: async (context) => {
				const data = context.record.data as EvictionData;
				return { ...data, episode: data.episode === null ? null : { ...data.episode, evicted: await episodeTotal(context, data.episode.startedAt) } };
			},
			event: "planes.eviction.ended",
		}),
		lose: action({ from: ["calm", "evicting"], to: "unmeasured", role: "server", input: none }),
	},
	sweep: { everySeconds: 300, run: probeEvictions },
});

// ---------------------------------------------------------------------------
// CF-PLANES-16
// ---------------------------------------------------------------------------

export const DEFAULT_HORIZON_SENDS = 72;

export interface FundingData {
	readonly chain: "solana" | "evm";
	readonly publicKey: string;
	readonly runway: SignerFundingRunway | null;
}

type SignerData = FundingData | SignerBalanceSample & { readonly sendCost: string } | { readonly horizonSends: number };

type Level = "funded" | "low" | "exhausted";

const signerKey = (signer: { chain: string; publicKey: string }): string => `${signer.chain}/${signer.publicKey}`;

async function horizonOf(context: Pick<ServerContext, "features">): Promise<number> {
	const [record] = await newest<{ horizonSends: number }>(context, FUNDING, "~horizon/");
	return record?.data.horizonSends ?? DEFAULT_HORIZON_SENDS;
}

/** What the newest sample says: the sends it covers, at one anchor send an hour, against the horizon. */
async function runwayOf(context: Pick<ServerContext, "features">, chain: "solana" | "evm", publicKey: string): Promise<(SignerFundingRunway & { level: Level; at: string }) | null> {
	const [record] = await newest<SignerBalanceSample & { sendCost: string }>(context, FUNDING, `~sample/${chain}/${publicKey}/`);
	if (record === undefined) return null;
	const sample = record.data;
	const cost = BigInt(sample.sendCost);
	const sends = cost > 0n ? Number(BigInt(sample.balance) / cost) : null;
	if (sends === null) return null;
	const horizonSends = await horizonOf(context);
	const level: Level = sends < 1 ? "exhausted" : sends > horizonSends ? "funded" : "low";
	return { chain, sendsLeft: sends, horizonSends, exhaustsAt: new Date(Date.parse(sample.at) + sends * HOUR_MS).toISOString(), level, at: sample.at };
}

const moveTo = (from: string[], to: Level, event: string | null) =>
	action<SignerData, Record<string, never>>({
		from,
		to,
		role: "server",
		input: z.strictObject({}),
		guard: async (context) => {
			const signer = context.record.data as FundingData;
			return (await runwayOf(context, signer.chain, signer.publicKey))?.level === to ? null : `the newest sample does not read ${to}`;
		},
		data: async (context) => {
			const signer = context.record.data as FundingData;
			const read = await runwayOf(context, signer.chain, signer.publicKey);
			if (read === null) return signer;
			const { level: _level, at: _at, ...runway } = read;
			return { ...signer, runway };
		},
		...(event === null ? {} : { event }),
	});

async function sampleSigners(context: ServerContext): Promise<void> {
	// A signer whose RPC cannot answer is absent: its record stays as it was.
	const readings = (await planesPort(context.deps).signers?.()) ?? [];
	const at = context.deps.now().toISOString();
	await eachIsolated(readings, async (reading) => {
		stored(await context.features.create(FUNDING, { kind: "sample", ...reading, hour: at.slice(0, 13), at }));
		const record = stored(await context.features.create<FundingData>(FUNDING, { kind: "signer", chain: reading.chain, publicKey: reading.publicKey }));
		const level = (await runwayOf(context, reading.chain, reading.publicKey))?.level;
		if (level === undefined || level === record.state) return;
		let name: string | null = null;
		if (record.state === "unmeasured") name = level === "funded" ? "fund" : level === "low" ? "startLow" : "startExhausted";
		else if (level === "exhausted") name = "drain";
		else if (level === "low") name = record.state === "funded" ? "runLow" : null;
		else name = record.state === "low" ? "topUp" : "refill";
		if (name !== null) stored(await context.features.act(FUNDING, record.key, name));
	});
}

const digits = z.string().regex(/^\d{1,78}$/);
const chain = z.enum(["solana", "evm"]);
const publicKey = z.string().min(1).max(100);

export const fundingModule: FeatureModule = feature<SignerData>({
	id: FUNDING,
	read: "surface",
	create: creation({
		role: "operator",
		input: z.discriminatedUnion("kind", [
			z.object({ kind: z.literal("horizon"), horizonSends: z.number().int().min(1).max(100_000), at: z.iso.datetime() }),
			z.object({ kind: z.literal("signer"), chain, publicKey }),
			z.object({ kind: z.literal("sample"), chain, publicKey, balance: digits, sendCost: digits, hour: z.string().max(13), at: z.iso.datetime() }),
		]),
		key: (input) => {
			if (input.kind === "signer") return signerKey(input);
			if (input.kind === "sample") return `~sample/${signerKey(input)}/${input.hour}`;
			return `~horizon/${input.at}`;
		},
		state: "unmeasured",
		guard: ({ input, actor }) => (input.kind !== "horizon" && !actor.isServer ? "only the server samples balances" : null),
		data: ({ input }): SignerData => {
			if (input.kind === "horizon") return { horizonSends: input.horizonSends };
			if (input.kind === "signer") return { chain: input.chain, publicKey: input.publicKey, runway: null };
			return { chain: input.chain, publicKey: input.publicKey, balance: input.balance, sendCost: input.sendCost, at: input.at };
		},
	}),
	actions: {
		fund: moveTo(["unmeasured"], "funded", null),
		startLow: moveTo(["unmeasured"], "low", "planes.funding.low"),
		startExhausted: moveTo(["unmeasured"], "exhausted", "planes.funding.exhausted"),
		runLow: moveTo(["funded"], "low", "planes.funding.low"),
		drain: moveTo(["low", "funded"], "exhausted", "planes.funding.exhausted"),
		topUp: moveTo(["low"], "funded", "planes.funding.restored"),
		refill: moveTo(["exhausted"], "funded", "planes.funding.restored"),
	},
	queries: {
		runway: {
			role: "surface",
			input: z.object({}),
			run: async (context) => {
				const signers: (SignerFundingRunway & { publicKey: string; state: string; sampledAt: string | null })[] = [];
				for await (const record of walkRecords<FundingData>(context, FUNDING, { keyPrefix: "solana/" })) await add(record);
				for await (const record of walkRecords<FundingData>(context, FUNDING, { keyPrefix: "evm/" })) await add(record);
				return { signers };

				async function add(record: FeatureRecord<FundingData>): Promise<void> {
					const read = await runwayOf(context, record.data.chain, record.data.publicKey);
					signers.push({
						chain: record.data.chain,
						publicKey: record.data.publicKey,
						state: record.state,
						sendsLeft: read?.sendsLeft ?? null,
						horizonSends: read?.horizonSends ?? DEFAULT_HORIZON_SENDS,
						exhaustsAt: read?.exhaustsAt ?? null,
						sampledAt: read?.at ?? null,
					});
				}
			},
		},
	},
	sweep: { everySeconds: 3600, run: sampleSigners },
});

// ---------------------------------------------------------------------------
// CF-PLANES-17
// ---------------------------------------------------------------------------

export const DEFAULT_BUDGET_SECONDS = 300;
const MEASURE_EVERY_S = 60;
/** A measurement older than this no longer lets a copy be read. */
const MEASUREMENT_STALE_MS = 3 * MEASURE_EVERY_S * 1000;
/** Measurements in a row within budget that make a stale copy fresh again. */
const RECOVERY_MEASUREMENTS = 2;

type Measurement = ReadCopyFreshness;
type CopyData = Pick<ReadCopyFreshness, "store" | "budgetSeconds"> | Measurement & { readonly at: string };

const store = z.enum(["timescaledb-cloud", "databend-cloud"]);

async function measurements(context: Pick<ServerContext, "features">, name: string, limit: number): Promise<(Measurement & { at: string })[]> {
	return (await newest<Measurement & { at: string }>(context, FRESHNESS, `~measured/${name}/`, limit)).map((record) => record.data);
}

async function budgetOf(context: Pick<ServerContext, "features">, name: string): Promise<number> {
	const [record] = await newest<{ budgetSeconds: number }>(context, FRESHNESS, `~budget/${name}/`);
	return record?.data.budgetSeconds ?? DEFAULT_BUDGET_SECONDS;
}

const within = (measurement: Measurement): boolean => measurement.lagSeconds !== null && measurement.lagSeconds <= measurement.budgetSeconds;

/** Whether a placed read may go to the hosted copy: only one measured fresh, recently. Anything else is read locally. */
export async function readCopyRoutable(context: Pick<ServerContext, "features" | "deps">, name: ReadCopyStore): Promise<boolean> {
	try {
		const record = await context.features.get(FRESHNESS, name);
		if (record?.state !== "fresh") return false;
		const [last] = await measurements(context, name, 1);
		return last !== undefined && within(last) && context.deps.now().getTime() - Date.parse(last.at) <= MEASUREMENT_STALE_MS;
	} catch {
		return false;
	}
}

async function measureCopy(context: ServerContext, name: ReadCopyStore): Promise<void> {
	const port = planesPort(context.deps).readCopies;
	if (port === undefined) return;
	const record = stored(await context.features.create(FRESHNESS, { kind: "copy", store: name }));
	if (record.state === "excluded") return;
	const act = async (action: string) => stored(await context.features.act(FRESHNESS, name, action));
	let reading: Awaited<ReturnType<typeof port.measure>>;
	try {
		reading = await port.measure(name);
	} catch {
		if (record.state === "fresh") await act("lose");
		return;
	}
	const at = context.deps.now().toISOString();
	const lagSeconds = Math.max(0, Math.round((Date.parse(reading.sourceWatermark) - Date.parse(reading.copyWatermark)) / 1000));
	const measurement = { store: name, ...reading, lagSeconds, budgetSeconds: await budgetOf(context, name) };
	stored(await context.features.create(FRESHNESS, { kind: "measurement", measurement, at }));
	const fresh = within(measurement);
	if (record.state === "unmeasured") await act(fresh ? "fresh" : "startStale");
	else if (record.state === "fresh" && !fresh) await act("exceed");
	else if (record.state === "stale" && fresh) {
		const last = await measurements(context, name, RECOVERY_MEASUREMENTS);
		if (last.length === RECOVERY_MEASUREMENTS && last.every(within)) await act("recover");
	}
}

const lastMeasured = async (context: Pick<ServerContext, "features"> & { record: FeatureRecord<CopyData> }) => (await measurements(context, context.record.key, 1))[0];

export const freshnessModule: FeatureModule = feature<CopyData>({
	id: FRESHNESS,
	read: "surface",
	create: creation({
		role: "operator",
		input: z.discriminatedUnion("kind", [
			z.object({ kind: z.literal("copy"), store }),
			z.object({ kind: z.literal("budget"), store, budgetSeconds: z.number().int().min(1).max(86_400), at: z.iso.datetime() }),
			z.object({
				kind: z.literal("measurement"),
				at: z.iso.datetime(),
				measurement: z.object({ store, sourceWatermark: z.string().max(40), copyWatermark: z.string().max(40), lagSeconds: count, budgetSeconds: count }),
			}),
		]),
		key: (input) => {
			if (input.kind === "copy") return input.store;
			if (input.kind === "budget") return `~budget/${input.store}/${input.at}`;
			return `~measured/${input.measurement.store}/${input.at}`;
		},
		guard: ({ input, actor }) => (input.kind !== "budget" && !actor.isServer ? "only the server measures" : null),
		data: ({ input }): CopyData => {
			if (input.kind === "copy") return { store: input.store, budgetSeconds: DEFAULT_BUDGET_SECONDS };
			if (input.kind === "budget") return { store: input.store, budgetSeconds: input.budgetSeconds };
			return { ...input.measurement, at: input.at };
		},
	}),
	actions: {
		fresh: action({
			from: ["unmeasured"],
			to: "fresh",
			role: "server",
			input: none,
			guard: async (context) => {
				const last = await lastMeasured(context);
				return last !== undefined && within(last) ? null : "the copy is not measured within budget";
			},
		}),
		startStale: action({
			from: ["unmeasured"],
			to: "stale",
			role: "server",
			input: none,
			guard: async (context) => {
				const last = await lastMeasured(context);
				return last !== undefined && !within(last) ? null : "the copy is not measured beyond budget";
			},
			event: "planes.read_copy.stale",
		}),
		exceed: action({
			from: ["fresh"],
			to: "stale",
			role: "server",
			input: none,
			guard: async (context) => {
				const last = await lastMeasured(context);
				return last !== undefined && !within(last) ? null : "the newest measurement is within budget";
			},
			event: "planes.read_copy.stale",
		}),
		recover: action({
			from: ["stale"],
			to: "fresh",
			role: "server",
			input: none,
			guard: async (context) => {
				const last = await measurements(context, context.record.key, RECOVERY_MEASUREMENTS);
				return last.length === RECOVERY_MEASUREMENTS && last.every(within) ? null : "consecutive measurements within budget are needed";
			},
			event: "planes.read_copy.recovered",
		}),
		lose: action({ from: ["fresh"], to: "unmeasured", role: "server", input: none }),
		exclude: action({ from: ["stale"], to: "excluded", role: "operator", input: none }),
		lift: action({ from: ["excluded"], to: "unmeasured", role: "operator", input: none }),
	},
	sweep: {
		everySeconds: MEASURE_EVERY_S,
		run: async (context) => {
			await eachIsolated(planesPort(context.deps).readCopies?.stores() ?? [], (name) => measureCopy(context, name));
		},
	},
});
