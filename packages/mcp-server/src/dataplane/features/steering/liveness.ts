/** CF-STEERING-15 reconciled session liveness, CF-STEERING-16 operator tail of a session's tool activity. */
import { z } from "zod";
import { redact } from "../../../redact.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { LiveSessionMetadata } from "../../../planning/steering-sessions-store.ts";
import type { LivenessView, SessionTailSubscription } from "../../catalogue/steering.ts";
import { captureOf } from "../../receipts.ts";
import { action, creation, feature, query, walkLedger, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { controlOf } from "./control.ts";
import { ID, NONE, actionOf, ageMs, liveSessions, nowIso, records } from "./lib.ts";

const LIVENESS = "CF-STEERING-15";
const TAIL = "CF-STEERING-16";

export const LIVENESS_GRACE_MS = 5 * 60_000;
const DEFAULT_PRESENCE_TTL_S = 120;
export const TAIL_BUFFER = 100;

export type LivenessData = Omit<LivenessView, "verdict"> & {
	verdict: "live" | "quiet" | "lost" | "closed";
	surface: string;
	repo: string;
	/** The newest proof of life seen. It only moves forward. */
	lastProofAt: string;
	/** Sources that could not answer for this verdict. */
	missing: string[];
};

const presenceTtlMs = (deps: FeatureDeps): number => (deps.config.presence?.ttlS ?? DEFAULT_PRESENCE_TTL_S) * 1000;

const newest = (...times: (string | null | undefined)[]): string | null => {
	let latest: string | null = null;
	for (const time of times) if (typeof time === "string" && (latest === null || Date.parse(time) > Date.parse(latest))) latest = time;
	return latest;
};

interface Sources {
	lease: LiveSessionMetadata | null | undefined;
	presenceSeenAt: string | null;
	boardSeenAt: string | null;
	ledgerSeenAt: string | null;
	ended: boolean;
	missing: string[];
}

async function presenceSeen(deps: FeatureDeps, sessionId: string): Promise<{ at: string | null } | null> {
	try {
		const reply = await deps.substrate.presenceWho("substrate", {});
		const holders = reply.body["holders"];
		if (reply.status !== 200 || !Array.isArray(holders)) return null;
		let at: string | null = null;
		for (const holder of holders) {
			if (typeof holder !== "object" || holder === null) continue;
			const entry = holder as Record<string, unknown>;
			const published = entry["published_at"];
			if (entry["session_id"] === sessionId && typeof published === "string") at = newest(at, published);
		}
		return { at };
	} catch {
		return null;
	}
}

/** Reads every source. `lease` is undefined when the registry cannot answer and null when it holds no live lease. */
async function sources(deps: FeatureDeps, sessionId: string): Promise<Sources> {
	const sessions = await liveSessions(deps);
	const presence = await presenceSeen(deps, sessionId);
	// The newest page is enough: only the latest proof of life matters.
	const events = await deps.ledger({ session_id: sessionId, limit: 100 }).catch(() => null);
	// Undefined while reads of the SpacetimeDB board are not opted into, or it cannot answer.
	const board = await controlOf(deps)?.boardSession(sessionId);
	const missing: string[] = [];
	if (board === undefined) missing.push("spacetime-board");
	if (sessions === null) missing.push("lease-registry");
	if (presence === null) missing.push("presence");
	if (events === null) missing.push("ledger");
	let ledgerSeenAt: string | null = null;
	let ended = false;
	for (const event of events ?? []) {
		if (actionOf(event) === "steering.session_ended" || event.kind === "session.end") ended = true;
		// The server's own notes about a session are not the session being alive.
		else if (event.surface !== "substrate") ledgerSeenAt = newest(ledgerSeenAt, event.ts);
	}
	return {
		lease: sessions === null ? undefined : (sessions.find((session) => session.session_id === sessionId) ?? null),
		presenceSeenAt: presence?.at ?? null,
		boardSeenAt: board ? new Date(board.lastSeenMs).toISOString() : null,
		ledgerSeenAt,
		ended,
		missing,
	};
}

const proofOf = (found: Sources): string | null => newest(found.presenceSeenAt, found.boardSeenAt, found.ledgerSeenAt, found.lease?.last_seen_at);

/** Copies the verdict to `session_liveness`. */
function publish(deps: FeatureDeps, data: LivenessData): void {
	controlOf(deps)?.publishLiveness({
		sessionId: data.sessionId,
		surface: data.surface,
		repo: data.repo,
		verdict: data.verdict,
		observedAtMs: deps.now().getTime(),
		leaseExpiresAtMs: Date.parse(data.leaseExpiresAt),
		presenceSeenAtMs: data.presenceSeenAt === null ? null : Date.parse(data.presenceSeenAt),
		missing: data.missing,
	});
}

const refreshed = (data: LivenessData, found: Sources, verdict: LivenessData["verdict"]): LivenessData => ({
	...data,
	verdict,
	leaseExpiresAt: found.lease?.expires_at ?? data.leaseExpiresAt,
	presenceSeenAt: newest(data.presenceSeenAt, found.presenceSeenAt),
	boardSeenAt: newest(data.boardSeenAt, found.boardSeenAt),
	lastProofAt: newest(data.lastProofAt, proofOf(found)) ?? data.lastProofAt,
	missing: found.missing,
});

const observed = z.object({ observed_at: z.iso.datetime() });

const leaseGone = (deps: FeatureDeps, data: LivenessData, found: Sources): boolean =>
	found.lease === null || (found.lease === undefined && Date.parse(data.leaseExpiresAt) <= deps.now().getTime());

async function reassess(context: ServerContext, key: string): Promise<void> {
	const observed_at = nowIso(context.deps);
	const step = async (name: string): Promise<boolean> => (await context.features.act(LIVENESS, key, name, { observed_at })).ok;
	const record = await context.features.get<LivenessData>(LIVENESS, key);
	if (record === null) return;
	if (record.state === "live") {
		if (!(await step("close"))) await step("quiet");
	} else if (record.state === "quiet") {
		if (!(await step("revive"))) await step("lose");
	} else if (record.state === "lost") {
		await step("expire");
	}
}

export const liveness = feature<LivenessData>({
	id: LIVENESS,
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.surface,
	create: creation<LivenessData, { session_id: string }>({
		role: "surface",
		input: z.object({ session_id: ID }),
		key: (input) => input.session_id,
		guard: async ({ deps, input }) => ((await sources(deps, input.session_id)).lease ? null : "the lease registry knows no live session with this id"),
		data: async ({ deps, input }) => {
			const found = await sources(deps, input.session_id);
			const lease = found.lease;
			if (!lease) throw new Error("the lease disappeared between guard and record");
			return {
				sessionId: input.session_id,
				leaseExpiresAt: lease.expires_at,
				presenceSeenAt: found.presenceSeenAt,
				boardSeenAt: found.boardSeenAt,
				verdict: "live",
				surface: lease.surface,
				repo: lease.repo_id,
				lastProofAt: proofOf(found) ?? nowIso(deps),
				missing: found.missing,
			};
		},
		effect: async ({ deps, record }) => publish(deps, record.data),
		event: "session.liveness",
	}),
	actions: {
		quiet: action<LivenessData, { observed_at: string }>({
			from: ["live"],
			to: "quiet",
			role: "server",
			input: observed,
			guard: async ({ deps, record }) => {
				const found = await sources(deps, record.data.sessionId);
				if (leaseGone(deps, record.data, found)) return "the lease is not valid";
				const proof = newest(record.data.lastProofAt, found.presenceSeenAt, found.boardSeenAt, found.ledgerSeenAt) ?? record.data.lastProofAt;
				return ageMs(deps, proof) > presenceTtlMs(deps) ? null : "presence has not lapsed";
			},
			data: async ({ deps, record }) => refreshed(record.data, await sources(deps, record.data.sessionId), "quiet"),
			effect: async ({ deps, moved }) => publish(deps, moved.data),
			event: "session.liveness",
		}),
		revive: action<LivenessData, { observed_at: string }>({
			from: ["quiet"],
			to: "live",
			role: "server",
			input: observed,
			guard: async ({ deps, record }) => {
				const proof = proofOf(await sources(deps, record.data.sessionId));
				if (proof === null || Date.parse(proof) <= Date.parse(record.data.lastProofAt)) return "no newer proof of life";
				return ageMs(deps, proof) <= presenceTtlMs(deps) ? null : "the proof of life is already stale";
			},
			data: async ({ deps, record }) => refreshed(record.data, await sources(deps, record.data.sessionId), "live"),
			effect: async ({ deps, moved }) => publish(deps, moved.data),
			event: "session.liveness",
		}),
		lose: action<LivenessData, { observed_at: string }>({
			from: ["quiet"],
			to: "lost",
			role: "server",
			input: observed,
			guard: ({ deps, record }) => (ageMs(deps, record.data.lastProofAt) > presenceTtlMs(deps) + LIVENESS_GRACE_MS ? null : "the grace window has not passed"),
			data: async ({ deps, record }) => refreshed(record.data, await sources(deps, record.data.sessionId), "lost"),
			effect: async ({ deps, moved }) => publish(deps, moved.data),
			event: "session.liveness",
		}),
		close: action<LivenessData, { observed_at: string }>({
			from: ["live"],
			to: "closed",
			role: "server",
			input: observed,
			guard: async ({ deps, record }) => ((await sources(deps, record.data.sessionId)).ended ? null : "the session has not closed"),
			data: ({ record }) => ({ ...record.data, verdict: "closed" }),
			effect: async ({ deps, moved }) => publish(deps, moved.data),
			event: "session.liveness",
		}),
		expire: action<LivenessData, { observed_at: string }>({
			from: ["lost"],
			to: "closed",
			role: "server",
			input: observed,
			guard: async ({ deps, record }) => (leaseGone(deps, record.data, await sources(deps, record.data.sessionId)) ? null : "the lease has not expired"),
			data: ({ record }) => ({ ...record.data, verdict: "closed" }),
			effect: async ({ deps, moved }) => publish(deps, moved.data),
			event: "session.liveness",
		}),
	},
	observe: {
		wants: (event) => event.session_id?.startsWith("ls_") === true,
		handle: async (event, context) => {
			if (event.session_id !== null) await reassess(context, event.session_id);
		},
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			for (const record of await records<LivenessData>(context, LIVENESS, { state: ["live", "quiet", "lost"] })) await reassess(context, record.key);
		},
	},
});

export type TailData = SessionTailSubscription & {
	harnessSessionId: string | null;
	/** The reader is known to have read up to here. */
	readTo: string;
};

interface TailEntry {
	at: string;
	tool: string;
	outcome: string;
	args_keys: string[];
	summary: string | null;
}

/** Where each reader's last poll ended. The poll itself moves nothing, so the agent is never slowed. */
const cursors = new WeakMap<object, Map<string, string>>();

function cursorsOf(deps: FeatureDeps): Map<string, string> {
	let map = cursors.get(deps.substrate);
	if (map === undefined) {
		map = new Map();
		cursors.set(deps.substrate, map);
	}
	return map;
}

/** The session's receipts after `after`, newest first. Throws when the ledger cannot be read. */
async function receiptsAfter(deps: FeatureDeps, data: TailData, after: string): Promise<SubstrateEvent[]> {
	const found: SubstrateEvent[] = [];
	for (const session of [data.sessionId, data.harnessSessionId]) {
		if (session === null) continue;
		found.push(...(await Array.fromAsync(walkLedger(deps, { session_id: session, since: after, kind: "tool.call" }))));
	}
	return found.filter((event) => captureOf(event) !== null && Date.parse(event.ts) > Date.parse(after)).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
}

const unread = async (deps: FeatureDeps, data: TailData, after: string): Promise<number> => (await receiptsAfter(deps, data, after)).length;

function entryOf(event: SubstrateEvent): TailEntry {
	const capture = captureOf(event);
	return {
		at: event.ts,
		tool: redact(capture?.tool ?? ""),
		outcome: capture?.outcome ?? "",
		args_keys: (capture?.args_keys ?? []).map((key) => redact(key)),
		summary: capture?.summary === undefined ? null : redact(capture.summary),
	};
}

const isLive = async (deps: FeatureDeps, sessionId: string): Promise<boolean | null> => {
	const sessions = await liveSessions(deps);
	return sessions === null ? null : sessions.some((session) => session.session_id === sessionId);
};

const tailKey = (sessionId: string, operator: string, fromSequence: number): string => `${sessionId}:${operator}:${fromSequence}`;

/** Pushes one receipt to `session_tail` for every session an open subscription follows it under. */
async function pushTail(event: SubstrateEvent, context: ServerContext): Promise<void> {
	const control = controlOf(context.deps);
	if (control === null || event.session_id === null || captureOf(event) === null) return;
	const open = await records<TailData>(context, TAIL, { state: ["streaming", "lagging"] });
	const followed = new Set(open.filter(({ data }) => data.sessionId === event.session_id || data.harnessSessionId === event.session_id).map(({ data }) => data.sessionId));
	if (followed.size === 0) return;
	const entry = entryOf(event);
	for (const sessionId of followed) {
		control.appendTail({ sessionId, receiptId: event.id, atMs: Date.parse(entry.at), tool: entry.tool, outcome: entry.outcome, argsKeys: entry.args_keys, summary: entry.summary });
	}
}

export const sessionTail = feature<TailData>({
	id: TAIL,
	create: creation<TailData, { session_id: string; from_sequence: number; harness_session_id?: string | undefined }>({
		role: "operator",
		input: z.object({ session_id: ID, from_sequence: z.number().int().nonnegative(), harness_session_id: ID.optional() }),
		key: (input, actor) => tailKey(input.session_id, actor.surface, input.from_sequence),
		data: ({ deps, input, actor }) => ({
			sessionId: input.session_id,
			operator: actor.surface,
			fromSequence: input.from_sequence,
			dropped: 0,
			harnessSessionId: input.harness_session_id ?? null,
			readTo: nowIso(deps),
		}),
	}),
	actions: {
		start: action<TailData, unknown>({
			from: ["requested"],
			to: "streaming",
			role: "operator",
			input: NONE,
			guard: async ({ deps, record }) => ((await isLive(deps, record.data.sessionId)) === true ? null : "the session is not live"),
			event: "session.tail.opened",
		}),
		overflow: action<TailData, { after: string }>({
			from: ["streaming"],
			to: "lagging",
			role: "operator",
			input: z.object({ after: z.iso.datetime() }),
			guard: async ({ deps, record, input }) => ((await unread(deps, record.data, input.after)) > TAIL_BUFFER ? null : "the buffer has not overflowed"),
			data: async ({ deps, record, input }) => ({ ...record.data, readTo: input.after, dropped: record.data.dropped + (await unread(deps, record.data, input.after)) - TAIL_BUFFER }),
		}),
		catch_up: action<TailData, { up_to: string }>({
			from: ["lagging"],
			to: "streaming",
			role: "operator",
			input: z.object({ up_to: z.iso.datetime() }),
			guard: async ({ deps, record, input }) => ((await unread(deps, record.data, input.up_to)) <= TAIL_BUFFER ? null : "the reader has not caught up"),
			data: ({ record, input }) => ({ ...record.data, readTo: input.up_to }),
		}),
		end: action<TailData, unknown>({
			from: ["streaming"],
			to: "ended",
			role: "operator",
			input: NONE,
			guard: async ({ deps, record, actor }) => {
				if (actor.isServer) return (await isLive(deps, record.data.sessionId)) === false ? null : "the session is still live";
				return actor.surface === record.data.operator ? null : "only its operator closes a subscription";
			},
			effect: async (context) => {
				const sessionId = context.record.data.sessionId;
				const open = await records<TailData>(context, TAIL, { state: ["streaming", "lagging"] });
				if (!open.some(({ data }) => data.sessionId === sessionId)) controlOf(context.deps)?.closeTail(sessionId);
			},
			event: "session.tail.closed",
		}),
	},
	queries: {
		/** Redacted summaries from the receipts, never arguments. Entries past the buffer are counted, not sent. */
		poll: query<{ session_id: string; from_sequence: number; after?: string | undefined }>({
			role: "operator",
			input: z.object({ session_id: ID, from_sequence: z.number().int().nonnegative(), after: z.iso.datetime().optional() }),
			run: async (context) => {
				const { input, actor, deps } = context;
				const key = tailKey(input.session_id, actor.surface, input.from_sequence);
				const record = await context.features.get<TailData>(TAIL, key);
				if (record === null || (record.state !== "streaming" && record.state !== "lagging")) return { open: false };
				const after = input.after ?? record.data.readTo;
				const found = await receiptsAfter(deps, record.data, after);
				const shown = found.slice(0, TAIL_BUFFER).reverse();
				cursorsOf(deps).set(key, shown.at(-1)?.ts ?? after);
				return { open: true, state: record.state, entries: shown.map(entryOf), dropped: record.data.dropped + (record.state === "streaming" ? found.length - shown.length : 0) };
			},
		}),
	},
	observe: {
		wants: (event) => event.kind === "tool.call",
		handle: pushTail,
	},
	sweep: {
		everySeconds: 5,
		run: async (context) => {
			for (const record of await records<TailData>(context, TAIL, { state: ["streaming", "lagging"] })) {
				const cursor = cursorsOf(context.deps).get(record.key) ?? record.data.readTo;
				if (record.state === "lagging") await context.features.act(TAIL, record.key, "catch_up", { up_to: cursor });
				else if (!(await context.features.act(TAIL, record.key, "end")).ok) await context.features.act(TAIL, record.key, "overflow", { after: cursor });
			}
		},
	},
});

export const LIVENESS_MODULES: readonly FeatureModule[] = [liveness, sessionTail];
