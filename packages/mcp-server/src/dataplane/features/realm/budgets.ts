import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import { action, creation, feature, walkLedger, writerOf, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { isoIn, keyOf, observations, passed, sessionIdSchema } from "./shared.ts";

export interface BudgetRaiseData {
	readonly sessionId: string;
	/** The host daemon whose capacity the raise draws on. */
	readonly host: string;
	readonly resource: "disk" | "wall_clock" | "exec";
	readonly limitEpoch: number;
	readonly used: number;
	readonly currentLimit: number;
	/** How much more, in the resource's own unit. */
	readonly requested: number;
	readonly decideBy: string;
	readonly by: string | null;
	readonly newLimit: number | null;
}

type Raise = FeatureRecord<BudgetRaiseData>;

const ID = "CF-REALM-10";
const CAPACITY = "realm.host.capacity";
const FULL = "host capacity does not admit the increase";

/** The session id a daemon reports its host's spare capacity under. */
export function hostSession(host: string): string {
	return `realm-host:${host}`;
}

/** Null when the host's latest declared spare capacity still admits this raise beside every grant drawn on it. */
async function capacityRefusal(context: ServerContext, record: Raise): Promise<string | null> {
	const { host, resource, requested } = record.data;
	const events = await observations(context.deps, { session_id: hostSession(host), actions: [CAPACITY], writer: record.owner });
	const latest = events.find((e) => e.payload["resource"] === resource);
	const available = latest?.payload["available"];
	if (latest === undefined || typeof available !== "number") return "the host has not declared its capacity";
	let drawn = 0;
	for (const other of await context.features.list<BudgetRaiseData>(ID, { state: ["granted", "applied"], limit: 500 })) {
		if (other.key === record.key || other.data.host !== host || other.data.resource !== resource) continue;
		// An applied raise the daemon has since counted into its declaration is not drawn twice.
		if (other.state === "granted" || other.updatedAt > latest.ts) drawn += other.data.requested;
	}
	return drawn + requested > available ? FULL : null;
}

async function sessionEnded(context: ServerContext, record: Raise): Promise<boolean> {
	const ends = walkLedger(context.deps, { session_id: record.data.sessionId, kind: "session.end", surface: record.owner, since: record.createdAt });
	for await (const event of ends) if (writerOf(event) === record.owner) return true;
	return false;
}

export const budgetRaises = feature<BudgetRaiseData>({
	id: ID,
	create: creation({
		role: "surface",
		input: z.strictObject({
			sessionId: sessionIdSchema,
			host: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
			resource: z.enum(["disk", "wall_clock", "exec"]),
			limitEpoch: z.number().int().min(0),
			used: z.number().int().min(0),
			currentLimit: z.number().int().min(0),
			requested: z.number().int().min(1),
			decideSeconds: z.number().int().min(1).max(86_400).default(900),
		}),
		key: (input) => keyOf(input.sessionId, input.resource, input.limitEpoch),
		data: ({ input, deps }) => ({
			sessionId: input.sessionId,
			host: input.host,
			resource: input.resource,
			limitEpoch: input.limitEpoch,
			used: input.used,
			currentLimit: input.currentLimit,
			requested: input.requested,
			decideBy: isoIn(deps.now(), input.decideSeconds),
			by: null,
			newLimit: null,
		}),
		event: "realm.budget.requested",
	}),
	actions: {
		grant: action<BudgetRaiseData, Record<string, never>>({
			from: ["open"],
			to: "granted",
			role: "operator",
			input: z.strictObject({}),
			// Held until the grant is committed, so two grants cannot both take the last capacity.
			lock: ({ record }) => `realm-capacity:${record.data.host}/${record.data.resource}`,
			guard: (context) =>
				passed(context.record.data.decideBy, context.deps.now()) ? "the request has expired" : capacityRefusal(context, context.record),
			data: ({ record, actor }) => ({ ...record.data, by: actor.surface, newLimit: record.data.currentLimit + record.data.requested }),
		}),
		deny: action<BudgetRaiseData, Record<string, never>>({
			from: ["open"],
			to: "denied",
			role: "operator",
			input: z.strictObject({}),
			data: ({ record, actor }) => ({ ...record.data, by: actor.surface }),
		}),
		apply: action<BudgetRaiseData, { enforcedLimit: number }>({
			from: ["granted"],
			to: "applied",
			role: "owner",
			input: z.strictObject({ enforcedLimit: z.number().int().min(0) }),
			guard: ({ record, input }) => (input.enforcedLimit === record.data.newLimit ? null : "the daemon does not enforce the granted limit"),
			event: "realm.budget.applied",
		}),
		expire: action<BudgetRaiseData, Record<string, never>>({
			from: ["open", "granted"],
			to: "expired",
			role: "server",
			input: z.strictObject({}),
			guard: async (context) => {
				const { record, deps } = context;
				if (record.state === "open" && passed(record.data.decideBy, deps.now())) return null;
				return record.state === "granted" && (await sessionEnded(context, record)) ? null : "still awaiting a decision or the daemon";
			},
		}),
	},
	observe: {
		wants: (event: SubstrateEvent) => event.kind === "session.end",
		handle: async (event, context) => {
			if (event.session_id === null) return;
			for (const record of await context.features.list<BudgetRaiseData>(ID, { state: "granted", keyPrefix: `${event.session_id}:`, limit: 500 })) {
				await context.features.act(ID, record.key, "expire");
			}
		},
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			for (const record of await context.features.list<BudgetRaiseData>(ID, { state: ["open", "granted"], limit: 500 })) {
				if (record.state === "granted" || passed(record.data.decideBy, context.deps.now())) await context.features.act(ID, record.key, "expire");
				// A request the host can no longer admit is denied, not left waiting for an approval that would be refused.
				else if ((await capacityRefusal(context, record)) === FULL) await context.features.act(ID, record.key, "deny");
			}
		},
	},
});
