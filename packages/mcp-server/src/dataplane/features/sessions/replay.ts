/** Served checkpoint replay (CF-SESSIONS-15): a session's verified chain folded up to one checkpoint. */
import { z } from "zod";
import { inChainOrder } from "../../../event.ts";
import { redact } from "../../../redact.ts";
import { replayToCheckpoint, type ReplayAction } from "../../../session-replay.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { action, creation, feature, query, walkLedger, walkRecords, writerOf, type Actor, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { actsFor, DAY_MS, Empty, Id, keyPart, SessionId, SESSION_WALK_MAX, Sha256 } from "./shared.ts";

const REPLAY = "CF-SESSIONS-15";
export const REPLAY_RETENTION_MS = 7 * DAY_MS;

export interface ReplayData {
	readonly sessionId: string;
	readonly ckptId: string;
	readonly requestedBy: Surface;
	/** Whether the requester was an operator, who may replay another surface's session. */
	readonly operator: boolean;
	readonly eventsReplayed: number;
	readonly chainHeadHash: string;
	readonly actions: readonly ReplayAction[];
	readonly actionsOmitted: number;
	readonly brokenAt?: string;
	readonly refusal?: string;
}

const ReplayInput = z.strictObject({ session_id: SessionId, ckpt_id: Id, chain_head_hash: Sha256 });
type ReplayInput = z.infer<typeof ReplayInput>;

/** The session's events in chain order. Throws when the ledger cannot answer. */
async function chain(context: ServerContext, sessionId: string): Promise<SubstrateEvent[]> {
	const events: SubstrateEvent[] = [];
	for await (const event of walkLedger(context.deps, { session_id: sessionId }, SESSION_WALK_MAX)) events.push(event);
	return inChainOrder(events.reverse());
}

/** Whether the session is `surface`'s: it wrote the chain's first client-stamped event. Anyone may append to it later. */
function startedBy(events: readonly SubstrateEvent[], surface: Surface): boolean {
	for (const event of events) {
		const writer = writerOf(event);
		if (writer !== null && writer !== "server") return writer === surface;
	}
	return false;
}

type Verdict =
	| { readonly ok: true; readonly head: string; readonly eventsReplayed: number; readonly actions: readonly ReplayAction[]; readonly actionsOmitted: number }
	| { readonly ok: false; readonly reason: string; readonly brokenAt?: string };

/** What the ledger says of one replay request. Throws when it cannot answer. */
async function evaluate(context: ServerContext, data: Pick<ReplayData, "sessionId" | "ckptId" | "requestedBy" | "operator">): Promise<Verdict> {
	const events = await chain(context, data.sessionId);
	const first = events[0];
	if (first === undefined) return { ok: false, reason: "the session has no events" };
	// A read that did not reach the session's first event would present a part as the whole.
	if (first.prev !== null) return { ok: false, reason: "the chain is incomplete: its start is missing", brokenAt: first.id };
	const replayed = replayToCheckpoint(events, { checkpointId: data.ckptId });
	if (!replayed.ok) return { ok: false, reason: replayed.detail, ...(replayed.reason === "chain-broken" ? { brokenAt: replayed.brokenAt } : {}) };
	const { summary } = replayed;
	const folded = events.slice(0, summary.eventsReplayed);
	if (!data.operator && !startedBy(events, data.requestedBy)) return { ok: false, reason: "not your session" };
	const { substrate } = context.deps;
	for (const repo of new Set(folded.flatMap((event) => (event.repo === null ? [] : [event.repo])))) {
		if ((await substrate.scopedRepoRefusal("session_replay", data.requestedBy, repo, false)) !== null) return { ok: false, reason: "the session touched a repository you are not granted" };
	}
	return {
		ok: true,
		head: summary.chainHead.hash,
		eventsReplayed: summary.eventsReplayed,
		actions: summary.actions.map((entry) => ({ ...entry, summary: redact(entry.summary) })),
		actionsOmitted: summary.actionsOmitted,
	};
}

async function settle(context: ServerContext, key: string): Promise<void> {
	const ready = await context.features.act(REPLAY, key, "complete");
	if (!ready.ok && ready.code === "dataplane.refused") await context.features.act(REPLAY, key, "refuse");
}

const mine = (actor: Actor, data: ReplayData): boolean => actsFor(actor, data.requestedBy);

const replays = feature<ReplayData>({
	id: REPLAY,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.requestedBy,
	create: creation<ReplayData, ReplayInput>({
		role: "surface",
		input: ReplayInput,
		event: "sessions.replay.requested",
		key: (input, actor) => `${keyPart(input.session_id)}|${input.ckpt_id}|${input.chain_head_hash}|${actor.surface}`,
		data: ({ input, actor }) => ({ sessionId: input.session_id, ckptId: input.ckpt_id, requestedBy: actor.surface, operator: actor.isOperator, eventsReplayed: 0, chainHeadHash: input.chain_head_hash, actions: [], actionsOmitted: 0 }),
		effect: (context) => settle(context, context.record.key),
	}),
	actions: {
		complete: action<ReplayData, Record<string, never>>({
			from: ["requested"],
			to: "ready",
			role: "server",
			input: Empty,
			event: "sessions.replay.ready",
			async guard(context) {
				const verdict = await evaluate(context, context.record.data);
				return verdict.ok ? null : verdict.reason;
			},
			async data(context) {
				const verdict = await evaluate(context, context.record.data);
				if (!verdict.ok) throw new Error(verdict.reason);
				const { brokenAt: _broken, refusal: _refusal, ...data } = context.record.data;
				return { ...data, chainHeadHash: verdict.head, eventsReplayed: verdict.eventsReplayed, actions: verdict.actions, actionsOmitted: verdict.actionsOmitted };
			},
		}),
		refuse: action<ReplayData, Record<string, never>>({
			from: ["requested"],
			to: "refused",
			role: "server",
			input: Empty,
			event: "sessions.replay.refused",
			async guard(context) {
				return (await evaluate(context, context.record.data)).ok ? "the chain verifies and holds the checkpoint" : null;
			},
			async data(context) {
				const verdict = await evaluate(context, context.record.data);
				if (verdict.ok) throw new Error("the chain now verifies");
				return { ...context.record.data, refusal: verdict.reason, ...(verdict.brokenAt === undefined ? {} : { brokenAt: verdict.brokenAt }) };
			},
		}),
		retry: action<ReplayData, Record<string, never>>({
			from: ["refused"],
			to: "requested",
			role: "surface",
			input: Empty,
			event: "sessions.replay.requested",
			async guard(context) {
				const { data, updatedAt } = context.record;
				if (!mine(context.actor, data)) return "only the requester or an operator retries";
				const newest = (await context.deps.ledger({ session_id: data.sessionId, limit: 1 }))[0];
				return newest !== undefined && Date.parse(newest.ts) > Date.parse(updatedAt) ? null : "no events were stored since the refusal";
			},
			effect: (context) => settle(context, context.record.key),
		}),
		expire: action<ReplayData, Record<string, never>>({
			from: ["ready"],
			to: "expired",
			role: "server",
			input: Empty,
			guard: (context) => (context.deps.now().getTime() - Date.parse(context.record.updatedAt) >= REPLAY_RETENTION_MS ? null : "the retention period has not passed"),
			data: ({ record }) => ({ ...record.data, actions: [] }),
		}),
	},
	queries: {
		chain_head: query<{ session_id: string; repo?: string | undefined }>({
			role: "surface",
			input: z.strictObject({ session_id: SessionId, repo: z.string().max(200).optional() }),
			async run(context) {
				const events = await chain(context, context.input.session_id);
				const own = context.actor.isOperator || startedBy(events, context.actor.surface);
				return { chain_head_hash: own ? (events.at(-1)?.hash ?? null) : null };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for await (const record of walkRecords<ReplayData>(context, REPLAY, { state: ["requested", "ready"] })) {
				if (record.state === "requested") await settle(context, record.key);
				else await context.features.act(REPLAY, record.key, "expire");
			}
		},
	},
});

export const replayModules: readonly FeatureModule[] = [replays];
