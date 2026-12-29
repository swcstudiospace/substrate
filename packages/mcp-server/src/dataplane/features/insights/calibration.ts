/**
 * CF-INSIGHTS-06: feedback verdicts stored as samples (one per source and feedback event), and each source's standing over
 * the rolling window.
 */
import { z } from "zod";
import type { SourceCalibrationSample, SourceCalibrationStanding } from "../../catalogue/insights.ts";
import { action, type ActionContext, creation, feature, type FeatureModule, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import { DAY, iso, NONE, nowMs } from "./shared.ts";

export const CALIBRATION = "CF-INSIGHTS-06";
export const CALIBRATION_WINDOW_MS = 30 * DAY;
const MIN_SAMPLES = 30;
const WINDOW_SAMPLES = 500;

type Data = SourceCalibrationSample | SourceCalibrationStanding;
type Band = "gathering" | "calibrated" | "fair" | "poor";

const Source = z.string().regex(/^[a-z0-9_.-]{1,64}$/);
const sample = z.strictObject({
	kind: z.literal("sample"),
	source: Source,
	feedbackEventId: z.string().min(1).max(160),
	belief: z.number().min(0).max(1),
	outcome: z.union([z.literal(0), z.literal(1)]),
});
const create = z.discriminatedUnion("kind", [sample, z.strictObject({ kind: z.literal("standing"), source: Source })]);

/** The newest samples of the source inside the window; {@link WINDOW_SAMPLES} at most. */
export async function standingOf(context: ServerContext, source: string): Promise<SourceCalibrationStanding> {
	const since = iso(nowMs(context) - CALIBRATION_WINDOW_MS);
	const records = await context.features.list<SourceCalibrationSample>(CALIBRATION, { keyPrefix: `sample|${source}|`, order: "newest", limit: WINDOW_SAMPLES });
	let samples = 0;
	let square = 0;
	let belief = 0;
	let outcome = 0;
	for (const { data } of records) {
		if (data.at < since) continue;
		samples += 1;
		square += (data.belief - data.outcome) ** 2;
		belief += data.belief;
		outcome += data.outcome;
	}
	const mean = (total: number): number | null => (samples === 0 ? null : total / samples);
	return { source, samples, brier: mean(square), meanBelief: mean(belief), meanOutcome: mean(outcome) };
}

function bandOf(standing: SourceCalibrationStanding): Band {
	if (standing.samples < MIN_SAMPLES || standing.brier === null) return "gathering";
	return standing.brier <= 0.15 ? "calibrated" : standing.brier <= 0.25 ? "fair" : "poor";
}

const MOVES: Readonly<Record<Band, readonly string[]>> = {
	gathering: ["first_calibrated", "first_fair", "first_poor"],
	calibrated: ["worsen_to_fair", "starve_calibrated"],
	fair: ["worsen_to_poor", "improve_to_calibrated", "starve_fair"],
	poor: ["recover", "starve_poor"],
};

async function rejudge(context: ServerContext, key: string): Promise<void> {
	// `calibrated` and `poor` are not adjacent: at most two moves.
	for (let hop = 0; hop < 2; hop += 1) {
		const record = await context.features.get(CALIBRATION, key);
		if (record === null) return;
		let moved = false;
		for (const move of MOVES[record.state as Band]) {
			const outcome = await context.features.act(CALIBRATION, key, move);
			if (outcome.ok && !outcome.replayed) {
				moved = true;
				break;
			}
		}
		if (!moved) return;
	}
}

let dropped = 0;

/**
 * The server's record of one accepted feedback verdict. Never throws: a verdict whose sample cannot be stored is counted
 * as dropped and not invented later.
 */
export async function recordCalibrationSample(context: ServerContext, input: { source: string; feedbackEventId: string; belief: number; outcome: 0 | 1 }): Promise<boolean> {
	try {
		const made = await context.features.create(CALIBRATION, { kind: "sample", ...input });
		if (!made.ok) {
			dropped += 1;
			return false;
		}
		if (made.replayed) return true;
		const standing = await context.features.create(CALIBRATION, { kind: "standing", source: input.source });
		if (standing.ok) await rejudge(context, standing.record.key);
		return true;
	} catch {
		dropped += 1;
		return false;
	}
}

export function calibrationModule(): FeatureModule {
	const move = (from: Band, to: Band, event?: string) =>
		action<Data, unknown>({
			from: [from],
			to,
			role: "server",
			input: NONE,
			guard: async (context: ActionContext<Data, unknown>) => {
				if (!context.record.key.startsWith("standing|")) return "a sample has no standing";
				const band = bandOf(await standingOf(context, context.record.data.source));
				// A move toward a band two steps away passes through `fair`.
				const next = from === "calibrated" && band === "poor" ? "fair" : from === "poor" && band === "calibrated" ? "fair" : band;
				return next === to ? null : `the window reads ${band}`;
			},
			data: (context) => standingOf(context, context.record.data.source),
			...(event === undefined ? {} : { event }),
		});
	return feature<Data>({
		id: CALIBRATION,
		read: "surface",
		create: creation<Data, z.infer<typeof create>>({
			role: "server",
			input: create,
			key: (input) => (input.kind === "sample" ? `sample|${input.source}|${input.feedbackEventId}` : `standing|${input.source}`),
			data: ({ input, deps }) =>
				input.kind === "sample"
					? { source: input.source, feedbackEventId: input.feedbackEventId, belief: input.belief, outcome: input.outcome, at: deps.now().toISOString() }
					: { source: input.source, samples: 0, brier: null, meanBelief: null, meanOutcome: null },
		}),
		actions: {
			first_calibrated: move("gathering", "calibrated"),
			first_fair: move("gathering", "fair"),
			first_poor: move("gathering", "poor", "insights.calibration.poor"),
			worsen_to_fair: move("calibrated", "fair"),
			worsen_to_poor: move("fair", "poor", "insights.calibration.poor"),
			improve_to_calibrated: move("fair", "calibrated"),
			recover: move("poor", "fair", "insights.calibration.recovered"),
			starve_poor: move("poor", "gathering"),
			starve_fair: move("fair", "gathering"),
			starve_calibrated: move("calibrated", "gathering"),
		},
		queries: {
			standing: query({
				role: "surface",
				input: z.strictObject({ source: Source }),
				run: async (context) => ({ ...(await standingOf(context, context.input.source)), dropped }),
			}),
		},
		sweep: {
			everySeconds: 3600,
			run: async (context) => {
				for await (const record of walkRecords(context, CALIBRATION, { keyPrefix: "standing|" })) await rejudge(context, record.key);
			},
		},
	});
}
