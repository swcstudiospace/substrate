import { z } from "zod";
import { action, creation, feature, query, writerOf, type ActionContext } from "../../engine/types.ts";
import { actionOf, isoIn, keyOf, observations, passed, sessionIdSchema, sha256 } from "./shared.ts";

export interface ServiceUnitData {
	readonly sessionId: string;
	readonly serviceName: string;
	readonly argv: readonly string[];
	/** Which start of this name and command: a stopped or failed unit is followed by the next. */
	readonly generation: number;
	/** Restarts allowed after the first start. */
	readonly restartBudget: number;
	readonly backoffSeconds: number;
	/** The TCP port the readiness probe dials; null when a running process is ready. */
	readonly port: number | null;
	readonly failures: number;
	readonly retryAt: string | null;
	readonly stoppedBy: string | null;
	readonly why: string | null;
}

const ID = "CF-REALM-06";
const SESSION_STATE = "realm.session.state";
const STOP_REQUEST = "realm.service.stop";
/** How long without a daemon observation before a reported status is stale. */
const STALE_SECONDS = 300;

type Context<I> = ActionContext<ServiceUnitData, I>;

/** An explicit stop the daemon recorded for this unit, from the surface that runs it. */
async function stopRequested({ deps, record }: Context<unknown>): Promise<boolean> {
	const events = await observations(deps, { session_id: record.data.sessionId, actions: [STOP_REQUEST], writer: record.owner, since: record.createdAt });
	return events.some((e) => e.payload["unit"] === record.key);
}

function failed({ record, deps }: Context<{ code: number }>): ServiceUnitData {
	const failures = record.data.failures + 1;
	// Exponential, capped at five minutes.
	const delay = Math.min(300, record.data.backoffSeconds * 2 ** Math.min(failures - 1, 16));
	return { ...record.data, failures, retryAt: isoIn(deps.now(), delay) };
}

const exit = z.strictObject({ code: z.number().int() });

export const services = feature<ServiceUnitData>({
	id: ID,
	create: creation({
		role: "surface",
		input: z.strictObject({
			sessionId: sessionIdSchema,
			serviceName: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
			argv: z.array(z.string().max(4096)).min(1).max(64),
			restartBudget: z.number().int().min(0).max(20).default(3),
			backoffSeconds: z.number().int().min(1).max(300).default(2),
			port: z.number().int().min(1).max(65_535).nullable().default(null),
			generation: z.number().int().min(0).max(1000).default(0),
		}),
		key: (input) => keyOf(input.sessionId, input.serviceName, sha256(JSON.stringify(input.argv)), input.generation),
		data: ({ input }) => ({ ...input, failures: 0, retryAt: null, stoppedBy: null, why: null }),
	}),
	actions: {
		start: action<ServiceUnitData, Record<string, never>>({
			from: ["declared"],
			to: "starting",
			role: "owner",
			input: z.strictObject({}),
			guard: async ({ deps, record }) => {
				const events = await observations(deps, { session_id: record.data.sessionId, actions: [SESSION_STATE], writer: record.owner });
				return events[0]?.payload["to"] === "active" ? null : "the sandbox is not active";
			},
		}),
		probe: action<ServiceUnitData, { port: number | null }>({
			from: ["starting"],
			to: "ready",
			role: "owner",
			input: z.strictObject({ port: z.number().int().min(1).max(65_535).nullable() }),
			guard: ({ record, input }) => (input.port === record.data.port ? null : "the probe did not dial the declared port"),
			event: "realm.service.ready",
		}),
		exitedEarly: action<ServiceUnitData, { code: number }>({ from: ["starting"], to: "backing_off", role: "owner", input: exit, data: failed }),
		died: action<ServiceUnitData, { code: number }>({ from: ["ready"], to: "backing_off", role: "owner", input: exit, data: failed }),
		retry: action<ServiceUnitData, { attempt: number }>({
			from: ["backing_off"],
			to: "starting",
			role: "owner",
			// The attempt number keeps one restart from replaying as the next.
			input: z.strictObject({ attempt: z.number().int().min(1) }),
			guard: async (context) => {
				const { record, input, deps } = context;
				if (input.attempt !== record.data.failures) return "not the current restart attempt";
				if (await stopRequested(context)) return "the service was stopped";
				if (record.data.failures > record.data.restartBudget) return "the restart budget is spent";
				return record.data.retryAt !== null && !passed(record.data.retryAt, deps.now()) ? "the backoff delay has not elapsed" : null;
			},
			data: ({ record }) => ({ ...record.data, retryAt: null }),
		}),
		giveUp: action<ServiceUnitData, Record<string, never>>({
			from: ["backing_off"],
			to: "failed",
			role: "owner",
			input: z.strictObject({}),
			// An explicit stop during backoff spends whatever budget was left.
			guard: async (context) =>
				context.record.data.failures > context.record.data.restartBudget || (await stopRequested(context)) ? null : "restarts remain in the budget",
			data: async (context) => ({
				...context.record.data,
				retryAt: null,
				why: (await stopRequested(context)) ? "stopped during backoff" : "the restart budget is spent",
			}),
			event: "realm.service.failed",
		}),
		stop: action<ServiceUnitData, Record<string, never>>({
			from: ["ready"],
			to: "stopped",
			role: "owner",
			input: z.strictObject({}),
			data: ({ record, actor }) => ({ ...record.data, stoppedBy: actor.surface }),
		}),
	},
	queries: {
		status: query<{ key: string }>({
			role: "surface",
			input: z.strictObject({ key: z.string().min(1).max(256) }),
			run: async ({ input, deps, features }) => {
				const record = await features.get<ServiceUnitData>(ID, input.key);
				if (record === null) return null;
				let seen = Date.parse(record.updatedAt);
				try {
					const events = await deps.ledger({ session_id: record.data.sessionId, kind: "note", surface: record.owner, limit: 100 });
					for (const event of events) {
						if (writerOf(event) === record.owner && actionOf(event)?.startsWith("realm.")) {
							seen = Math.max(seen, Date.parse(event.ts));
							break;
						}
					}
				} catch {
					return { state: record.state, stale: true };
				}
				return { state: record.state, stale: deps.now().getTime() - seen > STALE_SECONDS * 1000 };
			},
		}),
	},
});
