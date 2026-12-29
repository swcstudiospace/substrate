/** CF-OPERATIONS-04 post-deploy bake watch and 05 error budget deploy freeze. */
import { hostname } from "node:os";
import { z } from "zod";
import type { BakeSample, BakeWatch, DeployAttempt, DeployFreeze } from "../../catalogue/operations.ts";
import type { Substrate } from "../../../service.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { publishedAttempts } from "./deploy.ts";
import { Commit, Empty, F, HostUnitsReport, Iso, iso, latestReport, latestTransitions, Name, Reason, REPORT, warn } from "./shared.ts";

export const BAKE_SECONDS = 1800;
export const BAKE_MIN_SAMPLES = 5;
/** A unit report older than this says nothing about now. */
const UNIT_REPORT_FRESH_MS = 600_000;

/** `deploy-release.sh`'s SUBSTRATE_RELEASE_UNITS default. */
const RELEASE_UNITS = "substrate-mcp.service substrate-collector-grok.service substrate-collector-herdr.service substrate-collector-muse.service";

export type HostRestarts = (host: string) => Promise<number | null>;

/** The release units' restart count, read now; null for another host or where systemd does not answer. */
export async function localRestarts(host: string): Promise<number | null> {
	if (host !== hostname()) return null;
	const units = (process.env["SUBSTRATE_RELEASE_UNITS"]?.trim() || RELEASE_UNITS).split(/\s+/);
	try {
		const child = Bun.spawn(["systemctl", "show", "-p", "NRestarts", "--value", "--", ...units], { stdout: "pipe", stderr: "ignore", timeout: 5000 });
		const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
		return code === 0 ? out.split("\n").reduce((sum, line) => sum + Number(line), 0) : null;
	} catch {
		return null;
	}
}

export interface Sample extends BakeSample {
	/** Objectives, breakers and unit state were all read; only such a sample counts toward passing. */
	readonly complete: boolean;
}

export interface BakeData extends Omit<BakeWatch, "baseline" | "samples"> {
	readonly baseline: Sample;
	readonly host: string;
	readonly startedAt: string;
	readonly samples: readonly Sample[];
}

/** `until` marks the baseline: the ledger as of the deploy's start, and nothing read live that the new release could already have changed but its restart count. */
async function takeSample(context: ServerContext, hostRestarts: HostRestarts, host: string, fallbackRestarts: number, until?: string): Promise<Sample> {
	const breached: string[] = [];
	const breakers = new Set<string>();
	let complete = context.deps.config.sloNotify.enabled;
	let unitRestarts = fallbackRestarts;
	try {
		for (const [objective, { report }] of await latestTransitions(context.deps, until)) {
			if (report.state === "recovered") continue;
			if (objective.startsWith("breaker.")) breakers.add(objective.slice("breaker.".length));
			else breached.push(objective);
		}
		const live = await hostRestarts(host);
		if (live !== null) unitRestarts = live;
		else {
			const units = await latestReport(context.deps, REPORT.hostUnits, HostUnitsReport, (report) => report.host === host);
			if (units !== null && context.deps.now().getTime() - Date.parse(units.event.ts) <= UNIT_REPORT_FRESH_MS) unitRestarts = units.report.restarts;
			else complete = false;
		}
	} catch {
		complete = false;
	}
	if (until === undefined) {
		try {
			const health = await context.deps.substrate.health();
			for (const [plane, state] of Object.entries(health.planes)) if (state.breaker !== null && state.breaker.state !== "closed") breakers.add(plane);
		} catch {
			complete = false;
		}
	}
	return { at: until ?? iso(context), breachedObjectives: breached.sort(), openBreakers: [...breakers].sort(), unitRestarts, complete };
}

/** What `sample` shows that the baseline did not. */
const worse = (sample: Sample, baseline: Sample): string[] => [
	...sample.breachedObjectives.filter((objective) => !baseline.breachedObjectives.includes(objective)),
	...sample.openBreakers.filter((plane) => !baseline.openBreakers.includes(plane)).map((plane) => `breaker.${plane}`),
];

function regression(baseline: Sample, samples: readonly Sample[]): string | null {
	let previous: readonly string[] = [];
	for (const sample of samples) {
		if (baseline.complete && sample.unitRestarts > baseline.unitRestarts) return `unit restarts rose from ${baseline.unitRestarts} to ${sample.unitRestarts}`;
		const now = worse(sample, baseline);
		const held = now.find((condition) => previous.includes(condition));
		if (held !== undefined) return `${held} breached in two consecutive samples`;
		previous = now;
	}
	return null;
}

const BakeInput = z.strictObject({ attemptId: Name, host: Name, commit: Commit, startedAt: Iso });
type BakeInput = z.infer<typeof BakeInput>;

/**
 * Samples live in this process until the watch moves, since a watch never moves to itself; a restart loses them and the
 * watch then counts them as missing, which can only make it inconclusive, never passed.
 */
function bakeModule(hostRestarts: HostRestarts): FeatureModule {
	const sampled = new Map<string, Sample[]>();
	const samplesOf = (record: FeatureRecord<BakeData>): readonly Sample[] => sampled.get(record.key) ?? record.data.samples;
	const kept = ({ record }: { record: FeatureRecord<BakeData> }): BakeData => ({ ...record.data, samples: samplesOf(record) });
	const complete = (record: FeatureRecord<BakeData>): number => samplesOf(record).filter((sample) => sample.complete).length;
	const replaced = async (context: ServerContext & { record: FeatureRecord<BakeData> }): Promise<boolean> => {
		const { data } = context.record;
		const later = await publishedAttempts(context, data.host, ({ data: other }) => other.commit !== data.commit && other.startedAt > data.startedAt);
		return later.length > 0;
	};
	const passable = (context: ServerContext & { record: FeatureRecord<BakeData> }): string | null => {
		const { record } = context;
		if (context.deps.now().getTime() < Date.parse(record.data.endsAt)) return "the watch has not ended";
		if (!record.data.baseline.complete) return "the baseline could not be read in full";
		if (complete(record) < BAKE_MIN_SAMPLES) return `${complete(record)} of ${BAKE_MIN_SAMPLES} samples`;
		const last = samplesOf(record).at(-1);
		return last === undefined || worse(last, record.data.baseline).length > 0 ? "the latest sample is worse than the baseline" : null;
	};
	return feature<BakeData>({
		id: F.bake,
		read: "surface",
		create: creation<BakeData, BakeInput>({
			role: "server",
			input: BakeInput,
			key: (input) => input.attemptId,
			async data(context) {
				const { input } = context;
				const before = await takeSample(context, hostRestarts, input.host, 0, input.startedAt);
				return { ...input, baseline: before, samples: [], endsAt: iso(context, BAKE_SECONDS) };
			},
			event: "operations.bake.started",
		}),
		actions: {
			pass: action<BakeData, Empty>({ from: ["watching"], to: "passed", role: "server", input: Empty, event: "operations.bake.passed", guard: passable, data: kept }),
			regress: action<BakeData, Empty>({
				from: ["watching"],
				to: "regressed",
				role: "server",
				input: Empty,
				event: "operations.bake.regressed",
				guard: ({ record }) => (regression(record.data.baseline, samplesOf(record)) === null ? "no condition has held for two samples" : null),
				data: kept,
				effect: (context) =>
					warn(context, `release ${context.moved.data.commit} regressed: ${regression(context.moved.data.baseline, context.moved.data.samples)}`, { commit: context.moved.data.commit, attemptId: context.moved.data.attemptId, host: context.moved.data.host }),
			}),
			inconclusive: action<BakeData, Empty>({
				from: ["watching"],
				to: "inconclusive",
				role: "operator",
				input: Empty,
				async guard(context) {
					if (!context.actor.isServer || (await replaced(context))) return null;
					return context.deps.now().getTime() >= Date.parse(context.record.data.endsAt) && passable(context) !== null ? null : "the watch can still conclude";
				},
				data: kept,
			}),
			revert: action<BakeData, Empty>({
				from: ["regressed"],
				to: "reverted",
				role: "server",
				input: Empty,
				event: "operations.bake.reverted",
				async guard(context) {
					if (await replaced(context)) return null;
					const attempt = await context.features.get<DeployAttempt>(F.deploy, `${context.record.data.host}|${context.record.data.commit}|${context.record.data.attemptId}`);
					return attempt?.state === "reverted" ? null : "the host still runs the watched commit";
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			async run(context) {
				for await (const record of walkRecords<BakeData>(context, F.bake, { state: ["watching", "regressed"] })) {
					if (record.state === "regressed") {
						await context.features.act(F.bake, record.key, "revert", {});
						continue;
					}
					const samples = [...samplesOf(record), await takeSample(context, hostRestarts, record.data.host, record.data.baseline.unitRestarts)];
					sampled.set(record.key, samples);
					const ended = context.deps.now().getTime() >= Date.parse(record.data.endsAt);
					const next = regression(record.data.baseline, samples) !== null ? "regress" : ended ? "pass" : null;
					let moved = next !== null && (await context.features.act(F.bake, record.key, next, {})).ok;
					if (!moved) moved = (await context.features.act(F.bake, record.key, "inconclusive", {})).ok;
					if (moved) sampled.delete(record.key);
				}
			},
		},
	});
}

// --- 05 error budget freeze ---

export interface BudgetReading {
	readonly objective: string;
	readonly window: string;
	readonly total: number;
	readonly bad: number;
	readonly remaining: number;
	/** False below the evaluator's minimum sample count: nothing is judged from it. */
	readonly sufficient: boolean;
}

/** The evaluator's budgets. Absent on a server that does not serve them: no freeze is raised or lifted. */
type BudgetSource = Substrate & { readonly sloBudgets?: () => readonly BudgetReading[] };

const budgets = (context: ServerContext): readonly BudgetReading[] => (context.deps.substrate as BudgetSource).sloBudgets?.() ?? [];
const budgetOf = (context: ServerContext, data: Pick<DeployFreeze, "objective" | "window">): BudgetReading | null =>
	budgets(context).find((reading) => reading.objective === data.objective && reading.window === data.window && reading.sufficient) ?? null;
const exhausted = (context: ServerContext, data: Pick<DeployFreeze, "objective" | "window">): string | null => {
	const reading = budgetOf(context, data);
	return reading !== null && reading.remaining <= 0 ? null : "the evaluator does not report the budget exhausted";
};

export interface FreezeData extends DeployFreeze {
	readonly exemptedAt?: string;
}

const FreezeInput = z.strictObject({ objective: Name, window: Name });
type FreezeInput = z.infer<typeof FreezeInput>;

const frozen = (context: ServerContext, data: Pick<DeployFreeze, "objective" | "window">, prior?: DeployFreeze): FreezeData => {
	const reading = budgetOf(context, data);
	return { objective: data.objective, window: data.window, total: reading?.total ?? prior?.total ?? 0, bad: reading?.bad ?? prior?.bad ?? 0, remaining: reading?.remaining ?? prior?.remaining ?? 0, exemptTag: null, exemptReason: null };
};

function freezeModule(): FeatureModule {
	/** When each freeze's budget was first seen positive again; a restart waits the sustain period afresh. */
	const healthy = new Map<string, number>();
	const reraise = action<FreezeData, Empty>({
		from: ["lifted"],
		to: "active",
		role: "server",
		input: Empty,
		event: "operations.freeze.raised",
		guard: (context) => exhausted(context, context.record.data),
		data: (context) => frozen(context, context.record.data, context.record.data),
	});
	return feature<FreezeData>({
		id: F.freeze,
		read: "surface",
		create: creation<FreezeData, FreezeInput>({
			role: "server",
			input: FreezeInput,
			key: (input) => `${input.objective}|${input.window}`,
			guard: (context) => exhausted(context, context.input),
			data: (context) => frozen(context, context.input),
			event: "operations.freeze.raised",
		}),
		actions: {
			exempt: action<FreezeData, { tag: string; reason: string }>({
				from: ["active"],
				to: "exempted",
				role: "operator",
				input: z.strictObject({ tag: Name, reason: Reason }),
				event: "operations.freeze.exempted",
				data: (context) => ({ ...context.record.data, exemptTag: context.input.tag, exemptReason: context.input.reason, exemptedAt: iso(context) }),
			}),
			reactivate: action<FreezeData, Empty>({
				from: ["exempted"],
				to: "active",
				role: "server",
				input: Empty,
				event: "operations.freeze.raised",
				async guard(context) {
					const { data } = context.record;
					let used = false;
					for await (const attempt of walkRecords<DeployAttempt>(context, F.deploy, { state: "published" })) {
						if (attempt.data.tag === data.exemptTag && (data.exemptedAt === undefined || attempt.updatedAt >= data.exemptedAt)) used = true;
					}
					return used ? exhausted(context, data) : "no published deploy has used the exempt tag";
				},
				data: (context) => frozen(context, context.record.data, context.record.data),
			}),
			lift: action<FreezeData, Empty>({
				from: ["active", "exempted"],
				to: "lifted",
				role: "server",
				input: Empty,
				event: "operations.freeze.lifted",
				guard(context) {
					const since = healthy.get(context.record.key);
					const reading = budgetOf(context, context.record.data);
					if (reading === null || reading.remaining <= 0 || since === undefined) return "the budget has not recovered";
					return context.deps.now().getTime() - since >= context.deps.config.sloNotify.sustainS * 1000 ? null : "the budget has not stayed positive for the sustain period";
				},
				data: (context) => frozen(context, context.record.data, context.record.data),
			}),
			reraise,
		},
		queries: {
			check: query<{ tag: string }>({
				role: "surface",
				input: z.strictObject({ tag: Name }),
				async run(context) {
					const refusing: FreezeData[] = [];
					for await (const record of walkRecords<FreezeData>(context, F.freeze, { state: ["active", "exempted"] })) {
						if (record.state === "active" || record.data.exemptTag !== context.input.tag) refusing.push(record.data);
					}
					return { frozen: refusing.length > 0, objectives: refusing.map((data) => `${data.objective} (${data.window})`) };
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			async run(context) {
				for (const reading of budgets(context)) {
					if (!reading.sufficient) continue;
					const key = `${reading.objective}|${reading.window}`;
					const record = await context.features.get<FreezeData>(F.freeze, key);
					if (reading.remaining <= 0) {
						healthy.delete(key);
						if (record === null) await context.features.create(F.freeze, { objective: reading.objective, window: reading.window });
						else if (record.state === "lifted") await context.features.act(F.freeze, key, "reraise", {});
					} else {
						if (!healthy.has(key)) healthy.set(key, context.deps.now().getTime());
						if (record !== null && record.state !== "lifted") await context.features.act(F.freeze, key, "lift", {});
					}
				}
			},
		},
	});
}

export function bakeModules(hostRestarts: HostRestarts): readonly FeatureModule[] {
	return [bakeModule(hostRestarts), freezeModule()];
}
