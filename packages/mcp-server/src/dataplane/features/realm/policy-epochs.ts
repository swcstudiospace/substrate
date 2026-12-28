import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import { action, creation, feature, query, writerOf, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { actionOf, digestSchema, observations, sessionIdSchema, sha256, surfaceSchema, textSchema } from "./shared.ts";

const list = z.array(z.string().min(1).max(512)).max(256);

/** What one epoch confines sessions to. Operators declare it; it is also the ceiling for egress grants, secrets and releases. */
export const confinementSchema = z.strictObject({
	egressHosts: list.default([]),
	writePaths: list.default([]),
	commands: list.default([]),
	egressCeiling: z
		.strictObject({ hosts: list, maxSeconds: z.number().int().min(1).max(86_400) })
		.default({ hosts: [], maxSeconds: 1 }),
	secrets: z
		.array(z.strictObject({ name: z.string().min(1).max(128), audiences: list, maxTtlSeconds: z.number().int().min(1).max(3600), maxUses: z.number().int().min(1).max(100) }))
		.max(128)
		.default([]),
	releaseDestinations: list.default([]),
	/** Writes under these prefixes are held for review. */
	reviewPaths: list.default([]),
});
export type Confinement = z.infer<typeof confinementSchema>;

export interface PolicyEpochData {
	readonly epoch: number;
	readonly policyDigest: string;
	readonly confinement: Confinement;
	readonly narrowing: boolean;
	readonly widening: boolean;
	readonly sessions: readonly { readonly sessionId: string; readonly surface: string }[];
	readonly approvedBy: string | null;
	readonly why: string | null;
	/** Sessions that could not apply a narrowing epoch: they refuse further writes. */
	readonly blockedSessions: readonly string[];
}

const ID = "CF-REALM-03";
const DRAINED = "realm.epoch.drained";
const APPLIED = "realm.epoch.applied";
const FAILED = "realm.epoch.failed";

export function policyDigestOf(confinement: Confinement): string {
	return sha256(JSON.stringify(confinement));
}

/** The newest active epoch, the one whose declarations are in force. Null when none is active. */
export async function activeConfinement(context: ServerContext): Promise<Confinement | null> {
	const active = await context.features.list<PolicyEpochData>(ID, { state: "active", limit: 500 });
	let newest: PolicyEpochData | null = null;
	for (const record of active) if (newest === null || record.data.epoch > newest.epoch) newest = record.data;
	return newest?.confinement ?? null;
}

/** What the confinement allows; a review requirement is a restriction, so lifting one counts as an allowance. */
function entries(confinement: Confinement): string[] {
	return [
		...confinement.egressHosts.map((v) => `egress ${v}`),
		...confinement.writePaths.map((v) => `write ${v}`),
		...confinement.commands.map((v) => `command ${v}`),
		...confinement.egressCeiling.hosts.map((v) => `ceiling ${v}`),
		...confinement.secrets.flatMap((s) => s.audiences.map((a) => `secret ${s.name} ${a}`)),
		...confinement.releaseDestinations.map((v) => `release ${v}`),
	];
}

/** Sessions whose own surface reported one of `actions` for this epoch and digest. */
async function reported(context: ServerContext, record: FeatureRecord<PolicyEpochData>, wanted: string): Promise<string[]> {
	const found: string[] = [];
	for (const { sessionId, surface } of record.data.sessions) {
		const events = await observations(context.deps, { session_id: sessionId, actions: [wanted], since: record.createdAt });
		if (
			events.some(
				(e) => writerOf(e) === surface && e.payload["epoch"] === record.data.epoch && e.payload["policyDigest"] === record.data.policyDigest,
			)
		)
			found.push(sessionId);
	}
	return found;
}

async function advance(context: ServerContext, record: FeatureRecord<PolicyEpochData>): Promise<void> {
	const all = record.data.sessions.length;
	if (record.state === "approved") {
		if ((await reported(context, record, DRAINED)).length === all) await context.features.act(ID, record.key, "drain");
		return;
	}
	if ((await reported(context, record, FAILED)).length > 0) await context.features.act(ID, record.key, "fail");
	else if ((await reported(context, record, APPLIED)).length === all) await context.features.act(ID, record.key, "activate");
}

async function advanceAll(context: ServerContext): Promise<void> {
	for (const record of await context.features.list<PolicyEpochData>(ID, { state: ["approved", "draining"], limit: 100 })) await advance(context, record);
}

const createInput = z.strictObject({
	epoch: z.number().int().min(1),
	policyDigest: digestSchema,
	confinement: confinementSchema,
	sessions: z.array(z.strictObject({ sessionId: sessionIdSchema, surface: surfaceSchema })).max(256),
});

export const policyEpochs = feature<PolicyEpochData>({
	id: ID,
	// Every daemon the epoch binds reads it to confirm or revert what it applied.
	read: "surface",
	create: creation({
		role: "operator",
		input: createInput,
		// Keyed by the epoch so two proposals for it cannot both be stored; a second, different one is a conflict.
		key: (input) => `epoch:${String(input.epoch)}`,
		conflict: ({ record, input }) =>
			record.data.policyDigest === policyDigestOf(input.confinement) ? null : `epoch ${String(input.epoch)} already has a different proposal`,
		guard: ({ input }) => (input.policyDigest === policyDigestOf(input.confinement) ? null : "policyDigest is not the digest of this confinement"),
		data: async (context) => {
			const { input } = context;
			const previous = await activeConfinement(context);
			const before = new Set(previous === null ? [] : entries(previous));
			const after = new Set(entries(input.confinement));
			const held = new Set(previous?.reviewPaths ?? []);
			const holds = new Set(input.confinement.reviewPaths);
			return {
				epoch: input.epoch,
				policyDigest: input.policyDigest,
				confinement: input.confinement,
				narrowing: [...before].some((e) => !after.has(e)) || [...holds].some((p) => !held.has(p)),
				widening: [...after].some((e) => !before.has(e)) || [...held].some((p) => !holds.has(p)),
				sessions: input.sessions,
				approvedBy: null,
				why: null,
				blockedSessions: [],
			};
		},
		event: "realm.policy.proposed",
	}),
	actions: {
		approve: action<PolicyEpochData, Record<string, never>>({
			from: ["proposed"],
			to: "approved",
			role: "operator",
			input: z.strictObject({}),
			data: ({ record, actor }) => ({ ...record.data, approvedBy: actor.surface }),
		}),
		withdraw: action<PolicyEpochData, { why: string }>({
			from: ["proposed"],
			to: "rolled_back",
			role: "operator",
			input: z.strictObject({ why: textSchema }),
			data: ({ record, input }) => ({ ...record.data, why: input.why }),
		}),
		drain: action<PolicyEpochData, Record<string, never>>({
			from: ["approved"],
			to: "draining",
			role: "server",
			input: z.strictObject({}),
			guard: async (context) =>
				(await reported(context, context.record, DRAINED)).length === context.record.data.sessions.length ? null : "sessions still have operations in flight",
		}),
		activate: action<PolicyEpochData, Record<string, never>>({
			from: ["draining"],
			to: "active",
			role: "server",
			input: z.strictObject({}),
			guard: async (context) =>
				(await reported(context, context.record, APPLIED)).length === context.record.data.sessions.length ? null : "not every session has proved the new confinement",
			event: "realm.policy.activated",
		}),
		fail: action<PolicyEpochData, Record<string, never>>({
			from: ["draining"],
			to: "rolled_back",
			role: "server",
			input: z.strictObject({}),
			guard: async (context) => ((await reported(context, context.record, FAILED)).length > 0 ? null : "no session reported a failure"),
			data: async (context) => {
				const failed = await reported(context, context.record, FAILED);
				return {
					...context.record.data,
					why: `could not be applied by ${failed.join(", ")}`,
					blockedSessions: context.record.data.narrowing ? failed : [],
				};
			},
		}),
	},
	queries: {
		/** Epochs a daemon still has to drain for or apply. */
		pending: query<{ sessionId: string }>({
			role: "surface",
			input: z.strictObject({ sessionId: sessionIdSchema }),
			run: async ({ input, features }) =>
				(await features.list<PolicyEpochData>(ID, { state: ["approved", "draining"], limit: 100 })).filter((r) =>
					r.data.sessions.some((s) => s.sessionId === input.sessionId),
				),
		}),
		/** Whether a session may still write: not after failing a narrowing epoch, until a later one it applied. */
		admits: query<{ sessionId: string }>({
			role: "surface",
			input: z.strictObject({ sessionId: sessionIdSchema }),
			run: async ({ input, features }) => {
				const all = await features.list<PolicyEpochData>(ID, { state: ["active", "rolled_back"], limit: 500 });
				let blocked = 0;
				let applied = 0;
				let writePaths: readonly string[] = [];
				let newest: PolicyEpochData | null = null;
				for (const { state, data } of all) {
					if (state === "rolled_back" && data.blockedSessions.includes(input.sessionId)) blocked = Math.max(blocked, data.epoch);
					if (state !== "active") continue;
					if (newest === null || data.epoch > newest.epoch) newest = data;
					if (data.sessions.some((s) => s.sessionId === input.sessionId) && data.epoch > applied) {
						applied = data.epoch;
						writePaths = data.confinement.writePaths;
					}
				}
				return { writes: blocked <= applied, epoch: applied === 0 ? null : applied, writePaths, reviewPaths: newest?.confinement.reviewPaths ?? [] };
			},
		}),
	},
	observe: {
		wants: (event: SubstrateEvent) => {
			const name = event.kind === "note" ? actionOf(event) : null;
			return name === DRAINED || name === APPLIED || name === FAILED;
		},
		handle: (_event, context) => advanceAll(context),
	},
	// Also covers an epoch with no sessions, and observations that arrived while the server was down.
	sweep: { everySeconds: 15, run: advanceAll },
});
