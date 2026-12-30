/**
 * CF-CORE-13 operator live window scheduling. A trusted runner reports on the ledger, naming the window by its key:
 * `{ action: "window.precondition", window, precondition, outcome: "verified" }` and
 * `{ action: "window.step", window, step, outcome: "started" | "passed" | "failed" }`.
 */
import { z } from "zod";
import type { IsoTime, LiveWindow } from "../../catalogue/core.ts";
import { action, creation, feature, query, trustedRunner, writerOf, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import type { SubstrateEvent } from "../../../types.ts";
import { addSeconds, allLedger, allRecords, Empty, field, Id, isoAt, LEDGER_DOWN, past, Text } from "./shared.ts";

const WINDOW = "CF-CORE-13";
const STEP_ACTION = "window.step";
const PRECONDITION_ACTION = "window.precondition";

export interface WindowData extends Pick<LiveWindow, "phase" | "steps" | "rollback"> {
	readonly ordinal: number;
	readonly services: readonly string[];
	readonly preconditions: readonly string[];
	readonly startsAt?: IsoTime;
	readonly endsAt?: IsoTime;
	readonly approver?: string;
	readonly approvedAt?: IsoTime;
}

const WindowInput = z.strictObject({
	phase: Id,
	ordinal: z.number().int().min(1).max(1000),
	services: z.array(Id).min(1).max(16),
	steps: z.array(Id).min(1).max(32),
	preconditions: z.array(Id).min(1).max(16),
	rollback: Text,
});
type WindowInput = z.infer<typeof WindowInput>;

const Schedule = z.strictObject({ startsAt: z.string().datetime(), minutes: z.number().int().min(5).max(24 * 60) });
type Schedule = z.infer<typeof Schedule>;

export type StepStatus = "pending" | "check-effect" | "passed" | "failed";

/** The runner's reports of one action since the window was approved, newest first; anyone else's words are dropped. */
async function reports(context: ServerContext, action: string, data: WindowData): Promise<SubstrateEvent[] | null> {
	const events = await allLedger(context, { action, ...(data.approvedAt === undefined ? {} : { since: data.approvedAt }) });
	return events?.filter((event) => trustedRunner(context.deps.config, writerOf(event))) ?? null;
}

/** Each step's status from the runner's reports; a step started without a result may or may not have had its effect. */
async function stepStatuses(context: ServerContext, key: string, data: WindowData): Promise<Map<string, StepStatus> | null> {
	const events = await reports(context, STEP_ACTION, data);
	if (events === null) return null;
	const statuses = new Map<string, StepStatus>(data.steps.map((step) => [step, "pending"]));
	for (const event of events.toReversed()) {
		const step = field(event, "step");
		const outcome = field(event, "outcome");
		if (field(event, "window") !== key || step === null || !statuses.has(step)) continue;
		statuses.set(step, outcome === "passed" ? "passed" : outcome === "failed" ? "failed" : "check-effect");
	}
	return statuses;
}

async function unverified(context: ServerContext, record: FeatureRecord<WindowData>): Promise<string[] | null> {
	const events = await reports(context, PRECONDITION_ACTION, record.data);
	if (events === null) return null;
	const verified = new Set(events.filter((event) => field(event, "window") === record.key && field(event, "outcome") === "verified").map((event) => field(event, "precondition")));
	return record.data.preconditions.filter((name) => !verified.has(name));
}

const live = feature<WindowData>({
	id: WINDOW,
	read: "surface",
	create: creation<WindowData, WindowInput>({
		role: "surface",
		input: WindowInput,
		key: (input) => `${input.phase}|${input.ordinal}`,
		data: ({ input }) => input,
	}),
	actions: {
		approve: action<WindowData, Schedule>({
			from: ["requested"],
			to: "scheduled",
			role: "operator",
			input: Schedule,
			event: "core.window.approved",
			// Held to the swap: two approvals of one service must see each other.
			lock: () => "core-window",
			async guard(context) {
				const start = Date.parse(context.input.startsAt);
				const end = start + context.input.minutes * 60_000;
				if (end <= context.deps.now().getTime()) return "the window would already be over";
				const booked = await allRecords<WindowData>(context, WINDOW, { state: ["scheduled", "running"] });
				const clash = booked.find(
					(other) =>
						other.data.services.some((service) => context.record.data.services.includes(service)) && Date.parse(other.data.startsAt ?? "") < end && start < Date.parse(other.data.endsAt ?? ""),
				);
				return clash === undefined ? null : `window ${clash.key} already touches one of these services at that time`;
			},
			data(context) {
				const startsAt = new Date(context.input.startsAt);
				return { ...context.record.data, startsAt: isoAt(startsAt), endsAt: addSeconds(startsAt, context.input.minutes * 60), approver: context.actor.surface, approvedAt: isoAt(context.deps.now()) };
			},
		}),
		start: action<WindowData, Record<string, never>>({
			from: ["scheduled"],
			to: "running",
			role: "operator",
			input: Empty,
			async guard(context) {
				const { data } = context.record;
				if (data.startsAt === undefined || data.endsAt === undefined || !past(context, data.startsAt) || past(context, data.endsAt)) return "it is not inside the approved window";
				const missing = await unverified(context, context.record);
				if (missing === null) return LEDGER_DOWN;
				return missing.length === 0 ? null : `preconditions not verified: ${missing.join(", ")}`;
			},
		}),
		pass: action<WindowData, Record<string, never>>({
			from: ["running"],
			to: "passed",
			role: "operator",
			input: Empty,
			event: "core.window.closed",
			async guard(context) {
				const statuses = await stepStatuses(context, context.record.key, context.record.data);
				if (statuses === null) return LEDGER_DOWN;
				const open = [...statuses].filter(([, status]) => status !== "passed").map(([step]) => step);
				return open.length === 0 ? null : `steps without evidence: ${open.join(", ")}`;
			},
		}),
		"roll-back": action<WindowData, Record<string, never>>({
			from: ["running"],
			to: "rolled_back",
			role: "operator",
			input: Empty,
			event: "core.window.closed",
			async guard(context) {
				const statuses = await stepStatuses(context, context.record.key, context.record.data);
				if (statuses === null) return LEDGER_DOWN;
				return [...statuses.values()].includes("failed") ? null : "no step has failed";
			},
		}),
		lapse: action<WindowData, Record<string, never>>({
			from: ["scheduled"],
			to: "lapsed",
			role: "server",
			input: Empty,
			guard: (context) => (context.record.data.endsAt !== undefined && past(context, context.record.data.endsAt) ? null : "the window has not closed"),
		}),
		renew: action<WindowData, Record<string, never>>({
			from: ["lapsed"],
			to: "requested",
			role: "owner",
			input: Empty,
			data({ record }) {
				const { startsAt: _s, endsAt: _e, approver: _a, approvedAt: _t, ...rest } = record.data;
				return rest;
			},
		}),
	},
	queries: {
		resume: query<{ phase: string; ordinal: number }>({
			role: "surface",
			input: z.strictObject({ phase: Id, ordinal: z.number().int().min(1) }),
			async run(context) {
				const record = await context.features.get<WindowData>(WINDOW, `${context.input.phase}|${context.input.ordinal}`);
				if (record === null) return null;
				const statuses = await stepStatuses(context, record.key, record.data);
				return { state: record.state, steps: statuses === null ? null : Object.fromEntries(statuses), rollback: record.data.rollback };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === STEP_ACTION,
		async handle(event, context) {
			const key = field(event, "window");
			if (key === null || !trustedRunner(context.deps.config, writerOf(event))) return;
			const record = await context.features.get<WindowData>(WINDOW, key);
			if (record?.state !== "running") return;
			await context.features.act(WINDOW, key, field(event, "outcome") === "failed" ? "roll-back" : "pass", {});
		},
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await allRecords<WindowData>(context, WINDOW, { state: "scheduled" })) await context.features.act(WINDOW, record.key, "lapse", {});
		},
	},
});

export const windowModules: readonly FeatureModule[] = [live];
