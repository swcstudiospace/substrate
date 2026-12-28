/** CF-EVENTS-05 and 08: the stream's limits against declared policy, and each consumer's lag against its budget. */
import { z } from "zod";
import { EVENT_SUBJECT_PREFIX } from "../../../event-outbox.ts";
import { resolveSubject } from "../../../fabric/subjects.ts";
import type { EventBackpressure, EventLagBudget, EventPolicyDrift, EventStreamPolicy } from "../../catalogue/events.ts";
import { action, type ActionContext, creation, feature, type FeatureApi, type FeatureModule, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { BrokerSource, StreamState } from "./broker.ts";
import { consumerName, digest, messageOf, NONE, subjectMatches } from "./util.ts";

export const POLICY = "CF-EVENTS-05";
export const LAG = "CF-EVENTS-08";
/** How long lag must persist before optional traffic is shed. */
export const LAG_PERSIST_MS = 120_000;

const policyInput = z.object({
	stream: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
	subjects: z.array(z.string().min(1).max(200)).min(1).max(20),
	maxAgeSeconds: z.number().int().min(0),
	duplicateWindowSeconds: z.number().int().min(0),
	maxBytes: z.number().int().min(-1),
	/** The longest a consumer is allowed to be away; lag budgets count too. */
	outageBudgetSeconds: z.number().int().min(0).default(0),
});
type PolicyInput = z.infer<typeof policyInput>;

export interface PolicyData {
	readonly policy: EventStreamPolicy;
	readonly outageBudgetSeconds: number;
	readonly drift: readonly EventPolicyDrift[];
	readonly checkedAt: string | null;
}

async function longestOutage(context: ServerContext, declared: number): Promise<number> {
	const budgets = await Array.fromAsync(walkRecords<LagData>(context, LAG));
	return budgets.reduce((longest, record) => Math.max(longest, record.data.budget.maxAgeSeconds), declared);
}

export function policyDrift(policy: EventStreamPolicy, outageSeconds: number, actual: StreamState): EventPolicyDrift[] {
	const drift: EventPolicyDrift[] = [];
	const differs = (field: string, expected: string, found: string, severity: EventPolicyDrift["severity"]): void => {
		drift.push({ stream: policy.stream, field, expected, actual: found, severity });
	};
	const subjects = [...actual.subjects].sort().join(",");
	const wanted = [...policy.subjects].sort().join(",");
	if (subjects !== wanted) differs("subjects", wanted, subjects, policy.subjects.every((subject) => actual.subjects.includes(subject)) ? "info" : "data_loss_risk");
	// Zero age and -1 bytes mean unlimited, which can never lose data.
	if (actual.maxAgeSeconds !== policy.maxAgeSeconds) {
		differs("maxAgeSeconds", String(policy.maxAgeSeconds), String(actual.maxAgeSeconds), actual.maxAgeSeconds !== 0 && (policy.maxAgeSeconds === 0 || actual.maxAgeSeconds < policy.maxAgeSeconds) ? "data_loss_risk" : "info");
	}
	if (actual.duplicateWindowSeconds !== policy.duplicateWindowSeconds) differs("duplicateWindowSeconds", String(policy.duplicateWindowSeconds), String(actual.duplicateWindowSeconds), "info");
	if (actual.maxBytes !== policy.maxBytes) {
		differs("maxBytes", String(policy.maxBytes), String(actual.maxBytes), actual.maxBytes !== -1 && (policy.maxBytes === -1 || actual.maxBytes < policy.maxBytes) ? "data_loss_risk" : "info");
	}
	if (actual.maxAgeSeconds !== 0 && actual.maxAgeSeconds < outageSeconds) differs("retention", `at least ${outageSeconds}s, the longest consumer outage budget`, `${actual.maxAgeSeconds}s`, "data_loss_risk");
	return drift;
}

export function policyModule(broker: BrokerSource): FeatureModule {
	const audit = async (context: ServerContext, data: PolicyData): Promise<EventPolicyDrift[]> =>
		policyDrift(data.policy, await longestOutage(context, data.outageBudgetSeconds), await (await broker(context.deps)).streamState(data.policy.stream));

	const compare = async (context: ActionContext<PolicyData, unknown>, compliant: boolean): Promise<string | null> => {
		try {
			const drift = await audit(context, context.record.data);
			if (compliant) return drift.length === 0 ? null : `the stream differs: ${drift.map((entry) => entry.field).join(", ")}`;
			return drift.length > 0 ? null : "the stream matches the policy";
		} catch (cause) {
			return `the broker did not answer: ${messageOf(cause)}`;
		}
	};

	const measured = async (context: ActionContext<PolicyData, unknown>): Promise<PolicyData> => ({
		...context.record.data,
		drift: await audit(context, context.record.data),
		checkedAt: context.deps.now().toISOString(),
	});

	return feature<PolicyData>({
		id: POLICY,
		create: creation<PolicyData, PolicyInput>({
			role: "operator",
			input: policyInput,
			key: (input) => `${input.stream}:${digest([[...input.subjects].sort(), input.maxAgeSeconds, input.duplicateWindowSeconds, input.maxBytes, input.outageBudgetSeconds])}`,
			data: ({ input }) => {
				const { outageBudgetSeconds, ...policy } = input;
				return { policy, outageBudgetSeconds, drift: [], checkedAt: null };
			},
		}),
		actions: {
			pass: action<PolicyData, unknown>({ from: ["unchecked"], to: "compliant", role: "surface", input: NONE, guard: (context) => compare(context, true), data: measured }),
			flag: action<PolicyData, unknown>({ from: ["unchecked"], to: "drifted", role: "surface", input: NONE, guard: (context) => compare(context, false), data: measured, event: "events.policy.drifted" }),
			corrected: action<PolicyData, unknown>({ from: ["drifted"], to: "compliant", role: "surface", input: NONE, guard: (context) => compare(context, true), data: measured }),
			lost: action<PolicyData, unknown>({
				from: ["compliant"],
				to: "unreachable",
				role: "server",
				input: NONE,
				guard: async (context) => {
					try {
						await (await broker(context.deps)).streamState(context.record.data.policy.stream);
						return "the broker answers";
					} catch {
						return null;
					}
				},
				data: ({ record, deps }) => ({ ...record.data, checkedAt: deps.now().toISOString() }),
			}),
			regained: action<PolicyData, unknown>({
				from: ["unreachable"],
				to: "unchecked",
				role: "server",
				input: NONE,
				guard: async (context) => {
					try {
						await (await broker(context.deps)).streamState(context.record.data.policy.stream);
						return null;
					} catch (cause) {
						return `the broker did not answer: ${messageOf(cause)}`;
					}
				},
			}),
		},
		queries: {
			/** The live comparison; a broker that does not answer is `unreachable`, never compliant. */
			audit: query<{ key: string }>({
				role: "surface",
				input: z.object({ key: z.string().min(1).max(256) }),
				run: async (context) => {
					const record = await context.features.get<PolicyData>(POLICY, context.input.key);
					if (record === null) return { result: "unknown-policy" };
					try {
						const drift = await audit(context, record.data);
						return { result: drift.length === 0 ? "compliant" : "drifted", drift };
					} catch {
						return { result: "unreachable" };
					}
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for await (const record of walkRecords<PolicyData>(context, POLICY)) {
					const moves = { unchecked: ["pass", "flag"], drifted: ["corrected"], compliant: ["lost"], unreachable: ["regained"] }[record.state as "unchecked" | "drifted" | "compliant" | "unreachable"];
					for (const move of moves) if ((await context.features.act(POLICY, record.key, move)).ok) break;
				}
			},
		},
	});
}

const budgetInput = z.object({
	consumer: consumerName,
	maxPending: z.number().int().min(0),
	maxAgeSeconds: z.number().int().min(1),
	priority: z.enum(["essential", "optional"]),
	windowStart: z.iso.datetime(),
	holdSeconds: z.number().int().min(0).max(86_400).default(300),
	/** While shedding, one optional message in this many is let through. */
	sampleEvery: z.number().int().min(2).max(10_000).default(10),
});
type BudgetInput = z.infer<typeof budgetInput>;

interface Lag {
	readonly pending: number;
	readonly oldestSeconds: number;
}

export interface LagData {
	readonly budget: EventLagBudget;
	readonly windowStart: string;
	readonly holdSeconds: number;
	readonly sampleEvery: number;
	readonly backpressure: EventBackpressure | null;
	/** When the current state was entered. */
	readonly since: string;
}

async function lagOf(broker: BrokerSource, context: ServerContext, consumer: string): Promise<Lag | null> {
	try {
		const port = await broker(context.deps);
		const state = await port.consumer(consumer);
		if (state === null) return null;
		const pending = state.pending + state.ackPending;
		const oldest = pending === 0 ? null : await port.message(state.ackFloorSeq + 1, state.filterSubjects[0]);
		return { pending, oldestSeconds: oldest === null ? 0 : Math.max(0, Math.floor((context.deps.now().getTime() - Date.parse(oldest.at)) / 1000)) };
	} catch {
		return null;
	}
}

function over(budget: EventLagBudget, lag: Lag): boolean {
	return lag.pending > budget.maxPending || lag.oldestSeconds > budget.maxAgeSeconds;
}

export interface LagAdmission {
	/** Whether a message for `consumer` should be produced now. Ledger events and state-of-record subjects always are. */
	admit(features: FeatureApi, consumer: string, subject: string): Promise<boolean>;
	/**
	 * The same decision for a producer that knows only its subject and cannot wait (the outbox relay's gate, the recall
	 * prefetcher): sampled while a shedding consumer's filter takes the subject, as of the last lag pass.
	 */
	admitSubject(subject: string): boolean;
	/** Replaces what {@link admitSubject} judges against; the lag pass calls it. */
	shedding(consumers: readonly SheddingConsumer[]): void;
	/** Optional messages held back per consumer since this process started. */
	counts(): Readonly<Record<string, number>>;
}

export interface SheddingConsumer {
	readonly consumer: string;
	/** Empty means every subject of the stream. */
	readonly filterSubjects: readonly string[];
	readonly sampleEvery: number;
}

const neverShed = (subject: string): boolean => subject.startsWith(EVENT_SUBJECT_PREFIX) || resolveSubject(subject)?.class === "authoritative";

export function lagAdmission(): LagAdmission {
	const seen = new Map<string, number>();
	const shed = new Map<string, number>();
	let lagging: readonly SheddingConsumer[] = [];
	const sample = (consumer: string, sampleEvery: number): boolean => {
		const position = seen.get(consumer) ?? 0;
		seen.set(consumer, position + 1);
		if (position % sampleEvery === 0) return true;
		shed.set(consumer, (shed.get(consumer) ?? 0) + 1);
		return false;
	};
	return {
		admitSubject(subject) {
			if (lagging.length === 0 || neverShed(subject)) return true;
			const behind = lagging.find(({ filterSubjects }) => filterSubjects.length === 0 || filterSubjects.some((filter) => subjectMatches(filter, subject)));
			return behind === undefined || sample(behind.consumer, behind.sampleEvery);
		},
		shedding(consumers) {
			lagging = consumers;
		},
		async admit(features, consumer, subject) {
			if (neverShed(subject)) return true;
			let records: Awaited<ReturnType<typeof features.list<LagData>>>;
			try {
				records = await features.list<LagData>(LAG, { keyPrefix: `${consumer}:`, state: "shedding", limit: 1 });
			} catch {
				// Without lag data nothing is shed.
				return true;
			}
			const record = records[0];
			return record === undefined || sample(consumer, record.data.sampleEvery);
		},
		counts: () => Object.fromEntries(shed),
	};
}

export function lagModule(broker: BrokerSource, admission: LagAdmission): FeatureModule {
	/** The last time each record was seen over budget, so the hold period is continuous. */
	const breaches = new Map<string, number>();

	const judge = async (context: ActionContext<LagData, unknown>, lagging: boolean): Promise<string | null> => {
		const lag = await lagOf(broker, context, context.record.data.budget.consumer);
		if (lag === null) return "there is no lag data";
		if (over(context.record.data.budget, lag) === lagging) return null;
		return lagging ? "the consumer is within budget" : "the consumer is still over budget";
	};

	const entered = async (context: ActionContext<LagData, unknown>): Promise<LagData> => {
		const { data } = context.record;
		const lag = await lagOf(broker, context, data.budget.consumer);
		const backpressure = lag === null ? data.backpressure : { consumer: data.budget.consumer, ...lag, shed: data.budget.priority === "optional" ? [data.budget.consumer] : [] };
		return { ...data, backpressure, since: context.deps.now().toISOString() };
	};

	return feature<LagData>({
		id: LAG,
		create: creation<LagData, BudgetInput>({
			role: "operator",
			input: budgetInput,
			key: (input) => `${input.consumer}:${input.windowStart}`,
			data: ({ input, deps }) => {
				const { windowStart, holdSeconds, sampleEvery, ...budget } = input;
				return { budget, windowStart, holdSeconds, sampleEvery, backpressure: null, since: deps.now().toISOString() };
			},
		}),
		actions: {
			lag: action<LagData, unknown>({ from: ["healthy"], to: "lagging", role: "server", input: NONE, guard: (context) => judge(context, true), data: entered, event: "alert.events.lag" }),
			shed: action<LagData, unknown>({
				from: ["lagging"],
				to: "shedding",
				role: "server",
				input: NONE,
				guard: (context) => {
					const { budget, since } = context.record.data;
					if (budget.priority !== "optional") return "essential traffic is never shed";
					if (context.deps.now().getTime() - Date.parse(since) < LAG_PERSIST_MS) return "the lag has not persisted";
					return judge(context, true);
				},
				data: entered,
			}),
			recover: action<LagData, unknown>({ from: ["shedding"], to: "recovering", role: "server", input: NONE, guard: (context) => judge(context, false), data: entered }),
			heal: action<LagData, unknown>({
				from: ["recovering"],
				to: "healthy",
				role: "server",
				input: NONE,
				guard: (context) => {
					const { since, holdSeconds } = context.record.data;
					const from = Math.max(Date.parse(since), breaches.get(context.record.key) ?? 0);
					if (context.deps.now().getTime() - from < holdSeconds * 1000) return "it has not stayed within budget for the hold period";
					return judge(context, false);
				},
				data: entered,
			}),
		},
		queries: {
			shed: query({ role: "surface", input: NONE, run: async () => admission.counts() }),
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for await (const record of walkRecords<LagData>(context, LAG)) {
					if (record.state === "recovering") {
						const lag = await lagOf(broker, context, record.data.budget.consumer);
						// No data is not evidence of health: the hold starts again.
						if (lag === null || over(record.data.budget, lag)) breaches.set(record.key, context.deps.now().getTime());
					}
					const move = { healthy: "lag", lagging: "shed", shedding: "recover", recovering: "heal" }[record.state as "healthy" | "lagging" | "shedding" | "recovering"];
					await context.features.act(LAG, record.key, move);
				}
				const behind: SheddingConsumer[] = [];
				for await (const record of walkRecords<LagData>(context, LAG, { state: "shedding" })) {
					const { consumer } = record.data.budget;
					try {
						const state = await (await broker(context.deps)).consumer(consumer);
						if (state !== null) behind.push({ consumer, filterSubjects: state.filterSubjects, sampleEvery: record.data.sampleEvery });
					} catch {
						// Without lag data nothing is shed.
					}
				}
				admission.shedding(behind);
			},
		},
	});
}
