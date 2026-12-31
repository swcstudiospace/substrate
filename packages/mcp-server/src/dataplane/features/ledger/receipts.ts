/**
 * CF-LEDGER-01 chained tool-call receipts, CF-LEDGER-02 sequence gaps and CF-LEDGER-15 spool reconciliation:
 * everything that is read back from the `tool.receipt` events of a session.
 */
import { z } from "zod";
import { sha256Hex } from "../../../event.ts";
import { SURFACES, type SubstrateEvent, type Surface } from "../../../types.ts";
import type { SequenceGap, SpoolManifest, ToolReceipt } from "../../catalogue/ledger.ts";
import { CAPTURE_LIMITS, receiptId, TOOL_OUTCOMES, TOOL_RECEIPT_ACTION, SPOOL_MANIFEST_ACTION, spoolTip, type ToolOutcome } from "../../contracts.ts";
import { captureOf } from "../../receipts.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext, walkLedger, walkRecords, writerOf } from "../../engine/types.ts";
import { budgetedRotation, deadline } from "../rotation.ts";
import { allRecords, anchoredHour, anchorGate, foreignSession, locate, noInput, refusal, sessionEnded, sessionEvents, sessionOwner, short, step, surfaceWriter, zDigest, zId, zRepo } from "./common.ts";

/** Receipts waiting for the ledger beyond this many are dropped, oldest first. */
export const QUEUE_CAPACITY = 256;
/** A missing sequence is a gap once a later one has been in the ledger this long. */
export const REORDER_WINDOW_MS = 120_000;
export const REPLAY_WINDOW_MS = 7 * 24 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

export interface ReceiptData extends ToolReceipt {
	outcome: ToolOutcome;
	durationMs: number;
	argsKeys: string[];
	repo: string | null;
	callSeq: number | null;
}

const captureInput = z.strictObject({
	session_id: zId,
	call_id: z.string().min(1).max(CAPTURE_LIMITS.id),
	tool: z.string().min(1).max(CAPTURE_LIMITS.tool),
	outcome: z.enum(TOOL_OUTCOMES),
	started_at: z.iso.datetime(),
	duration_ms: z.number().min(0).max(CAPTURE_LIMITS.durationMs),
	args_digest: zDigest,
	args_keys: z.array(z.string().min(1).max(CAPTURE_LIMITS.key)).max(CAPTURE_LIMITS.argsKeys),
	result_digest: zDigest.optional(),
	/** The client's own count of its calls in the session, from 1. */
	call_seq: z.number().int().min(1).max(1_000_000_000).optional(),
	repo: zRepo.optional(),
	/** Honoured for the server only: the surface a hook's event already carries. */
	surface: z.enum(SURFACES).optional(),
});
type Capture = z.infer<typeof captureInput>;

const receiptKey = (sessionId: string, callId: string): string => `${short(sessionId)}:${sha256Hex(callId).slice(0, 32)}`;

/** A receipt event whose surface is the one that really appended it. */
const stamped = (event: SubstrateEvent): boolean => captureOf(event) !== null && surfaceWriter(writerOf(event)) === event.surface;

/** The session's receipts as its owner wrote them; another surface's say nothing about it. */
async function receiptEvents(deps: FeatureDeps, sessionId: string): Promise<SubstrateEvent[]> {
	const owner = await sessionOwner(deps, sessionId);
	return (await sessionEvents(deps, sessionId, TOOL_RECEIPT_ACTION)).filter((event) => stamped(event) && event.surface === owner);
}

async function receiptEvent(deps: FeatureDeps, data: ReceiptData): Promise<SubstrateEvent | null> {
	for await (const event of walkLedger(deps, { session_id: data.sessionId, action: TOOL_RECEIPT_ACTION }, Number.POSITIVE_INFINITY)) {
		const capture = captureOf(event);
		if (capture?.call_id === data.toolCallId && capture.tool === data.tool && capture.args_digest === data.argsDigest && stamped(event) && event.surface === data.surface) return event;
	}
	return null;
}

const CHAINED_EVENT_CAP = 256;
const CHAINED_EVENT_TTL_MS = 60_000;
type ChainedEvent = { event: SubstrateEvent; at: number };
/** Receipt events just appended or found, per ledger client, so chain's guard and data do not walk the ledger again. */
const chainedEvents = new WeakMap<object, Map<string, ChainedEvent>>();
/** The receipt the cached event belongs to: a hit for a different receipt's data must not be reused. */
const chainedEventKey = (record: FeatureRecord<ReceiptData>): string =>
	`${record.feature}:${record.key}:${record.version}:${record.data.sessionId}:${record.data.toolCallId}:${record.data.tool}:${record.data.argsDigest}:${record.data.surface}`;

function chainedEntry(deps: FeatureDeps, create: boolean): Map<string, ChainedEvent> | undefined {
	const client = deps.substrate.greptime;
	if (client === null || client === undefined) return undefined;
	let entries = chainedEvents.get(client);
	if (entries === undefined && create) {
		entries = new Map();
		chainedEvents.set(client, entries);
	}
	return entries;
}

function remember(deps: FeatureDeps, record: FeatureRecord<ReceiptData>, event: SubstrateEvent): void {
	const entries = chainedEntry(deps, true);
	if (entries === undefined) return;
	const key = chainedEventKey(record);
	if (!entries.has(key) && entries.size >= CHAINED_EVENT_CAP) entries.delete(entries.keys().next().value ?? "");
	entries.set(key, { event, at: deps.now().getTime() });
}

/** The live cached entry for this record's receipt data, or undefined when absent, expired or from a clock that moved back. */
function liveChained(deps: FeatureDeps, record: FeatureRecord<ReceiptData>): ChainedEvent | undefined {
	const hit = chainedEntry(deps, false)?.get(chainedEventKey(record));
	if (hit === undefined) return undefined;
	const age = deps.now().getTime() - hit.at;
	return age >= 0 && age < CHAINED_EVENT_TTL_MS ? hit : undefined;
}

function peek(deps: FeatureDeps, record: FeatureRecord<ReceiptData>): SubstrateEvent | undefined {
	return liveChained(deps, record)?.event;
}

function take(deps: FeatureDeps, record: FeatureRecord<ReceiptData>): SubstrateEvent | undefined {
	const entries = chainedEntry(deps, false);
	if (entries === undefined) return undefined;
	const event = liveChained(deps, record)?.event;
	entries.delete(chainedEventKey(record));
	return event;
}

/** Puts the receipt on the session chain unless it is there, then moves the record. A ledger that is down leaves it queued. */
async function deliver(context: ServerContext, record: FeatureRecord<ReceiptData>): Promise<void> {
	const data = record.data;
	let event: SubstrateEvent;
	try {
		const found = await receiptEvent(context.deps, data);
		if (found !== null) {
			event = found;
		} else {
			const result = await context.deps.substrate.emit({
				surface: data.surface as Surface,
				kind: "tool.call",
				summary: `tool receipt: ${data.tool}`,
				session_id: data.sessionId,
				...(data.repo === null ? {} : { repo: data.repo }),
				action: TOOL_RECEIPT_ACTION,
				idempotency_key: `tcr:${receiptId(data.surface, data.sessionId, data.toolCallId)}`,
				payload: {
					action: TOOL_RECEIPT_ACTION,
					call_id: data.toolCallId,
					tool: data.tool,
					outcome: data.outcome,
					started_at: data.ts,
					duration_ms: data.durationMs,
					args_digest: data.argsDigest,
					args_keys: data.argsKeys,
					...(data.resultDigest === null ? {} : { result_digest: data.resultDigest }),
					...(data.callSeq === null ? {} : { call_seq: data.callSeq }),
				},
			}, { writer: data.surface as Surface });
			if (!result.stored) return;
			event = result.event;
		}
		remember(context.deps, record, event);
	} catch {
		return;
	}
	await context.features.act("CF-LEDGER-01", record.key, "chain");
}

async function dropOverflow(context: ServerContext): Promise<void> {
	const queued = await context.features.list<ReceiptData>("CF-LEDGER-01", { state: "observed", limit: 500 });
	if (queued.length <= QUEUE_CAPACITY) return;
	const oldest = queued.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, queued.length - QUEUE_CAPACITY);
	for (const record of oldest) await context.features.act("CF-LEDGER-01", record.key, "drop");
}

/** Per run, how long the ledger reads of each state may take; the queue is bounded, so a run may take all of it. */
const CHAINED_PER_RUN = 100;
const RECEIPT_BUDGET_MS = 20_000;
const queuedReceipts = budgetedRotation<ReceiptData>("CF-LEDGER-01", { state: "observed" }, QUEUE_CAPACITY);
const chainedReceipts = budgetedRotation<ReceiptData>("CF-LEDGER-01", { state: "chained" }, CHAINED_PER_RUN);

export const receipts: FeatureModule = feature<ReceiptData>({
	id: "CF-LEDGER-01",
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.surface,
	create: creation<ReceiptData, Capture>({
		role: "surface",
		input: captureInput,
		key: (input) => receiptKey(input.session_id, input.call_id),
		repo: (input) => input.repo,
		guard: ({ deps, actor, input }) =>
			// An unreadable ledger never blocks the capture: it is queued and replayed.
			actor.isServer ? null : foreignSession(deps, actor.surface, input.session_id).catch(() => null),
		data: ({ input, actor }) => {
			const surface = actor.isServer ? (input.surface ?? actor.surface) : actor.surface;
			return {
				eventId: "",
				hash: "",
				prev: null,
				sessionId: input.session_id,
				toolCallId: input.call_id,
				surface,
				tool: input.tool,
				argsDigest: input.args_digest,
				resultDigest: input.result_digest ?? null,
				ts: input.started_at,
				outcome: input.outcome,
				durationMs: input.duration_ms,
				argsKeys: input.args_keys,
				repo: input.repo ?? null,
				callSeq: input.call_seq ?? null,
			};
		},
		effect: async (context) => {
			await deliver(context, context.record);
			await dropOverflow(context);
		},
	}),
	actions: {
		chain: action<ReceiptData, unknown>({
			from: ["observed"],
			to: "chained",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) =>
				refusal(async () => {
					if (peek(deps, record) !== undefined) return null;
					const found = await receiptEvent(deps, record.data);
					if (found !== null) {
						remember(deps, record, found);
						return null;
					}
					return "the ledger has not appended this receipt";
				}),
			data: async ({ deps, record }) => {
				const event = take(deps, record) ?? (await receiptEvent(deps, record.data));
				if (event === null) throw new Error("the receipt event is gone from the ledger");
				return { ...record.data, eventId: event.id, hash: event.hash, prev: event.prev };
			},
		}),
		drop: action<ReceiptData, unknown>({
			from: ["observed"],
			to: "dropped",
			role: "server",
			input: noInput,
			guard: async ({ features, record }) => {
				const queued = await features.list<ReceiptData>("CF-LEDGER-01", { state: "observed", limit: 500 });
				const newer = queued.filter((other) => other.createdAt > record.createdAt).length;
				return queued.length > QUEUE_CAPACITY && newer >= QUEUE_CAPACITY ? null : "the capture queue has room";
			},
		}),
		anchor: action<ReceiptData, unknown>({
			from: ["chained"],
			to: "anchored",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) =>
				refusal(async () => {
					const found = await locate(deps, record.data.eventId, [record.data.ts, record.updatedAt]);
					if (found === null || found.leaves[found.index]?.hash !== record.data.hash) return "the receipt's ingest hour is not readable yet";
					return (await anchoredHour(deps, found.periodMs)) === null ? "its hour root has not landed on chain" : null;
				}),
		}),
	},
	queries: {
		counts: {
			role: "surface",
			input: noInput,
			run: async (context) => {
				const counts: Record<string, number> = { observed: 0, chained: 0, anchored: 0, dropped: 0 };
				for await (const record of walkRecords(context, "CF-LEDGER-01", {}, Number.POSITIVE_INFINITY)) counts[record.state] = (counts[record.state] ?? 0) + 1;
				return counts;
			},
		},
	},
	observe: {
		wants: (event) => event.session_id !== null && stamped(event),
		handle: async (event, context) => {
			const capture = captureOf(event);
			if (capture === null || event.session_id === null) return;
			const existing = await context.features.get<ReceiptData>("CF-LEDGER-01", receiptKey(event.session_id, capture.call_id));
			if (existing !== null) {
				if (existing.state === "observed") await context.features.act("CF-LEDGER-01", existing.key, "chain");
				return;
			}
			if ((await foreignSession(context.deps, event.surface, event.session_id)) !== null) return;
			const seq = event.payload["call_seq"];
			await context.features.create("CF-LEDGER-01", {
				session_id: event.session_id,
				call_id: capture.call_id,
				tool: capture.tool,
				outcome: capture.outcome,
				started_at: new Date(capture.started_at).toISOString(),
				duration_ms: capture.duration_ms,
				args_digest: capture.args_digest,
				args_keys: capture.args_keys,
				...(capture.result_digest === undefined ? {} : { result_digest: capture.result_digest }),
				...(typeof seq === "number" && Number.isInteger(seq) && seq > 0 ? { call_seq: seq } : {}),
				...(event.repo === null ? {} : { repo: event.repo }),
				surface: event.surface,
			});
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			await queuedReceipts(context, deadline(context.deps, RECEIPT_BUDGET_MS), (record) => deliver(context, record));
			const anchorable = anchorGate(context.deps);
			await chainedReceipts(context, deadline(context.deps, RECEIPT_BUDGET_MS), async (record) => {
				if (await anchorable([record.data.ts, record.updatedAt])) await context.features.act("CF-LEDGER-01", record.key, "anchor");
			});
		},
	},
	observedEvents: ["tool.call"],
});

// --- CF-LEDGER-02 ---

/**
 * The start of the last successful gaps sweep. The first run after a process start (or after a failed run, since it
 * only advances on success) walks the whole DAY_MS window. Later runs start REORDER_WINDOW_MS before the previous
 * sweep, because a receipt whose check first matures at cutoff = now - REORDER_WINDOW_MS may lie that far back; the
 * 60 s period is well below that window. Sessions with open gaps are always walked.
 */
let sweptTo: number | null = null;

const callSeq = (event: SubstrateEvent): number | null => {
	const seq = event.payload["call_seq"];
	return typeof seq === "number" && Number.isInteger(seq) && seq > 0 ? seq : null;
};

function sequences(events: readonly SubstrateEvent[]): Map<number, string> {
	const seen = new Map<number, string>();
	for (const event of events) {
		const seq = callSeq(event);
		if (seq !== null) seen.set(seq, event.ts);
	}
	return seen;
}

/** Interior holes whose following receipt is at least the reorder window old; a closed session waits for nothing. */
function holes(seen: ReadonlyMap<number, string>, cutoffMs: number): Array<{ from: number; to: number }> {
	const ordered = [...seen.keys()].sort((a, b) => a - b);
	const found: Array<{ from: number; to: number }> = [];
	for (let i = 1; i < ordered.length; i++) {
		const before = ordered[i - 1] ?? 0;
		const after = ordered[i] ?? 0;
		if (after - before > 1 && Date.parse(seen.get(after) ?? "") <= cutoffMs) found.push({ from: before + 1, to: after - 1 });
	}
	return found;
}

async function filled(deps: FeatureDeps, gap: SequenceGap): Promise<boolean> {
	const seen = sequences(await receiptEvents(deps, gap.sessionId));
	let present = 0;
	for (const seq of seen.keys()) if (seq >= gap.fromSeq && seq <= gap.toSeq) present += 1;
	return present === gap.toSeq - gap.fromSeq + 1;
}

const gapInput = z.strictObject({ session_id: zId, from_seq: z.number().int().min(1), to_seq: z.number().int().min(1), repo: zRepo.optional() });
type GapInput = z.infer<typeof gapInput>;

async function detect(context: ServerContext, sessionId: string): Promise<void> {
	const ended = await sessionEnded(context.deps, sessionId);
	const cutoff = context.deps.now().getTime() - (ended ? 0 : REORDER_WINDOW_MS);
	const keyPrefix = `${short(sessionId)}:`;
	const known = await allRecords<SequenceGap>(context, "CF-LEDGER-02", { keyPrefix });
	const events = await receiptEvents(context.deps, sessionId);
	const repo = events.find((event) => event.repo !== null)?.repo ?? null;
	for (const hole of holes(sequences(events), ended ? Number.POSITIVE_INFINITY : cutoff)) {
		if (known.some((gap) => gap.data.fromSeq <= hole.to && hole.from <= gap.data.toSeq)) continue;
		await context.features.create("CF-LEDGER-02", { session_id: sessionId, from_seq: hole.from, to_seq: hole.to, ...(repo === null ? {} : { repo }) });
	}
	for (const gap of await allRecords(context, "CF-LEDGER-02", { keyPrefix, state: ["open", "confirmed-lost"] })) {
		await step(context.features, "CF-LEDGER-02", gap.key, ended && gap.state === "open" ? ["fill", "lose"] : ["fill"]);
	}
}

export const gaps: FeatureModule = feature<SequenceGap>({
	id: "CF-LEDGER-02",
	read: "surface",
	create: creation<SequenceGap, GapInput>({
		role: "server",
		input: gapInput,
		key: (input) => `${short(input.session_id)}:${input.from_seq}:${input.to_seq}`,
		repo: (input) => input.repo,
		guard: ({ deps, input }) =>
			refusal(async () => {
				const ended = await sessionEnded(deps, input.session_id);
				const cutoff = ended ? Number.POSITIVE_INFINITY : deps.now().getTime() - REORDER_WINDOW_MS;
				const real = holes(sequences(await receiptEvents(deps, input.session_id)), cutoff).some((hole) => hole.from === input.from_seq && hole.to === input.to_seq);
				return real ? null : "the stored sequences show no such gap";
			}),
		data: ({ deps, input }) => ({ sessionId: input.session_id, fromSeq: input.from_seq, toSeq: input.to_seq, foundAt: deps.now().toISOString() }),
		event: "ledger.gap.opened",
	}),
	actions: {
		fill: action<SequenceGap, unknown>({
			from: ["open", "confirmed-lost"],
			to: "filled",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) => refusal(async () => ((await filled(deps, record.data)) ? null : "the missing sequences have not arrived")),
			event: "ledger.gap.filled",
		}),
		lose: action<SequenceGap, unknown>({
			from: ["open"],
			to: "confirmed-lost",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) =>
				refusal(async () => {
					if (!(await sessionEnded(deps, record.data.sessionId))) return "the session is still open";
					return (await filled(deps, record.data)) ? "the missing sequences have arrived" : null;
				}),
		}),
	},
	observe: {
		wants: (event) => event.session_id !== null && (event.kind === "session.end" || (event.kind === "tool.call" && event.payload["call_seq"] !== undefined)),
		handle: async (event, context) => {
			if (event.session_id === null) return;
			if (event.kind !== "session.end") {
				const active = await allRecords<SequenceGap>(context, "CF-LEDGER-02", { keyPrefix: `${short(event.session_id)}:`, state: ["open", "confirmed-lost"] });
				if (active.length === 0) return;
			}
			await detect(context, event.session_id);
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			const now = context.deps.now().getTime();
			const floor = now - DAY_MS;
			const from = sweptTo === null ? floor : Math.max(floor, sweptTo - REORDER_WINDOW_MS);
			const since = new Date(from).toISOString();
			const sessions = new Set<string | null>();
			for await (const event of walkLedger(context.deps, { action: TOOL_RECEIPT_ACTION, since })) sessions.add(event.session_id);
			for await (const gap of walkRecords<SequenceGap>(context, "CF-LEDGER-02", { state: "open" })) sessions.add(gap.data.sessionId);
			for (const session of sessions) if (session !== null) await detect(context, session);
			sweptTo = now;
		},
	},
});

// --- CF-LEDGER-15 ---

export interface SpoolData extends SpoolManifest {
	/** The surface whose session the manifest is about. */
	writer: Surface;
	flag: "unsent" | "tip-mismatch" | null;
}

const manifestInput = z.strictObject({
	session_id: zId,
	client_id: z.string().min(1).max(100),
	issued: z.number().int().min(1).max(1_000_000),
	acknowledged: z.number().int().min(0).max(1_000_000),
	tip_hash: zDigest,
	repo: zRepo.optional(),
	/** Honoured for the server only: the surface that sent the manifest. */
	surface: z.enum(SURFACES).optional(),
});
type ManifestInput = z.infer<typeof manifestInput>;

/** What the server holds for a session: how many distinct calls, and the tip of the last one. */
async function held(deps: FeatureDeps, sessionId: string): Promise<{ count: number; tip: string | null }> {
	const events = await receiptEvents(deps, sessionId);
	const calls = new Map<string, { digest: string; order: number }>();
	for (const event of events) {
		const capture = captureOf(event);
		if (capture !== null) calls.set(capture.call_id, { digest: capture.args_digest, order: callSeq(event) ?? Date.parse(capture.started_at) });
	}
	let tip: string | null = null;
	let last = Number.NEGATIVE_INFINITY;
	for (const [callId, call] of calls) {
		if (call.order < last) continue;
		last = call.order;
		tip = spoolTip(callId, call.digest);
	}
	return { count: calls.size, tip };
}

async function settle(context: ServerContext, sessionId: string): Promise<void> {
	for (const manifest of await allRecords(context, "CF-LEDGER-15", { keyPrefix: `${short(sessionId)}:`, state: ["collecting", "short"] })) {
		await step(context.features, "CF-LEDGER-15", manifest.key, manifest.state === "collecting" ? ["reconcile", "short"] : ["reconcile", "abandon"]);
	}
}

export const spool: FeatureModule = feature<SpoolData>({
	id: "CF-LEDGER-15",
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.writer,
	create: creation<SpoolData, ManifestInput>({
		role: "surface",
		input: manifestInput,
		key: (input) => `${short(input.session_id)}:${input.client_id}:${input.issued}`,
		repo: (input) => input.repo,
		guard: ({ deps, actor, input }) => (actor.isServer ? null : refusal(() => foreignSession(deps, actor.surface, input.session_id))),
		data: ({ input, actor }) => ({
			writer: actor.isServer ? (input.surface ?? actor.surface) : actor.surface,
			sessionId: input.session_id,
			clientId: input.client_id,
			issued: input.issued,
			acknowledged: input.acknowledged,
			tipHash: input.tip_hash,
			flag: null,
		}),
		effect: async (context) => {
			await step(context.features, "CF-LEDGER-15", context.record.key, ["reconcile", "short"]);
		},
	}),
	actions: {
		reconcile: action<SpoolData, unknown>({
			from: ["collecting", "short"],
			to: "reconciled",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) =>
				refusal(async () => {
					const server = await held(deps, record.data.sessionId);
					if (server.count !== record.data.issued) return `the ledger holds ${server.count} of ${record.data.issued} issued receipts`;
					return server.tip === record.data.tipHash ? null : "the tips differ";
				}),
			data: ({ record }) => ({ ...record.data, acknowledged: record.data.issued, flag: null }),
			event: "ledger.spool.reconciled",
		}),
		short: action<SpoolData, unknown>({
			from: ["collecting"],
			to: "short",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) =>
				refusal(async () => {
					if (!(await sessionEnded(deps, record.data.sessionId))) return "the session has not ended";
					const server = await held(deps, record.data.sessionId);
					return server.count === record.data.issued && server.tip === record.data.tipHash ? "nothing is missing" : null;
				}),
			data: async ({ deps, record }) => {
				const server = await held(deps, record.data.sessionId);
				return { ...record.data, acknowledged: Math.min(server.count, record.data.issued), flag: server.count >= record.data.issued ? "tip-mismatch" : "unsent" };
			},
			event: "ledger.spool.short",
		}),
		abandon: action<SpoolData, unknown>({
			from: ["short"],
			to: "abandoned",
			role: "server",
			input: noInput,
			guard: ({ deps, record }) => (deps.now().getTime() - Date.parse(record.updatedAt) >= REPLAY_WINDOW_MS ? null : "the replay window is still open"),
		}),
	},
	observe: {
		wants: (event) => event.session_id !== null && (event.kind === "session.end" || event.payload["action"] === SPOOL_MANIFEST_ACTION || captureOf(event) !== null),
		handle: async (event, context) => {
			if (event.session_id === null) return;
			const writer = surfaceWriter(writerOf(event));
			if (event.payload["action"] === SPOOL_MANIFEST_ACTION && writer !== null && (await foreignSession(context.deps, writer, event.session_id)) === null) {
				const { client_id, issued, acknowledged, tip_hash } = event.payload;
				const parsed = manifestInput.safeParse({ session_id: event.session_id, client_id, issued, acknowledged, tip_hash, surface: writer, ...(event.repo === null ? {} : { repo: event.repo }) });
				if (parsed.success) await context.features.create("CF-LEDGER-15", parsed.data);
			}
			await settle(context, event.session_id);
		},
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			const waiting = await allRecords<SpoolData>(context, "CF-LEDGER-15", { state: ["collecting", "short"] });
			for (const session of new Set(waiting.map((record) => record.data.sessionId))) await settle(context, session);
		},
	},
});
