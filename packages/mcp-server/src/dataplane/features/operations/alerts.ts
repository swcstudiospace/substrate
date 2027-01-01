/** CF-OPERATIONS-06 maintenance windows, 07 alert acknowledgement and escalation, 08 unit failure incidents. */
import { z } from "zod";
import type { AlertDelivery, MaintenanceWindow, OperationalAlert, UnitFailureIncident } from "../../catalogue/operations.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { Empty, F, Iso, iso, latestTransitions, Name, Reason, REPORT, reports, SloTransition, UnitRunReport } from "./shared.ts";

export const MAX_WINDOW_SECONDS = 86_400;
export const ESCALATE_AFTER_SECONDS = 900;
const WEBHOOK_TIMEOUT_MS = 5000;
/** Waits before the webhook's retries: one attempt, then at most this many more. */
const BACKOFF_MS = [1000, 4000] as const;

export interface DeliveryPorts {
	readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
	readonly sleep: (ms: number) => Promise<unknown>;
}

// --- 06 maintenance ---

/** Windows not yet over, by record key, as the last move or sweep saw them. */
const cached = new Map<string, MaintenanceWindow>();

const covers = (window: MaintenanceWindow, objective: string, at: string): boolean => window.startsAt <= at && at < window.endsAt && window.objectives.includes(objective);

/** What the SLO notifier asks before it posts: answered from the cache, so it still holds while the store is down. */
export function maintenanceHolds(objective: string, at: Date): boolean {
	const now = at.toISOString();
	for (const window of cached.values()) if (covers(window, objective, now)) return true;
	return false;
}

/** Whether a window held the breach of `objective` at `at`: the notifier sent nothing then. */
async function heldAt(context: ServerContext, objective: string, at: string): Promise<boolean> {
	for await (const record of walkRecords<MaintenanceWindow>(context, F.maintenance, { state: ["scheduled", "open", "closed"] })) if (covers(record.data, objective, at)) return true;
	return false;
}

/** The window that holds `objective` now, or null. Null also when the store cannot be read: the alert then goes out as usual. */
export async function maintenanceHold(context: ServerContext, objective: string): Promise<string | null> {
	const now = context.deps.now().toISOString();
	try {
		for await (const record of walkRecords<MaintenanceWindow>(context, F.maintenance, { state: ["scheduled", "open"] })) {
			if (covers(record.data, objective, now)) return record.key;
		}
	} catch {
		return null;
	}
	return null;
}

/** The breaches of listed objectives that the window holds, oldest first. */
async function heldBy(context: ServerContext, data: MaintenanceWindow): Promise<MaintenanceWindow["heldTransitions"]> {
	const held: { objective: string; state: string; at: string }[] = [];
	for await (const { event, report } of reports(context.deps, "slo.transition", SloTransition, { since: data.startsAt, until: data.endsAt })) {
		if (report.state !== "recovered" && data.objectives.includes(report.objective)) held.push({ objective: report.objective, state: report.state, at: event.ts });
	}
	return held.reverse();
}

const WindowInput = z.strictObject({
	host: Name,
	reason: z.string().min(1).max(120).regex(/^[^|]+$/),
	objectives: z.array(Name).min(1).max(32),
	startsAt: Iso,
	endsAt: Iso,
});
type WindowInput = z.infer<typeof WindowInput>;

const closeData = async (context: ServerContext & { record: FeatureRecord<MaintenanceWindow> }): Promise<MaintenanceWindow> => {
	const { data } = context.record;
	const now = iso(context);
	const [endsAt = now] = [now, data.endsAt].sort();
	const ended = { ...data, endsAt };
	return { ...ended, heldTransitions: await heldBy(context, ended) };
};

const maintenance = feature<MaintenanceWindow>({
	id: F.maintenance,
	read: "surface",
	create: creation<MaintenanceWindow, WindowInput>({
		role: "operator",
		input: WindowInput,
		key: (input) => `${input.host}|${new Date(input.startsAt).toISOString()}|${input.reason}`,
		guard(context) {
			const { input } = context;
			const seconds = (Date.parse(input.endsAt) - Date.parse(input.startsAt)) / 1000;
			if (seconds <= 0 || seconds > MAX_WINDOW_SECONDS) return `a window lasts at most ${MAX_WINDOW_SECONDS} seconds and ends after it starts`;
			return Date.parse(input.endsAt) > context.deps.now().getTime() ? null : "the window is already over";
		},
		data: ({ input }) => ({ ...input, startsAt: new Date(input.startsAt).toISOString(), endsAt: new Date(input.endsAt).toISOString(), heldTransitions: [] }),
		async effect(context) {
			cached.set(context.record.key, context.record.data);
		},
		event: "operations.maintenance.scheduled",
	}),
	actions: {
		open: action<MaintenanceWindow, Empty>({
			from: ["scheduled"],
			to: "open",
			role: "server",
			input: Empty,
			event: "operations.maintenance.opened",
			guard: (context) => (iso(context) >= context.record.data.startsAt ? null : "the window has not started"),
		}),
		cancel: action<MaintenanceWindow, Empty>({
			from: ["scheduled"],
			to: "cancelled",
			role: "operator",
			input: Empty,
			guard: (context) => (iso(context) < context.record.data.startsAt ? null : "the window has started; close it instead"),
			async effect(context) {
				cached.delete(context.record.key);
			},
		}),
		close: action<MaintenanceWindow, Empty>({
			from: ["open"],
			to: "closed",
			role: "operator",
			input: Empty,
			event: "operations.maintenance.closed",
			guard: (context) => (!context.actor.isServer || iso(context) >= context.record.data.endsAt ? null : "the window has not ended"),
			data: closeData,
			async effect(context) {
				cached.delete(context.record.key);
			},
		}),
	},
	queries: {
		held: query<{ key: string }>({
			role: "surface",
			input: z.strictObject({ key: z.string().min(1).max(256) }),
			async run(context) {
				const record = await context.features.get<MaintenanceWindow>(F.maintenance, context.input.key);
				if (record === null) return null;
				return { state: record.state, held: record.state === "closed" ? record.data.heldTransitions : await heldBy(context, record.data) };
			},
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			const live: [string, MaintenanceWindow][] = [];
			for await (const record of walkRecords<MaintenanceWindow>(context, F.maintenance, { state: ["scheduled", "open"] })) {
				live.push([record.key, record.data]);
				if (record.state === "scheduled" && !(await context.features.act(F.maintenance, record.key, "open", {})).ok) continue;
				await context.features.act(F.maintenance, record.key, "close", {});
			}
			// Replaced only after a full read: an unreadable store leaves the last view standing.
			cached.clear();
			const now = iso(context);
			for (const [key, data] of live) if (now < data.endsAt) cached.set(key, data);
		},
	},
});

// --- 07 alerts ---

export interface AlertData extends OperationalAlert {
	/** The ledger time of the breach; a recovery counts only when it is later. */
	readonly breachedAt: string;
}

async function postWebhook(context: ServerContext, ports: DeliveryPorts, data: Pick<AlertData, "objective" | "sourceEventId">, level: number): Promise<AlertDelivery[]> {
	const url = context.deps.config.sloNotify.webhookUrl;
	if (url === null) return [];
	const body = JSON.stringify({ action: "slo.transition", objective: data.objective, transitionId: data.sourceEventId, escalationLevel: level });
	const deliveries: AlertDelivery[] = [];
	for (let attempt = 0; ; attempt += 1) {
		let outcome: AlertDelivery["outcome"] = "failed";
		try {
			const response = await ports.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS) });
			if (response.ok) outcome = "sent";
		} catch {
			// The failed delivery below is the record.
		}
		deliveries.push({ target: "webhook", at: iso(context), outcome });
		const wait = BACKOFF_MS[attempt];
		if (outcome === "sent" || wait === undefined) return deliveries;
		await ports.sleep(wait);
	}
}

/** Files the alert as a question on the operator's queue. */
async function postInbox(context: ServerContext, data: Pick<AlertData, "objective" | "sourceEventId">): Promise<AlertDelivery> {
	let outcome: AlertDelivery["outcome"] = "failed";
	try {
		const bus = context.deps.substrate.index?.htilBus({});
		if (bus !== undefined) {
			await bus.ask({
				project: "substrate",
				graph_id: "operations",
				question_id: `alert-${data.sourceEventId}`,
				header: "Unacknowledged alert",
				question: `${data.objective} is still breached and nobody has acknowledged it`,
				severity: "high",
				blocking: false,
			});
			outcome = "sent";
		}
	} catch {
		// The failed delivery below is the record.
	}
	return { target: "inbox", at: iso(context), outcome };
}

const AlertInput = z.strictObject({ objective: Name, sourceEventId: Name });
type AlertInput = z.infer<typeof AlertInput>;

const alertLock = ({ record }: { record: FeatureRecord }): string => `operations-alert|${record.key}`;

/** The stored breach event, when it is believable and still the objective's latest word. */
async function breachOf(context: ServerContext, objective: string, eventId: string) {
	const found = (await latestTransitions(context.deps)).get(objective);
	return found !== undefined && found.event.id === eventId && found.report.state !== "recovered" ? found : null;
}

function alertModule(ports: DeliveryPorts): FeatureModule {
	/** Opens the alert of every objective that is breached now; creating an existing one replays. */
	const openBreached = async (context: ServerContext): Promise<void> => {
		for (const [objective, { event, report }] of await latestTransitions(context.deps)) {
			if (report.state !== "recovered") await context.features.create(F.alert, { objective, sourceEventId: event.id });
		}
	};
	const resolve = async (context: ServerContext, objective?: string): Promise<void> => {
		for await (const record of walkRecords<AlertData>(context, F.alert, { state: ["firing", "acknowledged", "escalated"], ...(objective === undefined ? {} : { keyPrefix: `${objective}|` }) })) {
			await context.features.act(F.alert, record.key, "resolve", {});
		}
	};
	return feature<AlertData>({
		id: F.alert,
		read: "surface",
		create: creation<AlertData, AlertInput>({
			role: "server",
			input: AlertInput,
			key: (input) => `${input.objective}|${input.sourceEventId}`,
			async guard(context) {
				if ((await breachOf(context, context.input.objective, context.input.sourceEventId)) === null) return "no current breach event of this objective has that id";
				const held = await maintenanceHold(context, context.input.objective);
				return held === null ? null : `held by maintenance window ${held}`;
			},
			async data(context) {
				const { input } = context;
				const breach = await breachOf(context, input.objective, input.sourceEventId);
				const breachedAt = breach?.event.ts ?? iso(context);
				return {
					...input,
					breachedAt,
					// The SLO notifier is the first sender; a breach a window held is the one it never sent.
					deliveries: (await heldAt(context, input.objective, breachedAt)) ? await postWebhook(context, ports, input, 0) : [],
					acknowledgedBy: null,
					escalationLevel: 0,
					nextEscalationAt: iso(context, ESCALATE_AFTER_SECONDS),
				};
			},
			event: "operations.alert.opened",
		}),
		actions: {
			acknowledge: action<AlertData, Empty>({
				from: ["firing", "escalated"],
				to: "acknowledged",
				role: "operator",
				input: Empty,
				event: "operations.alert.acknowledged",
				lock: alertLock,
				data: ({ record, actor }) => ({ ...record.data, acknowledgedBy: actor.surface, nextEscalationAt: null }),
			}),
			escalate: action<AlertData, Empty>({
				from: ["firing"],
				to: "escalated",
				role: "server",
				input: Empty,
				event: "operations.alert.escalated",
				lock: alertLock,
				guard(context) {
					const { nextEscalationAt } = context.record.data;
					return nextEscalationAt !== null && iso(context) >= nextEscalationAt ? null : "the escalation time has not passed";
				},
				async data(context) {
					const { data } = context.record;
					const level = data.escalationLevel + 1;
					const sent = await postWebhook(context, ports, data, level);
					// The inbox is the fallback for a receiver that never took the alert.
					if (![...data.deliveries, ...sent].some((delivery) => delivery.outcome === "sent")) sent.push(await postInbox(context, data));
					return { ...data, deliveries: [...data.deliveries, ...sent], escalationLevel: level, nextEscalationAt: null };
				},
			}),
			resolve: action<AlertData, Empty>({
				from: ["firing", "acknowledged", "escalated"],
				to: "resolved",
				role: "server",
				input: Empty,
				event: "operations.alert.resolved",
				lock: alertLock,
				async guard(context) {
					const { data } = context.record;
					for await (const { event, report } of reports(context.deps, "slo.transition", SloTransition, { since: data.breachedAt })) {
						if (report.objective === data.objective && report.state === "recovered" && event.id !== data.sourceEventId) return null;
					}
					return "no recovery of the objective is on the ledger";
				},
				data: ({ record }) => ({ ...record.data, nextEscalationAt: null }),
			}),
		},
		observe: {
			wants: (event) => event.payload["action"] === "slo.transition",
			async handle(event, context) {
				const parsed = SloTransition.safeParse(event.payload);
				if (!parsed.success) return;
				if (parsed.data.state === "recovered") await resolve(context, parsed.data.objective);
				else await context.features.create(F.alert, { objective: parsed.data.objective, sourceEventId: event.id });
			},
		},
		sweep: {
			everySeconds: 30,
			async run(context) {
				await openBreached(context);
				await resolve(context);
				for await (const record of walkRecords<AlertData>(context, F.alert, { state: "firing" })) await context.features.act(F.alert, record.key, "escalate", {});
			},
		},
	});
}

// --- 08 unit incidents ---

export interface IncidentData extends UnitFailureIncident {
	readonly lastFailureAt: string;
}

/** An alert names no host unless the job adds one; substrate's own host is then meant. */
const AlertReport = z.object({ host: Name.default("local"), unit: Name, result: z.string().min(1).max(64) });

interface UnitHistory {
	readonly failures: { id: string; result: string; at: string; alert: boolean }[];
	readonly successes: string[];
}

/** Walks of the ledger answer the same history within this window, keyed per substrate. */
const HISTORY_TTL_MS = 30_000;
const HISTORY_MAX_ENTRIES = 256;
const historyCache = new WeakMap<object, Map<string, { at: number; value: UnitHistory }>>();

/** What the ledger holds about one unit: alert events and job reports. */
async function unitHistory(context: ServerContext, host: string, unit: string): Promise<UnitHistory> {
	const key = `${host}|${unit}`;
	const now = context.deps.now().getTime();
	let entries = historyCache.get(context.deps.substrate);
	if (entries === undefined) {
		entries = new Map();
		historyCache.set(context.deps.substrate, entries);
	}
	const cached = entries.get(key);
	if (cached !== undefined && now >= cached.at && now - cached.at < HISTORY_TTL_MS) return cached.value;
	const failures: UnitHistory["failures"] = [];
	const successes: string[] = [];
	for await (const { event, report } of reports(context.deps, "alert", AlertReport)) {
		if (report.host === host && report.unit === unit) failures.push({ id: event.id, result: report.result, at: event.ts, alert: true });
	}
	for await (const { event, report } of reports(context.deps, REPORT.unitRun, UnitRunReport)) {
		if (report.host !== host || report.unit !== unit) continue;
		if (report.result === "success") successes.push(report.finishedAt);
		else failures.push({ id: event.id, result: report.result, at: event.ts, alert: false });
	}
	failures.sort((a, b) => b.at.localeCompare(a.at));
	const value = { failures, successes };
	if (!entries.has(key) && entries.size >= HISTORY_MAX_ENTRIES) {
		const oldest = entries.keys().next().value;
		if (oldest !== undefined) entries.delete(oldest);
	}
	entries.set(key, { at: now, value });
	return value;
}

function incidentData(host: string, unit: string, history: UnitHistory, resolution: string | null): IncidentData | null {
	const latest = history.failures[0];
	if (latest === undefined) return null;
	// The doctor reports the same failure an alert already counted; its reports count only when no alert could post.
	const alerts = history.failures.filter((failure) => failure.alert);
	const counted = alerts.length > 0 ? alerts : history.failures;
	return { host, unit, result: latest.result, occurrences: counted.length, alertEventIds: counted.slice(0, 50).map((failure) => failure.id), resolution, lastFailureAt: latest.at };
}

const successesAfter = (history: UnitHistory, at: string): number => new Set(history.successes.filter((finished) => finished > at)).size;

const IncidentInput = z.strictObject({ host: Name, unit: Name });
type IncidentInput = z.infer<typeof IncidentInput>;

const incidentMove = (from: string[], to: string, event: string, guard: (history: UnitHistory, data: IncidentData, state: string) => string | null) =>
	action<IncidentData, Empty>({
		from,
		to,
		role: "server",
		input: Empty,
		event,
		async guard(context) {
			const { data, state } = context.record;
			return guard(await unitHistory(context, data.host, data.unit), data, state);
		},
		async data(context) {
			const { data } = context.record;
			return incidentData(data.host, data.unit, await unitHistory(context, data.host, data.unit), to === "open" ? null : data.resolution) ?? data;
		},
	});

async function followUnit(context: ServerContext, host: string, unit: string): Promise<void> {
	const key = `${host}|${unit}`;
	const record = await context.features.get<IncidentData>(F.incident, key);
	if (record === null) {
		if ((await unitHistory(context, host, unit)).failures.length > 0) await context.features.create(F.incident, { host, unit });
		return;
	}
	if (record.state !== "open" && (await context.features.act(F.incident, key, "reopen", {})).ok) return;
	if (record.state === "open") await context.features.act(F.incident, key, "recovering", {});
	await context.features.act(F.incident, key, "resolve", {});
}

const incident = feature<IncidentData>({
	id: F.incident,
	read: "surface",
	create: creation<IncidentData, IncidentInput>({
		role: "server",
		input: IncidentInput,
		key: (input) => `${input.host}|${input.unit}`,
		async guard(context) {
			return (await unitHistory(context, context.input.host, context.input.unit)).failures.length > 0 ? null : "no failure of this unit is on the ledger";
		},
		async data(context) {
			const { host, unit } = context.input;
			const data = incidentData(host, unit, await unitHistory(context, host, unit), null);
			if (data === null) throw new Error("the failure left the ledger while the incident was opened");
			return data;
		},
		event: "operations.incident.opened",
	}),
	actions: {
		recovering: incidentMove(["open"], "recovering", "operations.incident.recovering", (history, data) =>
			successesAfter(history, history.failures[0]?.at ?? data.lastFailureAt) > 0 ? null : "the unit has not succeeded since the last alert",
		),
		resolve: incidentMove(["recovering"], "resolved", "operations.incident.resolved", (history, data) =>
			successesAfter(history, history.failures[0]?.at ?? data.lastFailureAt) > 1 ? null : "a second successful run has not been observed",
		),
		reopen: incidentMove(["recovering", "resolved", "accepted"], "open", "operations.incident.opened", (history, data, state) => {
			const latest = history.failures[0];
			if (latest === undefined || latest.at <= data.lastFailureAt) return "no new failure has arrived";
			return state === "accepted" && latest.result === data.result ? "the accepted failure repeated with the same result" : null;
		}),
		accept: action<IncidentData, { resolution: string }>({
			from: ["open"],
			to: "accepted",
			role: "operator",
			input: z.strictObject({ resolution: Reason }),
			async data(context) {
				const { data } = context.record;
				return incidentData(data.host, data.unit, await unitHistory(context, data.host, data.unit), context.input.resolution) ?? { ...data, resolution: context.input.resolution };
			},
		}),
	},
	queries: {
		/** Occurrences as the ledger has them now: repeats of an open incident move nothing. */
		incident: query<IncidentInput>({
			role: "surface",
			input: IncidentInput,
			async run(context) {
				const { host, unit } = context.input;
				const record = await context.features.get<IncidentData>(F.incident, `${host}|${unit}`);
				if (record === null) return null;
				const live = incidentData(host, unit, await unitHistory(context, host, unit), record.data.resolution) ?? record.data;
				return { state: record.state, ...live };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === "alert" || event.payload["action"] === REPORT.unitRun,
		async handle(event, context) {
			const parsed = AlertReport.safeParse(event.payload);
			if (parsed.success) await followUnit(context, parsed.data.host, parsed.data.unit);
		},
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for await (const record of walkRecords<IncidentData>(context, F.incident)) await followUnit(context, record.data.host, record.data.unit);
		},
	},
});

export function alertModules(ports: DeliveryPorts): readonly FeatureModule[] {
	return [maintenance, alertModule(ports), incident];
}
