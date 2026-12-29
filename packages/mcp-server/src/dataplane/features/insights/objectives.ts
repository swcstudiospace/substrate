/** CF-INSIGHTS-11 and 16: who owns each objective, and how often it was met, day by day. */
import { z } from "zod";
import type { ObjectiveAttainment, ObjectiveDay, ObjectiveOwner } from "../../catalogue/insights.ts";
import { action, type ActionContext, creation, feature, type FeatureModule, query, type ServerContext, walkLedger, walkRecords, writerOf } from "../../engine/types.ts";
import type { Surface } from "../../../types.ts";
import type { InsightsPorts, ObjectiveSample } from "./ports.ts";
import { DAY, floorTo, Iso, iso, MINUTE, Name, NONE, nowMs, SurfaceName } from "./shared.ts";

export const OWNER = "CF-INSIGHTS-11";
export const ATTAINMENT = "CF-INSIGHTS-16";
export const SLOT_MS = 15 * MINUTE;
export const SLOTS_PER_DAY = DAY / SLOT_MS;
/** The share of a day's slots that must hold a sample before the day says anything. */
export const COVERAGE = 0.8;

export interface OwnerData {
	readonly objective: string;
	readonly owner: ObjectiveOwner["owner"] | null;
	readonly proposedBy: ObjectiveOwner["proposedBy"] | null;
	readonly reviewBy: ObjectiveOwner["reviewBy"] | null;
}

const proposal = z.strictObject({ owner: SurfaceName, reviewBy: Iso });
const renewal = z.strictObject({ reviewBy: Iso });

const unowned = (objective: string): OwnerData => ({ objective, owner: null, proposedBy: null, reviewBy: null });
const future = (context: ServerContext, at: string): string | null => (Date.parse(at) > nowMs(context) ? null : "the review date must be ahead");

/** One line per objective the surface owns whose newest server-announced transition is a breach; empty when unreadable. */
export async function ownedBreachLines(context: ServerContext, surface: Surface): Promise<string[]> {
	try {
		const owned = new Set<string>();
		for await (const record of walkRecords<OwnerData>(context, OWNER, { state: ["owned", "lapsed"] })) if (record.data.owner === surface) owned.add(record.data.objective);
		if (owned.size === 0) return [];
		const lines: string[] = [];
		const settled = new Set<string>();
		for await (const event of walkLedger(context.deps, { action: "slo.transition" }, 2000)) {
			const objective = event.payload["objective"];
			if (writerOf(event) !== "server" || typeof objective !== "string" || !owned.has(objective) || settled.has(objective)) continue;
			settled.add(objective);
			const state = event.payload["state"];
			if (state !== "recovered") lines.push(`objective ${objective} is ${String(state)}; you own it`.slice(0, 200));
		}
		return lines;
	} catch {
		return [];
	}
}

export function ownerModule(ports: InsightsPorts): FeatureModule {
	const named = ({ actor, record }: ActionContext<OwnerData, unknown>): boolean => actor.surface === record.data.owner;
	return feature<OwnerData>({
		id: OWNER,
		read: "surface",
		create: creation<OwnerData, { objective: string }>({
			role: "surface",
			input: z.strictObject({ objective: Name }),
			key: (input) => input.objective,
			guard: async ({ input, deps }) => {
				const readings = await ports.objectives(deps);
				if (readings === null) return "the objective evaluators cannot be read";
				return readings.some((reading) => reading.objective === input.objective) ? null : "the evaluators report no such objective";
			},
			data: ({ input }) => unowned(input.objective),
		}),
		actions: {
			propose: action<OwnerData, z.infer<typeof proposal>>({
				from: ["unowned"],
				to: "proposed",
				role: "surface",
				input: proposal,
				guard: (context) => future(context, context.input.reviewBy),
				data: ({ record, input, actor }) => ({ objective: record.data.objective, owner: input.owner, proposedBy: actor.surface, reviewBy: input.reviewBy }),
			}),
			accept: action<OwnerData, unknown>({
				from: ["proposed"],
				to: "owned",
				role: "surface",
				input: NONE,
				guard: (context) => (named(context) ? null : "only the proposed surface accepts for itself"),
				event: "insights.owner.accepted",
			}),
			decline: action<OwnerData, unknown>({
				from: ["proposed"],
				to: "unowned",
				role: "surface",
				input: NONE,
				guard: (context) => (named(context) || context.actor.isOperator ? null : "only the proposed surface or an operator declines"),
				data: ({ record }) => unowned(record.data.objective),
			}),
			lapse: action<OwnerData, unknown>({
				from: ["owned"],
				to: "lapsed",
				role: "server",
				input: NONE,
				guard: (context) => (context.record.data.reviewBy !== null && nowMs(context) >= Date.parse(context.record.data.reviewBy) ? null : "the review date has not passed"),
				event: "insights.owner.lapsed",
			}),
			renew: action<OwnerData, z.infer<typeof renewal>>({
				from: ["lapsed"],
				to: "owned",
				role: "surface",
				input: renewal,
				guard: (context) => (named(context) || context.actor.isOperator ? future(context, context.input.reviewBy) : "only the owner or an operator renews"),
				data: ({ record, input }) => ({ ...record.data, reviewBy: input.reviewBy }),
			}),
			release_lapsed: action<OwnerData, unknown>({
				from: ["lapsed"],
				to: "unowned",
				role: "operator",
				input: NONE,
				data: ({ record }) => unowned(record.data.objective),
				event: "insights.owner.released",
			}),
			release: action<OwnerData, unknown>({
				from: ["owned"],
				to: "unowned",
				role: "surface",
				input: NONE,
				guard: (context) => (named(context) ? null : "only the owner releases it"),
				data: ({ record }) => unowned(record.data.objective),
				event: "insights.owner.released",
			}),
		},
		sweep: {
			everySeconds: 3600,
			run: async (context) => {
				for await (const record of walkRecords<OwnerData>(context, OWNER, { state: "owned" })) await context.features.act(OWNER, record.key, "lapse");
			},
		},
	});
}

interface Sample extends ObjectiveSample {
	readonly slot: string;
}
type DayData = ObjectiveDay | Sample;

const Day = z.string().regex(/^\d{4}-\d\d-\d\d$/);
const create = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("day"), objective: Name, day: Day }),
	z.strictObject({ kind: z.literal("sample"), objective: Name, slot: Iso, status: z.enum(["met", "breached"]), observed: z.number().nullable(), target: z.number().nullable() }),
]);

async function tally(context: ServerContext, objective: string, day: string): Promise<ObjectiveDay> {
	const records = await context.features.list<Sample>(ATTAINMENT, { keyPrefix: `sample|${objective}|${day}`, limit: 500 });
	let breachedSamples = 0;
	let worstObserved: number | null = null;
	let target: number | null = null;
	for (const { data } of records) {
		target ??= data.target;
		if (data.status !== "breached") continue;
		breachedSamples += 1;
		if (data.observed !== null && (worstObserved === null || Math.abs(data.observed - (data.target ?? 0)) > Math.abs(worstObserved - (data.target ?? 0)))) worstObserved = data.observed;
	}
	return { objective, day, samples: records.length, breachedSamples, worstObserved, target };
}

const ended = (context: ServerContext, day: string): boolean => nowMs(context) >= Date.parse(`${day}T00:00:00.000Z`) + DAY;
const covered = (day: ObjectiveDay): boolean => day.samples >= COVERAGE * SLOTS_PER_DAY;

async function sample(context: ServerContext, reading: ObjectiveSample): Promise<void> {
	if ((reading.status !== "met" && reading.status !== "breached") || !Name.safeParse(reading.objective).success) return;
	const slot = iso(floorTo(Date.parse(reading.at), SLOT_MS));
	await context.features.create(ATTAINMENT, { kind: "sample", objective: reading.objective, slot, status: reading.status, observed: reading.observed, target: reading.target });
}

export function attainmentModule(ports: InsightsPorts): FeatureModule {
	const close = (from: string, to: "sealed" | "gapped", event: string) =>
		action<DayData, unknown>({
			from: [from],
			to,
			role: "server",
			input: NONE,
			guard: async (context) => {
				if (!context.record.key.startsWith("day|")) return "only a day is sealed";
				const { objective, day } = context.record.data as ObjectiveDay;
				if (!ended(context, day)) return "the UTC day has not ended";
				return covered(await tally(context, objective, day)) === (to === "sealed") ? null : "the coverage does not support this move";
			},
			data: (context) => {
				const { objective, day } = context.record.data as ObjectiveDay;
				return tally(context, objective, day);
			},
			event,
		});
	return feature<DayData>({
		id: ATTAINMENT,
		read: "surface",
		create: creation<DayData, z.infer<typeof create>>({
			role: "server",
			input: create,
			key: (input) => (input.kind === "day" ? `day|${input.objective}|${input.day}` : `sample|${input.objective}|${input.slot}`),
			data: ({ input }) => {
				if (input.kind === "day") return { objective: input.objective, day: input.day, samples: 0, breachedSamples: 0, worstObserved: null, target: null };
				const { kind: _kind, slot, ...reading } = input;
				return { ...reading, at: slot, slot };
			},
		}),
		actions: {
			seal: close("accumulating", "sealed", "insights.attainment.sealed"),
			gap: close("accumulating", "gapped", "insights.attainment.gapped"),
			fill: close("gapped", "sealed", "insights.attainment.sealed"),
		},
		queries: {
			attainment: query({
				role: "surface",
				input: z.strictObject({ objective: Name, days: z.number().int().min(1).max(366).default(30) }),
				run: async (context): Promise<ObjectiveAttainment & { samples: number }> => {
					const { objective, days } = context.input;
					const today = floorTo(nowMs(context), DAY);
					const from = iso(today - days * DAY).slice(0, 10);
					const records = await context.features.list<ObjectiveDay>(ATTAINMENT, { keyPrefix: `day|${objective}|`, state: "sealed", limit: 500 });
					let samples = 0;
					let breached = 0;
					let daysCovered = 0;
					for (const { data } of records) {
						if (data.day < from) continue;
						daysCovered += 1;
						samples += data.samples;
						breached += data.breachedSamples;
					}
					return { objective, windowDays: days, attained: samples === 0 ? null : (samples - breached) / samples, daysCovered, daysMissing: Math.max(0, days - daysCovered), samples };
				},
			}),
		},
		sweep: {
			everySeconds: SLOT_MS / 1000,
			run: async (context) => {
				const at = iso(nowMs(context));
				for (const reading of (await ports.objectives(context.deps)) ?? []) {
					if (!Name.safeParse(reading.objective).success) continue;
					await sample(context, { ...reading, at });
					await context.features.create(ATTAINMENT, { kind: "day", objective: reading.objective, day: at.slice(0, 10) });
				}
				for await (const record of walkRecords<ObjectiveDay>(context, ATTAINMENT, { keyPrefix: "day|", state: ["accumulating", "gapped"] })) {
					const { objective, day } = record.data;
					if (!ended(context, day)) continue;
					if (record.state === "accumulating") {
						if (!(await context.features.act(ATTAINMENT, record.key, "seal")).ok) await context.features.act(ATTAINMENT, record.key, "gap");
						continue;
					}
					// The durable metrics history is retained for a fortnight; older gaps stay.
					const start = Date.parse(`${day}T00:00:00.000Z`);
					if (nowMs(context) - start > 14 * DAY) continue;
					for (const late of (await ports.objectiveHistory(context.deps, objective, iso(start), iso(start + DAY - 1))) ?? []) {
						if (late.objective === objective && late.at.startsWith(day)) await sample(context, late);
					}
					await context.features.act(ATTAINMENT, record.key, "fill");
				}
			},
		},
	});
}
