/** CF-OPERATIONS-09 scheduled job freshness, 10 installed unit reconciliation, 11 scheduled HTIL overdue escalation. */
import { z } from "zod";
import type { HtilSweepEffect, HtilSweepRun, ScheduledJobContract, UnitFileDigest, UnitReconciliation } from "../../catalogue/operations.ts";
import { htilEventInput } from "../../../loop-htil-bus.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { DigestReport, Empty, F, hostJob, Iso, iso, latestReport, Name, Reason, REPORT, reports, secondsSince, UnitRunReport, warn } from "./shared.ts";

// --- 09 job freshness ---

export interface JobData extends ScheduledJobContract {
	readonly pausedReason?: string;
	/** Runs before an operator resumed the contract say nothing about it. */
	readonly resumedAt?: string;
}

interface Runs {
	readonly latest: UnitRunReport | null;
	readonly succeededAt: string | null;
}

async function runsOf(context: ServerContext, data: JobData): Promise<Runs> {
	let latest: UnitRunReport | null = null;
	let succeededAt = data.lastSucceededAt;
	for await (const { report } of reports(context.deps, REPORT.unitRun, UnitRunReport, data.resumedAt === undefined ? {} : { since: data.resumedAt })) {
		if (report.host !== data.host || report.timer !== data.timer) continue;
		if (latest === null || report.finishedAt > latest.finishedAt) latest = report;
		if (report.result === "success" && (succeededAt === null || report.finishedAt > succeededAt)) succeededAt = report.finishedAt;
	}
	return { latest, succeededAt };
}

const due = (context: ServerContext, data: JobData, succeededAt: string | null): boolean => succeededAt === null || secondsSince(context, succeededAt) > data.periodSeconds + data.graceSeconds;

const observed = (data: JobData, { latest, succeededAt }: Runs): JobData => ({
	...data,
	lastStartedAt: latest?.startedAt ?? data.lastStartedAt,
	lastSucceededAt: succeededAt,
	lastResult: latest?.result ?? data.lastResult,
});

const jobMove = (from: string[], to: string, event: string | null, guard: (context: ServerContext, data: JobData, runs: Runs) => string | null) =>
	action<JobData, Empty>({
		from,
		to,
		role: "server",
		input: Empty,
		...(event === null ? {} : { event }),
		async guard(context) {
			return guard(context, context.record.data, await runsOf(context, context.record.data));
		},
		async data(context) {
			return observed(context.record.data, await runsOf(context, context.record.data));
		},
	});

const succeeded = (context: ServerContext, data: JobData, runs: Runs): string | null =>
	runs.latest?.result === "success" && !due(context, data, runs.succeededAt) ? null : "no run succeeded within the period and grace";

const MOVES: Readonly<Record<string, readonly string[]>> = { unobserved: ["first_success", "fail"], fresh: ["fail", "lapse"], overdue: ["recover"], failing: ["recover"] };

async function ageContract(context: ServerContext, record: FeatureRecord<JobData>): Promise<void> {
	for (const name of MOVES[record.state] ?? []) if ((await context.features.act(F.job, record.key, name, {})).ok) return;
}

const JobInput = z.strictObject({ host: Name, timer: Name, periodSeconds: z.number().int().min(60).max(31_622_400), graceSeconds: z.number().int().min(0).max(2_678_400) });
type JobInput = z.infer<typeof JobInput>;

const job = feature<JobData>({
	id: F.job,
	read: "surface",
	create: creation<JobData, JobInput>({
		role: "surface",
		input: JobInput,
		key: (input) => `${input.host}|${input.timer}`,
		guard: ({ actor }) => (hostJob(actor) ? null : "only the doctor on the host registers a contract"),
		data: ({ input }) => ({ ...input, lastStartedAt: null, lastSucceededAt: null, lastResult: null }),
		event: "operations.job.registered",
	}),
	actions: {
		first_success: jobMove(["unobserved"], "fresh", null, succeeded),
		fail: jobMove(["unobserved", "fresh"], "failing", "operations.job.failing", (_context, _data, { latest }) => (latest !== null && latest.result !== "success" ? null : "the latest run did not fail")),
		lapse: jobMove(["fresh"], "overdue", "operations.job.overdue", (context, data, { succeededAt }) => (due(context, data, succeededAt) ? null : "the last success is within the period and grace")),
		recover: jobMove(["overdue", "failing"], "fresh", "operations.job.recovered", (context, data, runs) =>
			data.lastSucceededAt === null || (runs.succeededAt ?? "") > data.lastSucceededAt ? succeeded(context, data, runs) : "no newer successful run is reported",
		),
		pause: action<JobData, { reason: string }>({
			from: ["fresh", "overdue"],
			to: "paused",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			data: ({ record, input }) => ({ ...record.data, pausedReason: input.reason }),
		}),
		resume: action<JobData, Empty>({
			from: ["paused"],
			to: "unobserved",
			role: "operator",
			input: Empty,
			data(context) {
				const { pausedReason: _reason, ...data } = context.record.data;
				return { ...data, lastSucceededAt: null, resumedAt: iso(context) };
			},
		}),
	},
	queries: {
		summary: query<{ host: string }>({
			role: "surface",
			input: z.strictObject({ host: Name }),
			async run(context) {
				const summary: Record<string, string[]> = { unobserved: [], fresh: [], overdue: [], failing: [], paused: [] };
				for await (const record of walkRecords<JobData>(context, F.job, { keyPrefix: `${context.input.host}|` })) summary[record.state]?.push(record.data.timer);
				return summary;
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === REPORT.unitRun,
		async handle(event, context) {
			const parsed = UnitRunReport.safeParse(event.payload);
			if (!parsed.success || parsed.data.timer === undefined) return;
			const record = await context.features.get<JobData>(F.job, `${parsed.data.host}|${parsed.data.timer}`);
			if (record !== null) await ageContract(context, record);
		},
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for await (const record of walkRecords<JobData>(context, F.job, { state: ["unobserved", "fresh", "overdue", "failing"] })) await ageContract(context, record);
		},
	},
});

// --- 10 installed units ---

type Verdict = "matched" | "drifted" | "missing";

export function unitVerdict(files: readonly UnitFileDigest[]): Verdict {
	if (files.some((file) => file.releaseSha256 !== null && file.installedSha256 === null)) return "missing";
	return files.some((file) => file.releaseSha256 !== file.installedSha256) ? "drifted" : "matched";
}

const digestsKey = (files: readonly UnitFileDigest[]): string =>
	JSON.stringify(files.map((file) => [file.path, file.releaseSha256, file.installedSha256]).sort(([a], [b]) => String(a).localeCompare(String(b))));

/** The latest report whose unit directory could be read; an unreadable one leaves the last verdict standing. */
const latestDigests = (context: ServerContext, host: string, unit: string) => latestReport(context.deps, REPORT.unitDigests, DigestReport, (report) => report.readable && report.host === host && report.unit === unit);

const unitMove = (from: string[], to: string, event: string, guard: (report: DigestReport, record: FeatureRecord<UnitReconciliation>) => string | null) =>
	action<UnitReconciliation, Empty>({
		from,
		to,
		role: "server",
		input: Empty,
		event,
		async guard(context) {
			const found = await latestDigests(context, context.record.data.host, context.record.data.unit);
			return found === null ? "no digest report is readable" : guard(found.report, context.record);
		},
		async data(context) {
			const { data } = context.record;
			const found = await latestDigests(context, data.host, data.unit);
			return found === null ? data : { ...data, commit: found.report.commit, files: found.report.files, acceptedReason: null };
		},
	});

async function reconcile(context: ServerContext, host: string, unit: string): Promise<void> {
	const found = await latestDigests(context, host, unit);
	if (found === null) return;
	const key = `${host}|${unit}`;
	const record = await context.features.get<UnitReconciliation>(F.unit, key);
	if (record === null) {
		await context.features.create(F.unit, { host, unit });
		return;
	}
	const verdict = unitVerdict(found.report.files);
	// Any change to an accepted pair lapses the acceptance, a return to the release's files included.
	const name = record.state === "accepted" ? "drift" : verdict === "matched" ? "match" : verdict === "missing" ? "missing" : "drift";
	await context.features.act(F.unit, key, name, {});
}

const UnitInput = z.strictObject({ host: Name, unit: Name });
type UnitInput = z.infer<typeof UnitInput>;

const unit = feature<UnitReconciliation>({
	id: F.unit,
	read: "surface",
	create: creation<UnitReconciliation, UnitInput>({
		role: "server",
		input: UnitInput,
		key: (input) => `${input.host}|${input.unit}`,
		async guard(context) {
			return (await latestDigests(context, context.input.host, context.input.unit)) === null ? "no digest report is readable" : null;
		},
		async data(context) {
			const found = await latestDigests(context, context.input.host, context.input.unit);
			if (found === null) throw new Error("the digest report cannot be read");
			return { ...context.input, commit: found.report.commit, files: found.report.files, acceptedReason: null };
		},
		/** A record starts matched only for a moment; what differs moves it at once, and the sweep retries. */
		effect: (context) => reconcile(context, context.record.data.host, context.record.data.unit),
	}),
	actions: {
		drift: unitMove(["matched", "accepted"], "drifted", "operations.unit.drifted", (report, record) => {
			if (record.state === "accepted") return digestsKey(report.files) !== digestsKey(record.data.files) ? null : "the digests are the accepted pair";
			return unitVerdict(report.files) === "drifted" ? null : "no installed file differs";
		}),
		missing: unitMove(["matched"], "missing", "operations.unit.missing", (report) => (unitVerdict(report.files) === "missing" ? null : "every release unit file is installed")),
		match: unitMove(["missing", "drifted"], "matched", "operations.unit.matched", (report) => (unitVerdict(report.files) === "matched" ? null : "the installed digests differ from the release")),
		accept: action<UnitReconciliation, { reason: string }>({
			from: ["drifted", "missing"],
			to: "accepted",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			event: "operations.unit.accepted",
			async data(context) {
				const { data } = context.record;
				const found = await latestDigests(context, data.host, data.unit);
				return { ...data, ...(found === null ? {} : { commit: found.report.commit, files: found.report.files }), acceptedReason: context.input.reason };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === REPORT.unitDigests,
		async handle(event, context) {
			const parsed = DigestReport.safeParse(event.payload);
			if (parsed.success) await reconcile(context, parsed.data.host, parsed.data.unit);
		},
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for await (const record of walkRecords<UnitReconciliation>(context, F.unit)) await reconcile(context, record.data.host, record.data.unit);
		},
	},
});

// --- 11 HTIL escalation sweep ---

export const HTIL_INTERVAL_SECONDS = 900;
const HTIL_STALE_SECONDS = 300;
const HTIL_RETRY_SECONDS = 60;
/** The lock every escalating sweep of the bus holds, the manual tool's included. */
export const HTIL_SWEEP_LOCK = "operations-htil-sweep";

export interface HtilRunData extends HtilSweepRun {
	readonly effects: readonly HtilSweepEffect[];
}

async function sweepBus(context: ServerContext): Promise<HtilSweepEffect[]> {
	const bus = context.deps.substrate.index?.htilBus({
		emit: async (record) => {
			await context.deps.substrate.emit(htilEventInput("substrate", record), { writer: "server" });
		},
	});
	if (bus === undefined) throw new Error("the index is not configured, so the HTIL bus cannot be read");
	const swept = await context.lock(HTIL_SWEEP_LOCK, () => bus.sweepEscalating(context.deps.now().getTime()));
	return [
		...swept.escalated.map((row) => ({ questionId: row.question_id, severity: row.severity, effect: "escalated" as const })),
		...swept.expired.map((row) => ({ questionId: row.question_id, severity: row.severity, effect: "expired" as const })),
	];
}

const HtilInput = z.strictObject({ windowStart: Iso });
type HtilInput = z.infer<typeof HtilInput>;

function htilModule(): FeatureModule {
	const failures = new Map<string, string>();
	/** Claims the window and works it; a run another caller holds is left alone. */
	const run = async (context: ServerContext, key: string, claim: "start" | "retry"): Promise<void> => {
		const claimed = await context.features.act<HtilRunData>(F.htil, key, claim, {});
		if (!claimed.ok || claimed.replayed) return;
		const done = await context.features.act(F.htil, key, "complete", {});
		if (done.ok) return;
		failures.set(key, done.error);
		await context.features.act(F.htil, key, "fail", {});
		failures.delete(key);
	};
	const claimMove = (from: string[], guard: (context: ServerContext, record: FeatureRecord<HtilRunData>) => string | null) =>
		action<HtilRunData, Empty>({
			from,
			to: "sweeping",
			role: "operator",
			input: Empty,
			guard: (context) => guard(context, context.record),
			data: (context) => ({ ...context.record.data, startedAt: iso(context), failure: null }),
		});
	return feature<HtilRunData>({
		id: F.htil,
		read: "surface",
		create: creation<HtilRunData, HtilInput>({
			role: "operator",
			input: HtilInput,
			key: (input) => new Date(input.windowStart).toISOString(),
			guard: (context) => (context.deps.config.htil.escalation ? null : "SUBSTRATE_HTIL_ESCALATION is off"),
			data: (context) => ({ windowStart: new Date(context.input.windowStart).toISOString(), startedAt: iso(context), failure: null, effects: [] }),
			async effect(context) {
				if (!context.actor.isServer) await run(context, context.record.key, "start");
			},
		}),
		actions: {
			start: claimMove(["due"], (context, record) => (iso(context) >= record.data.windowStart ? null : "the window has not begun")),
			retry: claimMove(["failed"], (context, record) => (secondsSince(context, record.data.startedAt) >= HTIL_RETRY_SECONDS ? null : "the retry delay has not passed")),
			complete: action<HtilRunData, Empty>({
				from: ["sweeping"],
				to: "completed",
				role: "server",
				input: Empty,
				event: "operations.htil.swept",
				/** The work: a bus that cannot be read or written throws, so nothing is stored as done. */
				data: async (context) => ({ ...context.record.data, effects: await sweepBus(context) }),
				async effect(context) {
					const expired = context.moved.data.effects.filter((effect) => effect.effect === "expired");
					if (expired.length > 0) await warn(context, `htil sweep expired ${expired.length} question(s)`, { action: "operations.htil.expired", windowStart: context.moved.data.windowStart, questions: expired.map((effect) => effect.questionId).slice(0, 100) });
				},
			}),
			fail: action<HtilRunData, Empty>({
				from: ["sweeping"],
				to: "failed",
				role: "server",
				input: Empty,
				event: "operations.htil.failed",
				guard: ({ record }) => (failures.has(record.key) ? null : "the run has not failed"),
				data: ({ record }) => ({ ...record.data, failure: (failures.get(record.key) ?? "failed").slice(0, 400) }),
			}),
			stall: action<HtilRunData, Empty>({
				from: ["sweeping"],
				to: "due",
				role: "server",
				input: Empty,
				guard: (context) => (secondsSince(context, context.record.data.startedAt) > HTIL_STALE_SECONDS ? null : "the run is still live"),
			}),
			rearm: action<HtilRunData, Empty>({
				from: ["completed"],
				to: "due",
				role: "server",
				input: Empty,
				guard: (context) => (secondsSince(context, context.record.data.windowStart) >= HTIL_INTERVAL_SECONDS ? null : "the next interval has not begun"),
			}),
		},
		sweep: {
			everySeconds: 60,
			async run(context) {
				if (!context.deps.config.htil.escalation) return;
				for await (const record of walkRecords<HtilRunData>(context, F.htil, { state: "sweeping" })) await context.features.act(F.htil, record.key, "stall", {});
				const interval = HTIL_INTERVAL_SECONDS * 1000;
				const window = Math.floor(context.deps.now().getTime() / interval) * interval;
				const windowStart = new Date(window).toISOString();
				const previous = new Date(window - interval).toISOString();
				if ((await context.features.get(F.htil, previous))?.state === "completed") await context.features.act(F.htil, previous, "rearm", {});
				const made = await context.features.create<HtilRunData>(F.htil, { windowStart });
				if (!made.ok) return;
				const current = await context.features.get<HtilRunData>(F.htil, windowStart);
				if (current?.state === "due") await run(context, windowStart, "start");
				else if (current?.state === "failed") await run(context, windowStart, "retry");
			},
		},
	});
}

export function hostModules(): readonly FeatureModule[] {
	return [job, unit, htilModule()];
}
