import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import { action, creation, feature, query, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { actionOf, digestSchema, isoIn, keyOf, observations, passed, sessionIdSchema, surfaceSchema, textSchema } from "./shared.ts";

export interface ForkRaceData {
	readonly originSession: string;
	readonly originCheckpoint: string;
	readonly raceKey: string;
	/** Digest of the origin workspace when the forks were taken. */
	readonly originDigest: string;
	readonly forks: readonly { readonly sessionId: string; readonly passed: boolean | null }[];
	readonly judge: string;
	readonly deadline: string;
	readonly winner: string | null;
	readonly why: string | null;
}

type Race = FeatureRecord<ForkRaceData>;

const ID = "CF-REALM-11";
const BOUND = "realm.fork.bound";
const REFUSED = "realm.fork.refused";
const FINISHED = "realm.fork.finished";
const ORIGIN = "realm.fork.origin";
const REAPED = "realm.fork.reaped";

/** The daemon's observations about one fork, newest first. */
async function forkEvents(context: ServerContext, record: Race, sessionId: string, actions: readonly string[]): Promise<SubstrateEvent[]> {
	const events = await observations(context.deps, { session_id: sessionId, actions, writer: record.owner, since: record.createdAt });
	return events.filter((e) => e.payload["race"] === record.key);
}

/** Each fork's verdict so far: true or false once finished, null while running. */
async function verdicts(context: ServerContext, record: Race): Promise<ForkRaceData["forks"]> {
	const out: { sessionId: string; passed: boolean | null }[] = [];
	for (const { sessionId } of record.data.forks) {
		const finished = (await forkEvents(context, record, sessionId, [FINISHED]))[0];
		out.push({ sessionId, passed: finished === undefined ? null : finished.payload["passed"] === true });
	}
	return out;
}

/** Why the origin is no longer what was forked, or null when the daemon's latest reading and the ledger show it unchanged. */
async function originMoved(context: ServerContext, record: Race): Promise<string | null> {
	const { originSession, originDigest } = record.data;
	const edits = await context.deps.ledger({ session_id: originSession, kind: "file.edit", since: record.createdAt, limit: 1 });
	if (edits.length > 0) return "the origin was written during the race";
	const latest = (await forkEvents(context, record, originSession, [ORIGIN]))[0];
	if (latest === undefined) return "the daemon has not reported the origin workspace";
	return latest.payload["digest"] === originDigest ? null : "the origin was written during the race";
}

async function advance(context: ServerContext, record: Race): Promise<void> {
	const { forks } = record.data;
	if (record.state === "forking") {
		let bound = 0;
		for (const { sessionId } of forks) {
			const latest = (await forkEvents(context, record, sessionId, [BOUND, REFUSED]))[0];
			if (latest !== undefined && actionOf(latest) === REFUSED) {
				await context.features.act(ID, record.key, "refuse");
				return;
			}
			if (latest !== undefined) bound += 1;
		}
		if (bound === forks.length) await context.features.act(ID, record.key, "race");
		return;
	}
	const done = (await verdicts(context, record)).every((f) => f.passed !== null);
	if (done || passed(record.data.deadline, context.deps.now())) await context.features.act(ID, record.key, "close");
}

async function advanceAll(context: ServerContext): Promise<void> {
	for (const record of await context.features.list<ForkRaceData>(ID, { state: ["forking", "racing"], limit: 100 })) await advance(context, record);
}

export const forkRaces = feature<ForkRaceData>({
	id: ID,
	// The judge, another surface, reads the verdicts it decides on.
	read: "surface",
	create: creation({
		role: "surface",
		input: z.strictObject({
			originSession: sessionIdSchema,
			originCheckpoint: z.string().min(1).max(128),
			raceKey: z.string().min(1).max(128),
			originDigest: digestSchema,
			forks: z
				.array(z.strictObject({ sessionId: sessionIdSchema, worker: surfaceSchema }))
				.min(2)
				.max(8),
			judge: surfaceSchema,
			timeoutSeconds: z.number().int().min(1).max(86_400).default(1800),
		}),
		key: (input) => keyOf(input.originCheckpoint, input.raceKey),
		guard: ({ input }) => {
			if (input.forks.some((f) => f.worker === input.judge)) return "the judge is a fork worker";
			const sessions = new Set(input.forks.map((f) => f.sessionId));
			return sessions.size !== input.forks.length || sessions.has(input.originSession) ? "each fork needs its own session, apart from the origin" : null;
		},
		data: ({ input, deps }) => ({
			originSession: input.originSession,
			originCheckpoint: input.originCheckpoint,
			raceKey: input.raceKey,
			originDigest: input.originDigest,
			forks: input.forks.map((f) => ({ sessionId: f.sessionId, passed: null })),
			judge: input.judge,
			deadline: isoIn(deps.now(), input.timeoutSeconds),
			winner: null,
			why: null,
		}),
		event: "realm.fork.started",
	}),
	actions: {
		race: action<ForkRaceData, Record<string, never>>({
			from: ["forking"],
			to: "racing",
			role: "server",
			input: z.strictObject({}),
			guard: async (context) => {
				for (const { sessionId } of context.record.data.forks) {
					const latest = (await forkEvents(context, context.record, sessionId, [BOUND, REFUSED]))[0];
					if (latest === undefined || actionOf(latest) !== BOUND) return `fork ${sessionId} is not bound`;
				}
				return null;
			},
		}),
		refuse: action<ForkRaceData, Record<string, never>>({
			from: ["forking"],
			to: "discarded",
			role: "server",
			input: z.strictObject({}),
			guard: async (context) => {
				for (const { sessionId } of context.record.data.forks) {
					if ((await forkEvents(context, context.record, sessionId, [REFUSED])).length > 0) return null;
				}
				return "capacity has not refused a fork";
			},
			data: ({ record }) => ({ ...record.data, why: "capacity refused the set" }),
		}),
		close: action<ForkRaceData, Record<string, never>>({
			from: ["racing"],
			to: "judging",
			role: "server",
			input: z.strictObject({}),
			guard: async (context) =>
				passed(context.record.data.deadline, context.deps.now()) || (await verdicts(context, context.record)).every((f) => f.passed !== null)
					? null
					: "forks are still running",
			data: async (context) => ({
				...context.record.data,
				forks: (await verdicts(context, context.record)).map((f) => ({ sessionId: f.sessionId, passed: f.passed === true })),
			}),
		}),
		adopt: action<ForkRaceData, { winner: string }>({
			from: ["judging"],
			to: "adopted",
			role: "surface",
			input: z.strictObject({ winner: sessionIdSchema }),
			guard: async (context) => {
				const { record, input, actor } = context;
				if (actor.surface !== record.data.judge) return "only the judge of this race adopts";
				if (!record.data.forks.some((f) => f.sessionId === input.winner && f.passed === true)) return "that fork did not pass";
				return originMoved(context, record);
			},
			data: ({ record, input }) => ({ ...record.data, winner: input.winner }),
			event: "realm.fork.adopted",
		}),
		discard: action<ForkRaceData, { why: string }>({
			from: ["judging"],
			to: "discarded",
			role: "surface",
			input: z.strictObject({ why: textSchema }),
			guard: async (context) => {
				const { record, actor } = context;
				if (actor.surface !== record.data.judge && !actor.isOperator) return "only the judge of this race discards it";
				if (!record.data.forks.some((f) => f.passed === true)) return null;
				return (await originMoved(context, record)) === null ? "a fork passed and the origin is unchanged" : null;
			},
			data: ({ record, input }) => ({ ...record.data, why: input.why }),
		}),
	},
	queries: {
		/** The forks of decided races still to be reaped. A reaped fork drops out, so resuming reaps each once. */
		losers: query<{ originSession: string }>({
			role: "surface",
			input: z.strictObject({ originSession: sessionIdSchema }),
			run: async (context) => {
				const out: { race: string; sessionId: string }[] = [];
				const records = await context.features.list<ForkRaceData>(ID, { state: ["adopted", "discarded"], limit: 100 });
				for (const record of records) {
					if (record.data.originSession !== context.input.originSession) continue;
					for (const { sessionId } of record.data.forks) {
						if (sessionId !== record.data.winner && (await forkEvents(context, record, sessionId, [REAPED])).length === 0) {
							out.push({ race: record.key, sessionId });
						}
					}
				}
				return out;
			},
		}),
	},
	observe: {
		wants: (event: SubstrateEvent) => {
			const name = event.kind === "note" ? actionOf(event) : null;
			return name === BOUND || name === REFUSED || name === FINISHED;
		},
		handle: (_event, context) => advanceAll(context),
	},
	sweep: { everySeconds: 15, run: advanceAll },
});
