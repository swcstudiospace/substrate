/** CF-STEERING-06 tool-boundary checkpoints, CF-STEERING-07 enforced pause with violation detection. */
import { z } from "zod";
import type { SteeringRecord } from "../../../planning/steering.ts";
import { STEERING_QUEUED_ACTION } from "../../../planning/steering-delivery.ts";
import type { PauseGate, ToolBoundaryCheckpoint } from "../../catalogue/steering.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { mutatingTool } from "../../contracts.ts";
import { heldByContention } from "./contention.ts";
import {
	ID, BINDING, NONE, actionOf, held, inboxOf, isMutation, liveSessions, nowIso, readLedger, records, sessionProof, text,
} from "./lib.ts";

const CHECKPOINT = "CF-STEERING-06";
const GATE = "CF-STEERING-07";

export type CheckpointData = ToolBoundaryCheckpoint & {
	tool: string;
	harnessSessionId: string | null;
	/** False when the hook ran the call without asking, or there is no inbox to ask. */
	checked: boolean;
	createdAt: string;
	directives: { id: string; action: string; body: string }[];
	/** Directives that arrived during the previous call, and how long they waited for this boundary. */
	lateArrivals: { directiveId: string; gapMs: number }[];
};

type Queued = Extract<SteeringRecord, { state: "queued" }>;

/** Queued directives the session may see now: those an open contention holds are left out. */
async function injectable(context: ServerContext, sessionId: string): Promise<Queued[]> {
	const contended = await heldByContention(context, sessionId);
	return (inboxOf(context.deps)?.queuedFor(sessionId) ?? []).map((entry) => entry.record).filter((record) => !contended.has(record.directive.id));
}

async function lastCheckpoint(context: ServerContext, sessionId: string): Promise<CheckpointData | null> {
	const all = await records<CheckpointData>(context, CHECKPOINT, { keyPrefix: `${sessionId}:` });
	let latest: CheckpointData | null = null;
	for (const record of all) if (latest === null || record.data.createdAt > latest.createdAt) latest = record.data;
	return latest;
}

async function pauseGates(context: ServerContext, sessionId: string): Promise<GateData[]> {
	const gates = await records<GateData>(context, GATE, { state: ["enforced", "violated"] });
	return gates.map((record) => record.data).filter((gate) => gate.sessionId === sessionId);
}

/** The pause directive holding a session: an armed gate's, or one still queued whose gate is not armed yet. */
async function pausedBy(context: ServerContext, sessionId: string): Promise<string | null> {
	const queued = inboxOf(context.deps)?.queuedFor(sessionId).find((entry) => entry.record.directive.action === "pause");
	return queued?.record.directive.id ?? (await pauseGates(context, sessionId))[0]?.directiveId ?? null;
}

const pauses = (deps: FeatureDeps, ids: readonly string[]): boolean => ids.some((id) => held(deps, id)?.directive.action === "pause");

interface CheckpointInput {
	session_id: string;
	tool_call_id: string;
	tool: string;
	harness_session_id?: string | undefined;
	session_binding?: string | undefined;
	unchecked?: boolean | undefined;
}

interface ProofInput {
	session_binding?: string | undefined;
}

const proofInput = z.object({ session_binding: BINDING }).optional();

export const toolCheckpoints = feature<CheckpointData>({
	id: CHECKPOINT,
	create: creation<CheckpointData, CheckpointInput>({
		role: "surface",
		input: z.object({
			session_id: ID,
			tool_call_id: ID,
			tool: z.string().min(1).max(200),
			harness_session_id: ID.optional(),
			session_binding: BINDING,
			unchecked: z.boolean().optional(),
		}),
		key: (input) => `${input.session_id}:${input.tool_call_id}`,
		guard: ({ deps, input, actor }) => sessionProof(deps, actor, input.session_id, input.session_binding),
		state: async (context) => {
			return (await injectable(context, context.input.session_id)).length > 0 ? "pending" : "clear";
		},
		data: async (context) => {
			const { deps, input } = context;
			// `unchecked` says the hook ran without this check. A server that hears the report still answers what is pending.
			const checked = input.unchecked !== true && inboxOf(deps) !== null;
			const queued = await injectable(context, input.session_id);
			const previous = await lastCheckpoint(context, input.session_id);
			const lateArrivals: CheckpointData["lateArrivals"] = [];
			if (previous !== null) {
				const since = Date.parse(previous.createdAt);
				for (const record of queued) {
					if (record.queuedAtMs >= since && !previous.directives.some((seen) => seen.id === record.directive.id)) {
						lateArrivals.push({ directiveId: record.directive.id, gapMs: Math.max(0, deps.now().getTime() - record.queuedAtMs) });
					}
				}
			}
			const gated = mutatingTool(input.tool) && (await pausedBy(context, input.session_id)) !== null;
			const hold = gated || queued.some((record) => record.directive.action === "pause");
			return {
				sessionId: input.session_id,
				toolCallId: input.tool_call_id,
				tool: input.tool,
				harnessSessionId: input.harness_session_id ?? null,
				pendingDirectiveIds: queued.map((record) => record.directive.id),
				decision: hold ? "hold" : queued.some((record) => record.directive.action === "redirect") ? "redirect" : "proceed",
				checked,
				createdAt: nowIso(deps),
				directives: queued.map((record) => ({ id: record.directive.id, action: record.directive.action, body: record.directive.body })),
				lateArrivals,
			};
		},
		event: "steering.checkpoint",
	}),
	actions: {
		arrive: action<CheckpointData, { directive_id: string }>({
			from: ["clear"],
			to: "pending",
			role: "server",
			input: z.object({ directive_id: ID }),
			guard: ({ deps, record, input }) => {
				const inbox = held(deps, input.directive_id);
				return inbox?.state === "queued" && inbox.directive.targetSessionId === record.data.sessionId ? null : "no such directive is queued for this session";
			},
			data: ({ deps, record, input }) => {
				const inbox = held(deps, input.directive_id);
				return {
					...record.data,
					pendingDirectiveIds: [...record.data.pendingDirectiveIds, input.directive_id],
					directives: inbox === null ? record.data.directives : [...record.data.directives, { id: input.directive_id, action: inbox.directive.action, body: inbox.directive.body }],
				};
			},
			event: "steering.checkpoint",
		}),
		hold: action<CheckpointData, ProofInput | undefined>({
			from: ["pending"],
			to: "held",
			role: "surface",
			input: proofInput,
			guard: async ({ deps, record, actor, input }) => {
				const refusal = await sessionProof(deps, actor, record.data.sessionId, input?.session_binding);
				if (refusal !== null) return refusal;
				return pauses(deps, record.data.pendingDirectiveIds) ? null : "no pending directive is a pause";
			},
			data: ({ record }) => ({ ...record.data, decision: "hold" }),
			event: "steering.checkpoint",
		}),
		inject: action<CheckpointData, ProofInput | undefined>({
			from: ["pending"],
			to: "clear",
			role: "surface",
			input: proofInput,
			guard: async ({ deps, record, actor, input }) => {
				const refusal = await sessionProof(deps, actor, record.data.sessionId, input?.session_binding);
				if (refusal !== null) return refusal;
				return pauses(deps, record.data.pendingDirectiveIds) ? "a pause holds this boundary" : null;
			},
			event: "steering.checkpoint",
		}),
		resume: action<CheckpointData, unknown>({
			from: ["held"],
			to: "released",
			role: "surface",
			input: NONE,
			guard: async ({ deps, record }) => {
				const sessions = await liveSessions(deps);
				if (sessions === null) return "the session authority is unavailable";
				return sessions.some((session) => session.session_id === record.data.sessionId && session.state === "RESUMED") ? null : "the session has not been resumed";
			},
			data: ({ record }) => ({ ...record.data, decision: "proceed" }),
			event: "steering.checkpoint",
		}),
		acknowledge: action<CheckpointData, ProofInput | undefined>({
			from: ["released"],
			to: "clear",
			role: "surface",
			input: proofInput,
			guard: async ({ deps, record, actor, input }) => {
				const refusal = await sessionProof(deps, actor, record.data.sessionId, input?.session_binding);
				if (refusal !== null) return refusal;
				return record.data.pendingDirectiveIds.every((id) => held(deps, id)?.state !== "queued") ? null : "a pending directive is still unanswered";
			},
			event: "steering.checkpoint",
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === STEERING_QUEUED_ACTION,
		handle: async (event, context) => {
			const id = text(event.payload, "directive_id");
			const sessionId = text(event.payload, "session_id");
			if (id === null || sessionId === null) return;
			const latest = await lastCheckpoint(context, sessionId);
			if (latest !== null) await context.features.act(CHECKPOINT, `${sessionId}:${latest.toolCallId}`, "arrive", { directive_id: id });
		},
	},
});

export type GateData = Omit<PauseGate, "sessionId"> & {
	sessionId: string;
	harnessSessionId: string | null;
	armedAt: string | null;
};

/** A change the session made while paused that the gate has not counted yet. */
async function violation(deps: FeatureDeps, gate: GateData, eventId?: string): Promise<string | null> {
	if (gate.armedAt === null) return null;
	for (const session of [gate.sessionId, gate.harnessSessionId]) {
		if (session === null) continue;
		const events = await readLedger(deps, { session_id: session, since: gate.armedAt });
		const found = (events ?? []).find((event) => (eventId === undefined ? !gate.violations.includes(event.id) : event.id === eventId) && isMutation(event));
		if (found !== undefined) return found.id;
	}
	return null;
}

async function resumed(deps: FeatureDeps, gate: GateData): Promise<string | null> {
	// A pause the plane closed (withdrawn or timed out) holds nothing.
	const directive = held(deps, gate.directiveId);
	if (directive?.state === "acknowledged" && directive.reason !== undefined) return null;
	const { sessionId } = gate;
	const sessions = await liveSessions(deps);
	if (sessions === null) return "the session authority is unavailable";
	return sessions.some((session) => session.session_id === sessionId && session.state === "RESUMED") ? null : "resume has not been applied to this session";
}

export const pauseGate = feature<GateData>({
	id: GATE,
	create: creation<GateData, { directive_id: string; session_id: string; harness_session_id?: string | undefined }>({
		role: "operator",
		input: z.object({ directive_id: ID, session_id: ID, harness_session_id: ID.optional() }),
		key: (input) => input.directive_id,
		guard: ({ deps, input }) => {
			const inbox = held(deps, input.directive_id);
			return inbox?.directive.action === "pause" && inbox.directive.targetSessionId === input.session_id ? null : "the inbox holds no pause directive with this id for this session";
		},
		data: ({ input }) => ({
			directiveId: input.directive_id,
			sessionId: input.session_id,
			harnessSessionId: input.harness_session_id ?? null,
			enforcedBy: "advisory",
			violations: [],
			armedAt: null,
		}),
	}),
	actions: {
		arm: action<GateData, unknown>({
			from: ["requested"],
			to: "enforced",
			role: "operator",
			input: NONE,
			data: async (context) => {
				const { record, deps } = context;
				const holding = await records<CheckpointData>(context, CHECKPOINT, { state: "held", keyPrefix: `${record.data.sessionId}:` });
				const hooked = holding.some((checkpoint) => checkpoint.data.pendingDirectiveIds.includes(record.data.directiveId));
				return { ...record.data, armedAt: nowIso(deps), enforcedBy: hooked ? "hook" : "advisory" };
			},
			event: "steering.paused",
		}),
		violate: action<GateData, { event_id: string }>({
			from: ["enforced"],
			to: "violated",
			role: "server",
			input: z.object({ event_id: ID }),
			guard: async ({ deps, record, input }) => ((await violation(deps, record.data, input.event_id)) !== null ? null : "no change by the paused session is recorded under this event"),
			data: ({ record, input }) => ({ ...record.data, violations: [...record.data.violations, input.event_id].slice(-100) }),
			event: "steering.pause.violated",
		}),
		rearm: action<GateData, { violations_seen: number }>({
			from: ["violated"],
			to: "enforced",
			role: "operator",
			input: z.object({ violations_seen: z.number().int() }),
			data: ({ deps, record }) => ({ ...record.data, armedAt: nowIso(deps) }),
		}),
		lift: action<GateData, unknown>({
			from: ["enforced"],
			to: "lifted",
			role: "operator",
			input: NONE,
			guard: ({ deps, record }) => resumed(deps, record.data),
			event: "steering.resumed",
		}),
	},
	queries: {
		/** What a hook asks before a tool runs. An unreadable gate answers advisory, and says so. */
		check: query<{ session_id: string; tool: string }>({
			role: "surface",
			input: z.object({ session_id: ID, tool: z.string().min(1).max(200) }),
			run: async (context) => {
				try {
					const directiveId = mutatingTool(context.input.tool) ? await pausedBy(context, context.input.session_id) : null;
					if (directiveId === null) return { allowed: true, advisory: false };
					return { allowed: false, advisory: false, directive_id: directiveId, reason: "the session is paused; wait for resume" };
				} catch {
					return { allowed: true, advisory: true, reason: "the pause gate could not be read; treat any pause as advisory" };
				}
			},
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === STEERING_QUEUED_ACTION || (event.session_id !== null && isMutation(event)),
		handle: async (event, context) => {
			if (actionOf(event) === STEERING_QUEUED_ACTION) {
				// A queued pause arms its own gate; nobody has to remember to.
				const id = text(event.payload, "directive_id");
				const directive = id === null ? undefined : held(context.deps, id)?.directive;
				if (id === null || directive?.action !== "pause") return;
				const created = await context.features.create<GateData>(GATE, { directive_id: id, session_id: directive.targetSessionId });
				if (created.ok && created.record.state === "requested") await context.features.act(GATE, id, "arm");
				return;
			}
			for (const record of await records<GateData>(context, GATE, { state: "enforced" })) {
				if (event.session_id === record.data.sessionId || event.session_id === record.data.harnessSessionId) {
					await context.features.act(GATE, record.key, "violate", { event_id: event.id });
				}
			}
		},
	},
	sweep: {
		everySeconds: 10,
		run: async (context) => {
			for (const record of await records<GateData>(context, GATE, { state: "enforced" })) {
				if ((await resumed(context.deps, record.data)) === null) {
					await context.features.act(GATE, record.key, "lift");
					continue;
				}
				const eventId = await violation(context.deps, record.data);
				if (eventId !== null) await context.features.act(GATE, record.key, "violate", { event_id: eventId });
			}
		},
	},
});

export const BOUNDARY_MODULES: readonly FeatureModule[] = [toolCheckpoints, pauseGate];
