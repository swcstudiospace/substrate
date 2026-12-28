/** CF-STEERING-17: an escalated stop. Approved kills pause the session, then revoke its node leases and close it. */
import { z } from "zod";
import { operatorSurfaces } from "../../../config.ts";
import type { KillOrder } from "../../catalogue/steering.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { ID, NONE, actionOf, liveSessions, nowIso, queueDirective, readLedger, records, sha, text } from "./lib.ts";

const KILL = "CF-STEERING-17";
const GATE = "CF-STEERING-07";
const HTIL_ANSWER = "loop.htil.answer";

export type KillData = KillOrder & {
	harnessSessionId: string | null;
	reason: string;
	/** `none` when the question could not be asked: the session is paused and nothing is revoked without a second operator. */
	approvalPath: "htil" | "none";
	terminatingAt: string | null;
};

interface KillInput {
	directive_id: string;
	session_id: string;
	harness_session_id?: string | undefined;
	reason: string;
	grace_s?: number | undefined;
}

const questionId = (directiveId: string): string => `steering-kill-${sha(directiveId).slice(0, 24)}`;
const pauseId = (directiveId: string): string => `kill-pause-${sha(directiveId).slice(0, 24)}`;

const pause = (deps: FeatureDeps, data: KillData, principal: string): Promise<string | null> =>
	queueDirective(deps, {
		id: pauseId(data.directiveId),
		sessionId: data.sessionId,
		action: "pause",
		priority: "high",
		body: "Stop work now: an operator has ordered this session to halt. Start no further tool calls.",
		principal,
	});

async function askHtil(deps: FeatureDeps, data: { directiveId: string; reason: string }): Promise<boolean> {
	const bus = deps.substrate.index?.htilBus({});
	if (!bus) return false;
	try {
		await bus.ask({
			question_id: questionId(data.directiveId),
			project: "substrate",
			graph_id: "steering",
			header: `Kill order ${data.directiveId}`,
			question: `Approve terminating the session named by kill order ${data.directiveId}? Reason: ${data.reason}`,
			options: [{ label: "approve" }, { label: "reject" }],
			severity: "critical",
		});
		return true;
	} catch {
		return false;
	}
}

/** The HTIL answer to this order from an operator other than its proposer, as the ledger recorded it. */
async function htilVerdict(deps: FeatureDeps, directiveId: string, proposer: string): Promise<{ answer: "approve" | "reject"; by: string } | null> {
	const events = await readLedger(deps, { session_id: `htil:${questionId(directiveId)}` });
	const operators = operatorSurfaces(deps.config);
	for (const event of events ?? []) {
		const answer = event.payload["answer"];
		if (actionOf(event) !== HTIL_ANSWER || (answer !== "approve" && answer !== "reject")) continue;
		if (event.surface !== proposer && operators.has(event.surface)) return { answer, by: event.surface };
	}
	return null;
}

const sessionOpen = async (deps: FeatureDeps, sessionId: string): Promise<boolean | null> => {
	const sessions = await liveSessions(deps);
	return sessions === null ? null : sessions.some((session) => session.session_id === sessionId);
};

/** Revokes every node lease the session holds; a revoked lease's epoch advances, so its old holder's writes are refused. */
async function revokeLeases(deps: FeatureDeps, data: KillData): Promise<{ epochs: number[] } | { problem: string }> {
	const registry = await deps.substrate.sessionRegistrySnapshot({ repo: null }, "substrate");
	if (!registry.ok || registry.snapshot.degraded) return { problem: "the leases cannot be read; nothing is revoked" };
	const epochs: number[] = [];
	for (const entry of registry.snapshot.entries) {
		if (entry.lease_state !== "held" || entry.graph_id === null || entry.node_id === null) continue;
		if (entry.session_id !== data.sessionId && entry.session_id !== data.harnessSessionId) continue;
		if (!(await deps.substrate.revokeNode(entry.graph_id, entry.node_id))) return { problem: `the lease on ${entry.node_id} was not revoked` };
		epochs.push(entry.epoch ?? 0);
	}
	return { epochs };
}

/** Epochs revoked by the guard, handed to the data step of the same move. */
const revoked = new Map<string, number[]>();

async function advance(context: ServerContext, key: string): Promise<void> {
	await context.features.act(KILL, key, "start");
	await context.features.act(KILL, key, "finish");
}

export const killOrders = feature<KillData>({
	id: KILL,
	create: creation<KillData, KillInput>({
		role: "operator",
		input: z.object({ directive_id: ID, session_id: ID, harness_session_id: ID.optional(), reason: z.string().min(1).max(500), grace_s: z.number().int().min(0).max(600).optional() }),
		key: (input) => input.directive_id,
		guard: async ({ deps, input }) => ((await sessionOpen(deps, input.session_id)) === true ? null : "the session is not live"),
		data: async ({ deps, input }) => ({
			directiveId: input.directive_id,
			sessionId: input.session_id,
			graceMs: (input.grace_s ?? 30) * 1000,
			approvedBy: null,
			revokedLeaseEpochs: [],
			harnessSessionId: input.harness_session_id ?? null,
			reason: input.reason,
			approvalPath: (await askHtil(deps, { directiveId: input.directive_id, reason: input.reason })) ? "htil" : "none",
			terminatingAt: null,
		}),
		// With no approval path the order falls back to a pause.
		effect: async ({ deps, record, actor }) => {
			if (record.data.approvalPath === "htil") return;
			const problem = await pause(deps, record.data, actor.surface);
			if (problem !== null) throw new Error(problem);
		},
		event: "steering.kill.proposed",
	}),
	actions: {
		approve: action<KillData, unknown>({
			from: ["proposed"],
			to: "approved",
			role: "operator",
			input: NONE,
			guard: async ({ deps, record, actor }) => {
				if (!actor.isServer) return actor.surface === record.owner ? "a second operator must approve" : null;
				return (await htilVerdict(deps, record.data.directiveId, record.owner))?.answer === "approve" ? null : "no second operator has approved";
			},
			data: async ({ deps, record, actor }) => ({
				...record.data,
				approvedBy: actor.isServer ? ((await htilVerdict(deps, record.data.directiveId, record.owner))?.by ?? null) : actor.surface,
			}),
		}),
		reject: action<KillData, unknown>({
			from: ["proposed"],
			to: "rejected",
			role: "operator",
			input: NONE,
			guard: async ({ deps, record, actor }) => {
				if (!actor.isServer) return null;
				return (await htilVerdict(deps, record.data.directiveId, record.owner))?.answer === "reject" ? null : "no operator has refused";
			},
		}),
		start: action<KillData, unknown>({
			from: ["approved"],
			to: "terminating",
			role: "operator",
			input: NONE,
			guard: async (context) => {
				const { deps, record } = context;
				if ((await sessionOpen(deps, record.data.sessionId)) === false) return null;
				const problem = await pause(deps, record.data, record.owner);
				if (problem !== null) return problem;
				const id = pauseId(record.data.directiveId);
				const created = await context.features.create(GATE, {
					directive_id: id,
					session_id: record.data.sessionId,
					...(record.data.harnessSessionId === null ? {} : { harness_session_id: record.data.harnessSessionId }),
				});
				if (!created.ok) return `the pause gate could not be armed: ${created.error}`;
				if (created.record.state !== "requested") return null;
				const armed = await context.features.act(GATE, id, "arm");
				return armed.ok ? null : `the pause gate could not be armed: ${armed.error}`;
			},
			data: ({ deps, record }) => ({ ...record.data, terminatingAt: nowIso(deps) }),
		}),
		finish: action<KillData, unknown>({
			from: ["terminating"],
			to: "terminated",
			role: "operator",
			input: NONE,
			guard: async ({ deps, record }) => {
				const { data } = record;
				const open = await sessionOpen(deps, data.sessionId);
				if (open === null) return "the session registry cannot be read";
				if (open && data.terminatingAt !== null && deps.now().getTime() - Date.parse(data.terminatingAt) < data.graceMs) return "the grace period has not passed";
				const leases = await revokeLeases(deps, data);
				if ("problem" in leases) return leases.problem;
				revoked.set(record.key, leases.epochs);
				if (!open) return null;
				const closed = await deps.substrate.liveSessions?.close({ caller: { surface: "substrate", isOperator: true }, sessionId: data.sessionId });
				if (closed?.ok) return null;
				return (await sessionOpen(deps, data.sessionId)) === false ? null : "the session could not be closed";
			},
			data: ({ record }) => {
				const epochs = revoked.get(record.key) ?? [];
				revoked.delete(record.key);
				return { ...record.data, revokedLeaseEpochs: epochs };
			},
			event: "steering.kill.terminated",
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === HTIL_ANSWER,
		handle: async (event, context) => {
			const question = text(event.payload, "question_id");
			if (question === null) return;
			for (const record of await records<KillData>(context, KILL, { state: "proposed" })) {
				if (questionId(record.data.directiveId) !== question) continue;
				const answer = event.payload["answer"];
				if (answer === "reject") await context.features.act(KILL, record.key, "reject");
				else if ((await context.features.act(KILL, record.key, "approve")).ok) await advance(context, record.key);
			}
		},
	},
	sweep: {
		everySeconds: 5,
		run: async (context) => {
			for (const record of await records<KillData>(context, KILL, { state: ["approved", "terminating"] })) await advance(context, record.key);
		},
	},
});

export const KILL_MODULES: readonly FeatureModule[] = [killOrders];
