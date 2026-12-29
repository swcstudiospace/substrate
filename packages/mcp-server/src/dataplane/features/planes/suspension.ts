/** CF-PLANES-02: suspending a derived plane at runtime, and the set of suspensions a caller of a plane consults. */
import { z } from "zod";
import { action, creation, feature, type FeatureApi, type FeatureModule, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { PlaneSuspension, PlaneSuspensionCatchUp } from "../../catalogue/planes.ts";
import { planesPort } from "./port.ts";
import { eachIsolated, sharedRead, stored } from "./shared.ts";

export const SUSPENSION = "CF-PLANES-02";

export interface SuspensionData extends PlaneSuspension {
	readonly requestId: string;
	readonly suspendedAt: string | null;
	readonly skippedBefore: number;
	readonly catchUp: PlaneSuspensionCatchUp | null;
}

export type PlaneCall<T> = { readonly skipped: true } | { readonly skipped: false; readonly value: T };

/**
 * The planes this process has read as suspended. A failed read keeps the last set; before the first read nothing is
 * suspended, so the boot modes apply.
 */
export class PlaneSuspensions {
	private planes: ReadonlySet<string> = new Set();
	private readonly skips = new Map<string, number>();

	async refresh(context: { readonly features: FeatureApi; readonly deps: ServerContext["deps"] }): Promise<void> {
		try {
			const next = new Set<string>();
			for await (const record of walkRecords<SuspensionData>(context, SUSPENSION, { state: "suspended" })) next.add(record.data.plane);
			this.planes = next;
		} catch {
			// The last set read stays in force.
		}
	}

	suspended(plane: string): boolean {
		return this.planes.has(plane);
	}

	skippedCalls(plane: string): number {
		return this.skips.get(plane) ?? 0;
	}

	/** Runs `call` unless the plane is suspended: then it is counted as skipped and the plane's port is not touched. */
	async call<T>(plane: string, call: () => Promise<T>): Promise<PlaneCall<T>> {
		if (!this.planes.has(plane)) return { skipped: false, value: await call() };
		this.skips.set(plane, this.skippedCalls(plane) + 1);
		return { skipped: true };
	}
}

export const PLANE_SUSPENSIONS = new PlaneSuspensions();

const none = z.object({});
const FIXED = new Set(["ledger", "index"]);

function classify(context: Pick<ServerContext, "deps">, plane: string): string {
	if (FIXED.has(plane)) return plane;
	return planesPort(context.deps).suspension?.classify(plane) ?? "unconfigured";
}

async function probe(context: Pick<ServerContext, "deps">, plane: string): Promise<boolean> {
	try {
		return (await planesPort(context.deps).suspension?.probe(plane)) === true;
	} catch {
		return false;
	}
}

async function lagWithinBudget(context: Pick<ServerContext, "deps">, plane: string): Promise<{ ok: boolean; lagSeconds: number | null }> {
	const lag = await planesPort(context.deps).suspension?.lag(plane);
	if (lag === undefined) return { ok: false, lagSeconds: null };
	return { ok: lag.lagSeconds !== null && lag.lagSeconds <= lag.budgetSeconds, lagSeconds: lag.lagSeconds };
}

export function suspensionModule(view: PlaneSuspensions): FeatureModule {
	const refresh = async (context: ServerContext): Promise<void> => view.refresh(context);
	const decide = async (context: ServerContext, key: string, plane: string): Promise<void> => {
		stored(await context.features.act(SUSPENSION, key, classify(context, plane) === "derived" ? "apply" : "reject"));
	};
	/** One catch-up check: back to suspended when the plane does not answer, resumed when it does and is caught up. */
	const catchUp = async (context: ServerContext, key: string, plane: string): Promise<void> => {
		if (!(await probe(context, plane))) stored(await context.features.act(SUSPENSION, key, "fallBack"));
		else if ((await lagWithinBudget(context, plane)).ok) stored(await context.features.act(SUSPENSION, key, "caughtUp"));
	};

	return feature<SuspensionData>({
		id: SUSPENSION,
		read: sharedRead,
		create: creation({
			role: "operator",
			input: z.object({ plane: z.string().min(1).max(64), requestId: z.string().min(1).max(100), reason: z.string().min(1).max(500), until: z.iso.datetime().nullable().default(null) }),
			key: (input) => `${input.plane}/${input.requestId}`,
			data: ({ input, actor }) => ({ ...input, requestedBy: actor.surface, suspendedAt: null, skippedBefore: 0, catchUp: null }),
			effect: async (context) => decide(context, context.record.key, context.input.plane),
		}),
		actions: {
			apply: action({
				from: ["requested"],
				to: "suspended",
				role: "server",
				input: none,
				guard: (context) => (classify(context, context.record.data.plane) === "derived" ? null : "only a configured derived plane can be suspended"),
				data: ({ record, deps }) => ({ ...record.data, suspendedAt: deps.now().toISOString(), skippedBefore: view.skippedCalls(record.data.plane) }),
				effect: refresh,
				event: "planes.suspension.applied",
			}),
			reject: action({
				from: ["requested"],
				to: "rejected",
				role: "server",
				input: none,
				guard: (context) => (classify(context, context.record.data.plane) === "derived" ? "the plane can be suspended" : null),
			}),
			resume: action({ from: ["suspended"], to: "catching_up", role: "operator", input: none, effect: refresh }),
			expire: action({
				from: ["suspended"],
				to: "catching_up",
				role: "server",
				input: none,
				guard: ({ record, deps }) => (record.data.until !== null && Date.parse(record.data.until) <= deps.now().getTime() ? null : "the suspension has not expired"),
				effect: refresh,
			}),
			fallBack: action({
				from: ["catching_up"],
				to: "suspended",
				role: "server",
				input: none,
				guard: async (context) => ((await probe(context, context.record.data.plane)) ? "the plane answers its probe" : null),
				// An expiry that already passed would resume it again at once.
				data: ({ record, deps }) => ({ ...record.data, until: record.data.until !== null && Date.parse(record.data.until) <= deps.now().getTime() ? null : record.data.until }),
				effect: refresh,
			}),
			caughtUp: action({
				from: ["catching_up"],
				to: "resumed",
				role: "server",
				input: none,
				guard: async (context) => {
					if (!(await probe(context, context.record.data.plane))) return "the probe failed";
					return (await lagWithinBudget(context, context.record.data.plane)).ok ? null : "the plane lag is not within budget";
				},
				data: async (context) => {
					const { record, deps } = context;
					const { lagSeconds } = await lagWithinBudget(context, record.data.plane);
					const since = record.data.suspendedAt === null ? deps.now().getTime() : Date.parse(record.data.suspendedAt);
					return {
						...record.data,
						catchUp: {
							plane: record.data.plane,
							suspendedSeconds: Math.round((deps.now().getTime() - since) / 1000),
							skippedCalls: Math.max(0, view.skippedCalls(record.data.plane) - record.data.skippedBefore),
							lagSeconds,
						},
					};
				},
				effect: refresh,
				event: "planes.suspension.resumed",
			}),
		},
		sweep: {
			everySeconds: 15,
			run: async (context) => {
				await eachIsolated(walkRecords<SuspensionData>(context, SUSPENSION, { state: ["requested", "suspended", "catching_up"] }), async (record) => {
					if (record.state === "requested") await decide(context, record.key, record.data.plane);
					else if (record.state === "catching_up") await catchUp(context, record.key, record.data.plane);
					else if (record.data.until !== null && Date.parse(record.data.until) <= context.deps.now().getTime()) stored(await context.features.act(SUSPENSION, record.key, "expire"));
				});
				await view.refresh(context);
			},
		},
	});
}
