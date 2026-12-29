/** CF-RECALL-09 to 12: measured visibility lag, the embedding fingerprint, standby parity and the vector cache generation. */
import { z } from "zod";
import { cosine } from "../../../recall-enhance.ts";
import type { RecallEmbeddingBaseline, RecallEmbeddingCheck, RecallPlaneLag, RecallPlaneParity, RecallVectorGeneration, RecallVectorPurgeProof, RecallVisibilityProbe } from "../../catalogue/recall.ts";
import { action, creation, feature, walkRecords, type FeatureApi, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { digest, msSince, ports, type ProbePlane } from "./shared.ts";

export const PROBE = "CF-RECALL-09";
export const BASELINE = "CF-RECALL-10";
export const PARITY = "CF-RECALL-11";
export const GENERATION = "CF-RECALL-12";

export const PROBE_WINDOW_MS = 600_000;
export const PROBE_LAG_BUDGET_MS = 60_000;
const PROBE_KEEP_MS = 3_600_000;
/** An unseen sentinel is kept past the composer's one-day stale line, so a plane that far behind is flagged. */
const PROBE_OVERDUE_KEEP_MS = 93_600_000;
const LAG_CACHE_MS = 30_000;
const PAGE = 500;
export const COSINE_TOLERANCE = 0.999;
export const PARITY_VALIDITY_MS = 86_400_000;
export const SENTINEL_TEXTS: readonly string[] = [
	"The deploy job retries a failed health check twice before rolling back.",
	"Memory entries are superseded, never edited in place.",
	"def merge(left, right): return sorted(left + right)",
	"Kein Vektor darf zwei Modelle mischen.",
];
export const SENTINEL_DIGEST = digest(...SENTINEL_TEXTS);
const PROBE_PLANES: readonly ProbePlane[] = ["index", "hindsight", "anda"];

export type ProbeData = RecallVisibilityProbe;

export const probeModule = feature<ProbeData>({
	id: PROBE,
	read: "surface",
	create: creation({
		role: "server",
		input: z.object({ plane: z.enum(["index", "hindsight", "anda"]), window: z.number().int().min(0) }),
		key: (input) => `${input.plane}|${input.window}`,
		lock: ({ input }) => `recall-probe:${input.plane}`,
		// A plane that refuses the sentinel write leaves no record, so no lag figure exists for it.
		data: async (context) => {
			const probe = ports(context).recallProbe;
			const sentinelId = `recall-sentinel-${context.input.plane}-${context.input.window}`;
			if (probe === undefined || !(await probe.write(context.input.plane, sentinelId))) throw new Error(`the ${context.input.plane} plane refused the sentinel write`);
			return { plane: context.input.plane, sentinelId, writtenAt: context.deps.now().toISOString() };
		},
	}),
	actions: {
		see: action({
			from: ["written", "overdue"],
			to: "visible",
			role: "server",
			input: z.object({}),
			guard: async (context) => ((await ports(context).recallProbe?.read(context.record.data.plane, context.record.data.sentinelId)) === true ? null : "the sentinel is not yet returned"),
			data: ({ record, deps }) => ({ ...record.data, visibleAt: deps.now().toISOString() }),
			event: "recall.probe.visible",
		}),
		overdue: action({
			from: ["written"],
			to: "overdue",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				if (msSince(context, context.record.data.writtenAt) <= PROBE_LAG_BUDGET_MS) return "the lag budget has not passed";
				return (await ports(context).recallProbe?.read(context.record.data.plane, context.record.data.sentinelId)) === false ? null : "the plane did not answer that the sentinel is absent";
			},
			event: "recall.probe.overdue",
		}),
		clear: action({
			from: ["visible", "overdue"],
			to: "cleared",
			role: "server",
			input: z.object({}),
			guard: async (context) => ((await ports(context).recallProbe?.forget(context.record.data.plane, context.record.data.sentinelId)) === true ? null : "the sentinel was not forgotten"),
		}),
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			for await (const record of walkRecords<ProbeData>(context, PROBE, { state: ["written", "visible", "overdue"] })) {
				const age = msSince(context, record.data.writtenAt);
				if (record.state === "visible" || age > PROBE_OVERDUE_KEEP_MS) await context.features.act(PROBE, record.key, "clear");
				// Past the keep window an overdue sentinel is no longer asked for: it only ages towards the stale line.
				else if (record.state === "written" || age <= PROBE_KEEP_MS) {
					if ((await context.features.act(PROBE, record.key, "see")).ok) continue;
					if (record.state === "written") await context.features.act(PROBE, record.key, "overdue");
				}
			}
			if (ports(context).recallProbe === undefined) return;
			const window = Math.floor(context.deps.now().getTime() / PROBE_WINDOW_MS);
			for (const plane of PROBE_PLANES) await context.features.create(PROBE, { plane, window });
		},
	},
});

/** One reading per server and sweep interval: every recall composition asks. */
const lagCache = new WeakMap<object, { at: number; lags: RecallPlaneLag[] }>();

/** The measured lag of each plane over its recent probes; a plane with no sample is absent, so no lag is assumed. */
export async function planeLags(context: ServerContext): Promise<RecallPlaneLag[]> {
	const now = context.deps.now().getTime();
	const cached = lagCache.get(context.deps.substrate);
	if (cached !== undefined && now - cached.at < LAG_CACHE_MS) return cached.lags;
	const lags = new Map<string, { lagMs: number; samples: number }>();
	const newestSeen = new Map<string, string>();
	const add = (plane: string, lag: number): void => {
		const held = lags.get(plane);
		lags.set(plane, { lagMs: Math.max(held?.lagMs ?? 0, lag), samples: (held?.samples ?? 0) + 1 });
	};
	// Settled probes, newest first: none past the first that last changed before the keep window can be inside it.
	let after: FeatureRecord<ProbeData> | undefined;
	settled: for (;;) {
		const page: FeatureRecord<ProbeData>[] = await context.features.list<ProbeData>(PROBE, { state: ["visible", "cleared"], order: "newest", limit: PAGE, ...(after === undefined ? {} : { after }) });
		for (const record of page) {
			if (msSince(context, record.updatedAt) > PROBE_KEEP_MS) break settled;
			const { plane, writtenAt, visibleAt } = record.data;
			if (msSince(context, writtenAt) > PROBE_KEEP_MS) continue;
			if (visibleAt !== undefined && writtenAt > (newestSeen.get(plane) ?? "")) newestSeen.set(plane, writtenAt);
			// A sentinel cleared without ever being seen still proves a lag of at least the budget.
			add(plane, visibleAt === undefined ? PROBE_LAG_BUDGET_MS : Date.parse(visibleAt) - Date.parse(writtenAt));
		}
		if (page.length < PAGE) break;
		after = page.at(-1);
	}
	for (const record of await context.features.list<ProbeData>(PROBE, { state: "overdue", limit: PAGE })) {
		// Once a later write is visible, an earlier unseen one was lost rather than late.
		if (record.data.writtenAt > (newestSeen.get(record.data.plane) ?? "")) add(record.data.plane, msSince(context, record.data.writtenAt));
	}
	const measuredAt = context.deps.now().toISOString();
	const measured = [...lags].map(([plane, lag]) => ({ plane, ...lag, measuredAt }));
	lagCache.set(context.deps.substrate, { at: now, lags: measured });
	return measured;
}

// Numbers as text rather than base64, which the redaction patterns could mistake for a credential.
const encode = (vector: Iterable<number>): string => JSON.stringify([...vector]);
const Vector = z.array(z.number());
const decode = (text: string): number[] => Vector.parse(JSON.parse(text));

async function embedSentinels(context: ServerContext, plane: string | null) {
	const embed = ports(context).embedOnPlane;
	if (embed === undefined) return null;
	const reply = await embed.call(context.deps.substrate, plane, SENTINEL_TEXTS).catch(() => null);
	return reply?.ok === true && reply.vectors.length === SENTINEL_TEXTS.length ? reply : null;
}

function cosines(left: readonly ArrayLike<number>[], right: readonly ArrayLike<number>[]): RecallEmbeddingCheck["minCosine"][] {
	return left.map((vector, index) => {
		const other = right[index];
		return other === undefined || other.length !== vector.length ? 0 : cosine(Array.from(vector), Array.from(other));
	});
}

export interface BaselineData extends RecallEmbeddingBaseline {
	readonly check?: RecallEmbeddingCheck;
}

/** The current embedding against a stored baseline; null when it cannot be measured, so nothing changes. */
async function check(context: ServerContext, data: BaselineData): Promise<RecallEmbeddingCheck | null> {
	const reply = await embedSentinels(context, null);
	if (reply === null || reply.model !== data.model) return null;
	const all = cosines(data.vectors.map(decode), reply.vectors);
	return { plane: "router", minCosine: Math.min(...all), meanCosine: all.reduce((sum, value) => sum + value, 0) / all.length, checkedAt: context.deps.now().toISOString() };
}

async function driftRefusal(context: ServerContext, data: BaselineData, wantDrift: boolean): Promise<string | null> {
	const result = await check(context, data);
	if (result === null) return "the sentinels could not be embedded; the last verdict stands";
	return result.minCosine < COSINE_TOLERANCE === wantDrift ? null : wantDrift ? "the sentinels still match" : "the sentinels do not match the baseline";
}

export const baselineModule = feature<BaselineData>({
	id: BASELINE,
	read: "surface",
	create: creation({
		role: "server",
		input: z.object({ model: z.string().min(1).max(128), dim: z.number().int().min(1), sentinelDigest: z.string().max(64), generation: z.number().int().min(0) }),
		key: (input) => `${input.model}|${input.dim}|${input.sentinelDigest}|${input.generation}`,
		// A failed call teaches nothing.
		data: async (context) => {
			const reply = await embedSentinels(context, null);
			if (reply === null || reply.model !== context.input.model || reply.dim !== context.input.dim) throw new Error("the sentinels could not be embedded under this model");
			return { model: reply.model, dim: reply.dim, sentinelDigest: context.input.sentinelDigest, vectors: reply.vectors.map(encode), pinnedAt: "" };
		},
	}),
	actions: {
		pin: action({
			from: ["learning"],
			to: "pinned",
			role: "server",
			input: z.object({}),
			guard: (context) => driftRefusal(context, context.record.data, false),
			data: ({ record, deps }) => ({ ...record.data, pinnedAt: deps.now().toISOString() }),
			event: "recall.embedding.pinned",
		}),
		drift: action({
			from: ["pinned"],
			to: "drifted",
			role: "server",
			input: z.object({}),
			guard: (context) => driftRefusal(context, context.record.data, true),
			data: async (context) => {
				const result = await check(context, context.record.data);
				return result === null ? context.record.data : { ...context.record.data, check: result };
			},
			effect: async (context) => {
				await raiseGeneration(context, context.moved.data.model, "embedding fingerprint drift", context.moved.data.pinnedAt);
			},
			event: "recall.embedding.drifted",
		}),
		recover: action({
			from: ["drifted"],
			to: "pinned",
			role: "server",
			input: z.object({}),
			guard: (context) => driftRefusal(context, context.record.data, false),
			event: "recall.embedding.pinned",
		}),
		accept: action({
			from: ["drifted"],
			to: "retired",
			role: "operator",
			input: z.object({}),
			event: "recall.embedding.retired",
		}),
		retire_model: action({
			from: ["pinned"],
			to: "retired",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const reply = await embedSentinels(context, null);
				return reply !== null && reply.model !== context.record.data.model ? null : "the configured model has not changed";
			},
			event: "recall.embedding.retired",
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			const reply = await embedSentinels(context, null);
			if (reply === null) return;
			let held = false;
			let retired = 0;
			for await (const record of walkRecords<BaselineData>(context, BASELINE)) {
				if (record.state === "retired") {
					if (record.data.model === reply.model) retired += 1;
					continue;
				}
				if (record.data.model !== reply.model) {
					await context.features.act(BASELINE, record.key, "retire_model");
					continue;
				}
				held = true;
				await context.features.act(BASELINE, record.key, record.state === "learning" ? "pin" : record.state === "pinned" ? "drift" : "recover");
			}
			if (!held) await context.features.create(BASELINE, { model: reply.model, dim: reply.dim, sentinelDigest: SENTINEL_DIGEST, generation: retired });
		},
	},
});

export interface ParityData extends RecallPlaneParity {
	readonly checkedAt?: string;
}

/** The smallest cosine between the two planes over the fixtures; null when either is down. */
async function parity(context: ServerContext, data: ParityData): Promise<{ comparable: number; minCosine: number } | null> {
	const primary = await embedSentinels(context, data.primary);
	const peer = await embedSentinels(context, data.peer);
	if (primary === null || peer === null) return null;
	return { comparable: SENTINEL_TEXTS.length, minCosine: Math.min(...cosines(primary.vectors, peer.vectors)) };
}

async function admitPeer(context: ServerContext, peer: string, admitted: boolean): Promise<void> {
	await ports(context).setEmbedPeerAdmitted?.call(context.deps.substrate, peer, admitted);
}

/** Whether the router may use `peer`: only with an admitted verdict still within its validity. */
export async function peerAdmitted(context: ServerContext, primary: string, peer: string): Promise<boolean> {
	const record = await context.features.get<ParityData>(PARITY, `${primary}|${peer}|${SENTINEL_DIGEST}`);
	return record?.state === "admitted" && record.data.checkedAt !== undefined && msSince(context, record.data.checkedAt) <= PARITY_VALIDITY_MS;
}

export const parityModule = feature<ParityData>({
	id: PARITY,
	read: "surface",
	create: creation({
		role: "server",
		input: z.object({ primary: z.string().min(1).max(32), peer: z.string().min(1).max(32), fixturesDigest: z.string().max(64) }),
		key: (input) => `${input.primary}|${input.peer}|${input.fixturesDigest}`,
		data: ({ input }) => ({ primary: input.primary, peer: input.peer, fixturesDigest: input.fixturesDigest, comparable: 0, minCosine: 0, tolerance: COSINE_TOLERANCE }),
	}),
	actions: {
		admit: action({
			from: ["unverified"],
			to: "admitted",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const result = await parity(context, context.record.data);
				if (result === null) return "a plane is down; the peer stays unverified";
				return result.minCosine >= context.record.data.tolerance ? null : "a fixture is below tolerance";
			},
			data: async (context) => ({ ...context.record.data, ...(await parity(context, context.record.data)), checkedAt: context.deps.now().toISOString() }),
			effect: async (context) => admitPeer(context, context.moved.data.peer, true),
			event: "recall.plane.admitted",
		}),
		quarantine: action({
			from: ["unverified", "admitted"],
			to: "quarantined",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const result = await parity(context, context.record.data);
				if (result === null) return "a plane is down; the previous verdict stands";
				return result.minCosine < context.record.data.tolerance ? null : "every fixture is within tolerance";
			},
			data: async (context) => ({ ...context.record.data, ...(await parity(context, context.record.data)), checkedAt: context.deps.now().toISOString() }),
			effect: async (context) => {
				await admitPeer(context, context.moved.data.peer, false);
				const reply = await embedSentinels(context, context.moved.data.primary);
				if (reply !== null) await raiseGeneration(context, reply.model, `plane ${context.moved.data.peer} quarantined`, context.record.data.checkedAt ?? context.record.createdAt);
			},
			event: "recall.plane.quarantined",
		}),
		expire: action({
			from: ["admitted"],
			to: "unverified",
			role: "server",
			input: z.object({}),
			guard: (context) => (msSince(context, context.record.data.checkedAt ?? context.record.createdAt) > PARITY_VALIDITY_MS ? null : "the verdict is still valid"),
			effect: async (context) => admitPeer(context, context.moved.data.peer, false),
		}),
		recheck: action({
			from: ["quarantined"],
			to: "unverified",
			role: "operator",
			input: z.object({}),
		}),
	},
	sweep: {
		everySeconds: 900,
		run: async (context) => {
			if (ports(context).embedOnPlane === undefined) return;
			await context.features.create(PARITY, { primary: "local", peer: "tailnet", fixturesDigest: SENTINEL_DIGEST });
			for await (const record of walkRecords<ParityData>(context, PARITY, { state: ["unverified", "admitted"] })) {
				const quarantined = await context.features.act(PARITY, record.key, "quarantine");
				if (quarantined.ok) continue;
				await context.features.act(PARITY, record.key, record.state === "unverified" ? "admit" : "expire");
			}
			// The router's bar lives in each process: every replica takes it from the stored verdict, whatever its state.
			await admitPeer(context, "tailnet", await peerAdmitted(context, "local", "tailnet"));
		},
	},
});

export interface GenerationData extends RecallVectorGeneration {
	readonly proof?: RecallVectorPurgeProof;
}

const generationKey = (model: string, generation: number): string => `${model}|${String(generation).padStart(9, "0")}`;

async function latestGeneration(api: FeatureApi, model: string): Promise<number> {
	let latest = 0;
	let after: { updatedAt: string; key: string } | undefined;
	for (;;) {
		const page = await api.list<GenerationData>(GENERATION, { keyPrefix: `${model}|`, limit: 500, ...(after === undefined ? {} : { after }) });
		for (const record of page) latest = Math.max(latest, record.data.generation);
		if (page.length < 500) return latest;
		after = page.at(-1);
	}
}

/** The generation embedding cache keys carry: 0 before any was raised; null when unreadable, and the cache is then bypassed. */
export async function currentGeneration(api: FeatureApi, model: string): Promise<number | null> {
	try {
		return await latestGeneration(api, model);
	} catch {
		return null;
	}
}

async function raiseGeneration(context: ServerContext, model: string, reason: string, faultFrom: string): Promise<void> {
	await context.lock(`recall-generation-raise:${model}`, async () => {
		await context.features.create(GENERATION, { model, generation: (await latestGeneration(context.features, model)) + 1, reason, faultFrom: faultFrom === "" ? context.deps.now().toISOString() : faultFrom });
	});
}

export const generationModule = feature<GenerationData>({
	id: GENERATION,
	read: "surface",
	create: creation({
		role: "operator",
		input: z.object({ model: z.string().min(1).max(128), generation: z.number().int().min(1), reason: z.string().min(1).max(500), faultFrom: z.iso.datetime() }),
		key: (input) => generationKey(input.model, input.generation),
		lock: ({ input }) => `recall-generation:${input.model}`,
		guard: async (context) => (context.input.generation > (await latestGeneration(context.features, context.input.model)) ? null : "the generation is not newer than the current one"),
		data: ({ input, actor }) => ({ model: input.model, generation: input.generation, reason: input.reason, faultFrom: input.faultFrom, raisedBy: actor.surface }),
		effect: async ({ record, features }) => {
			await features.act(GENERATION, record.key, "activate");
		},
		event: "recall.vectors.generation_raised",
	}),
	actions: {
		activate: action({
			from: ["raised"],
			to: "active",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const change = ports(context).switchEmbedGeneration;
				return change !== undefined && (await change.call(context.deps.substrate, context.record.data.model, context.record.data.generation)) ? null : "the cache generation was not switched";
			},
		}),
		verify: action({
			from: ["active"],
			to: "verified",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				for await (const record of walkRecords<BaselineData>(context, BASELINE, { state: "pinned", keyPrefix: `${context.record.data.model}|` })) return driftRefusal(context, record.data, false);
				return "there is no pinned baseline to compare with";
			},
			data: ({ record, deps }) => ({ ...record.data, proof: { generation: record.data.generation, sentinelsRecomputed: SENTINEL_TEXTS.length, semanticCacheCleared: true, verifiedAt: deps.now().toISOString() } }),
			event: "recall.vectors.verified",
		}),
		supersede: action({
			from: ["active", "verified"],
			to: "superseded",
			role: "server",
			input: z.object({}),
			guard: async (context) => ((await latestGeneration(context.features, context.record.data.model)) > context.record.data.generation ? null : "no newer generation exists"),
		}),
	},
	sweep: {
		everySeconds: 120,
		run: async (context) => {
			for await (const record of walkRecords<GenerationData>(context, GENERATION, { state: ["raised", "active", "verified"] })) {
				const superseded = await context.features.act(GENERATION, record.key, "supersede");
				if (superseded.ok) continue;
				if (record.state !== "verified") await context.features.act(GENERATION, record.key, record.state === "raised" ? "activate" : "verify");
			}
		},
	},
});
