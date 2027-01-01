/** CF-ULTRATHINK-02 wave gates and CF-ULTRATHINK-17 failed wave compensation. */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, query, walkRecords, writerOf, type ServerContext } from "../../engine/types.ts";
import {
	allRecords, digest, facts, isLive, isStarted, isTerminal, loadGraph, nodeIdSchema, ownerRefusal, participants, payloadString,
	planHead, planIdSchema, planOwnerRefusal, recordKey, reporter, repoRefusal, repoSchema, textSchema, tokenSchema, waveNodes, waveOf,
} from "./shared.ts";

const GATE = "CF-ULTRATHINK-02";
const COMPENSATION = "CF-ULTRATHINK-17";

export interface GateData {
	readonly planSessionId: string;
	readonly wave: number;
	readonly directiveSeq: number;
	readonly issuedBy: Surface;
	readonly instruction?: string;
	readonly releasedBy?: Surface;
	readonly releaseSeq?: number;
}

const directive = z.object({
	planSessionId: planIdSchema,
	wave: z.number().int().min(1).max(10_000),
	directiveSeq: z.number().int().min(0),
	repo: repoSchema,
});

/** Gates this process has seen held: an unreadable gate counts as held for these. */
const knownHolds = new Set<string>();

function gatesOf(context: ServerContext, planSessionId: string, wave: number) {
	return allRecords<GateData>(context, GATE, { keyPrefix: `${planSessionId}|${wave}|` });
}

async function gateStatus(context: ServerContext, planSessionId: string, wave: number): Promise<{ held: boolean; basis: "gate" | "known-hold" | "assumed-open" }> {
	try {
		const gates = await gatesOf(context, planSessionId, wave);
		const released = Math.max(-1, ...gates.map((gate) => gate.data.releaseSeq ?? -1));
		const held = gates.some((gate) => gate.state !== "open" && gate.state !== "released" && gate.data.directiveSeq > released);
		return { held, basis: "gate" };
	} catch {
		const known = knownHolds.has(recordKey(planSessionId, wave));
		return { held: known, basis: known ? "known-hold" : "assumed-open" };
	}
}

/** Serialises the directives of one wave. */
const gateLock = ({ record }: { readonly record: { readonly data: GateData } }): string => `ultrathink:gate:${record.data.planSessionId}|${record.data.wave}`;

/** Forgets a known hold once no gate of the wave holds it. */
async function forgetHold(context: ServerContext, data: GateData): Promise<void> {
	if (!(await gateStatus(context, data.planSessionId, data.wave)).held) knownHolds.delete(recordKey(data.planSessionId, data.wave));
}

export const waveGateModule = feature<GateData>({
	id: GATE,
	read: "surface",
	create: creation<GateData, z.infer<typeof directive>>({
		role: "surface",
		input: directive,
		key: (input) => recordKey(input.planSessionId, input.wave, input.directiveSeq),
		repo: (input) => input.repo,
		guard: async (context) => (await ownerRefusal(context, context.input.planSessionId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		// A hold the server raises is the plan owner's to resume.
		data: async ({ input, actor, deps }) => ({
			planSessionId: input.planSessionId,
			wave: input.wave,
			directiveSeq: input.directiveSeq,
			issuedBy: actor.isServer ? ((await loadGraph(deps, input.planSessionId))?.surface ?? actor.surface) : actor.surface,
		}),
	}),
	actions: {
		hold: action<GateData, unknown>({
			from: ["open"],
			to: "hold_requested",
			role: "surface",
			input: z.unknown(),
			lock: gateLock,
			guard: async (context) => {
				const { data, key } = context.record;
				const gates = await gatesOf(context, data.planSessionId, data.wave);
				if (gates.some((gate) => gate.key !== key && gate.data.directiveSeq >= data.directiveSeq)) return "a directive with a sequence at least as high already exists";
				if (gates.some((gate) => (gate.data.releaseSeq ?? -1) >= data.directiveSeq)) return "a resume with a sequence at least as high already released the wave";
				return ownerRefusal(context, data.planSessionId);
			},
			effect: async ({ record }) => {
				knownHolds.add(recordKey(record.data.planSessionId, record.data.wave));
			},
		}),
		settle: action<GateData, unknown>({
			from: ["hold_requested"],
			to: "held",
			role: "surface",
			input: z.unknown(),
			guard: async ({ record, deps }) => {
				const nodes = await waveNodes(deps, record.data.planSessionId, record.data.wave);
				const dispatching = nodes.find((node) => isLive(node, deps.now()) && !isTerminal(node));
				return dispatching === undefined ? null : `node ${dispatching.node_id} of the wave is mid-dispatch`;
			},
			event: "ultrathink.wave.held",
		}),
		redirect: action<GateData, { instruction: string }>({
			from: ["held"],
			to: "redirecting",
			role: "surface",
			input: z.object({ instruction: textSchema }),
			guard: (context) => ownerRefusal(context, context.record.data.planSessionId),
			data: ({ record, input }) => ({ ...record.data, instruction: input.instruction }),
		}),
		acknowledge: action<GateData, unknown>({
			from: ["redirecting"],
			to: "released",
			role: "surface",
			input: z.unknown(),
			guard: async ({ record, deps }) => {
				const acks = await facts(deps, record.data.planSessionId, "ultrathink.wave.ack");
				const executors = participants(await loadGraph(deps, record.data.planSessionId), deps.now());
				const instruction = digest(record.data.instruction);
				const acked = acks.some((ack) => {
					const by = reporter(ack);
					return by !== null && executors.has(by) && ack.payload["gate"] === record.key && ack.payload["instructionDigest"] === instruction;
				});
				return acked ? null : "the executor has not acknowledged this instruction";
			},
			data: ({ record, actor }) => ({ ...record.data, releasedBy: actor.surface, releaseSeq: record.data.directiveSeq }),
			effect: async (context) => forgetHold(context, context.record.data),
			event: "ultrathink.wave.released",
		}),
		resume: action<GateData, { directiveSeq: number }>({
			from: ["held"],
			to: "released",
			role: "surface",
			input: z.object({ directiveSeq: z.number().int().min(0) }),
			lock: gateLock,
			guard: async (context) => {
				const { record, input, actor } = context;
				// The server resumes only a hold it raised, and that releases no other gate.
				if (actor.isServer) return null;
				if (!actor.isOperator && actor.surface !== record.data.issuedBy) return "only the issuer of the hold may resume it";
				const gates = await gatesOf(context, record.data.planSessionId, record.data.wave);
				const other = gates.find(
					(gate) => gate.state !== "open" && gate.state !== "released" && gate.data.directiveSeq > record.data.directiveSeq && gate.data.issuedBy !== actor.surface,
				);
				if (!actor.isOperator && other !== undefined) return `a newer hold of ${other.data.issuedBy} stands on this wave`;
				const newest = Math.max(...gates.map((gate) => gate.data.directiveSeq));
				if (input.directiveSeq <= record.data.directiveSeq || input.directiveSeq < newest) return `stale resume: sequence ${input.directiveSeq} is not newer than ${Math.max(newest, record.data.directiveSeq)}`;
				return null;
			},
			data: ({ record, actor, input }) => ({ ...record.data, releasedBy: actor.surface, ...(actor.isServer ? {} : { releaseSeq: input.directiveSeq }) }),
			effect: async (context) => forgetHold(context, context.record.data),
			event: "ultrathink.wave.released",
		}),
		start: action<GateData, unknown>({
			from: ["open"],
			to: "released",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { data } = context.record;
				if ((await gateStatus(context, data.planSessionId, data.wave)).held) return "the wave is held";
				const nodes = await waveNodes(context.deps, data.planSessionId, data.wave);
				return nodes.some((node) => isStarted(node, context.deps.now())) ? null : "the wave has not started";
			},
			data: ({ record, actor }) => ({ ...record.data, releasedBy: actor.surface }),
			event: "ultrathink.wave.released",
		}),
	},
	queries: {
		/** Whether an executor may dispatch this node, and on what basis. */
		dispatch: query<{ planSessionId: string; nodeId: string }>({
			role: "surface",
			input: z.object({ planSessionId: planIdSchema, nodeId: nodeIdSchema }),
			run: async (context) => {
				const graph = await loadGraph(context.deps, context.input.planSessionId);
				const wave = graph === null ? undefined : waveOf(graph).get(context.input.nodeId);
				if (wave === undefined) return { allowed: false, basis: "unknown-node" };
				const status = await gateStatus(context, context.input.planSessionId, wave);
				return { allowed: !status.held, wave, basis: status.basis };
			},
		}),
	},
	sweep: {
		everySeconds: 15,
		run: async (context) => {
			for await (const gate of walkRecords(context, GATE, { state: "hold_requested" })) await context.features.act(GATE, gate.key, "settle");
		},
	},
});

export interface SideEffect {
	readonly id: string;
	readonly node: string;
	readonly reversible: boolean;
}

export interface CompensationData {
	readonly planSessionId: string;
	readonly wave: number;
	readonly planRevision: number;
	readonly succeeded: readonly string[];
	readonly failed: readonly string[];
	readonly sideEffects: readonly SideEffect[];
	readonly steps: readonly { readonly effectId: string; readonly undo: string }[];
	readonly irreversible: readonly string[];
	/** The directive sequence of the hold raised on the next wave. */
	readonly holdSeq: number;
	readonly decidedBy?: Surface;
}

/** Resumes the hold a compensation raised, once the compensation is decided and carried out. */
async function releaseHold(context: ServerContext, data: CompensationData): Promise<void> {
	const key = recordKey(data.planSessionId, data.wave + 1, data.holdSeq);
	let gate = await context.features.get<GateData>(GATE, key);
	if (gate?.state === "hold_requested") {
		const settled = await context.features.act<GateData>(GATE, key, "settle");
		if (settled.ok) gate = settled.record;
	}
	if (gate?.state === "held") await context.features.act(GATE, key, "resume", { directiveSeq: data.holdSeq });
}

const failure = z.object({ planSessionId: planIdSchema, wave: z.number().int().min(1).max(10_000), planRevision: z.number().int().min(1), repo: repoSchema });

async function failedNodes(context: ServerContext, planSessionId: string, wave: number): Promise<string[]> {
	const nodes = await waveNodes(context.deps, planSessionId, wave);
	const reports = await facts(context.deps, planSessionId, "ultrathink.node.failed");
	// A failure counts only from the surface holding the node.
	return nodes
		.filter((node) => node.state === "canceled" || (node.claimed_by !== null && reports.some((event) => event.node_id === node.node_id && writerOf(event) === node.claimed_by)))
		.map((node) => node.node_id);
}

async function sideEffectsOf(context: ServerContext, planSessionId: string, nodes: ReadonlySet<string>): Promise<SideEffect[]> {
	const effects = new Map<string, SideEffect>();
	for (const event of await facts(context.deps, planSessionId, "ultrathink.node.side_effect")) {
		const id = payloadString(event, "effectId");
		// Completed nodes have no holder left, so any authenticated report counts; none may speak as another surface.
		if (id === null || event.node_id === null || !nodes.has(event.node_id) || reporter(event) !== event.surface) continue;
		effects.set(id, { id, node: event.node_id, reversible: event.payload["reversible"] === true && effects.get(id)?.reversible !== false });
	}
	return [...effects.values()];
}

/** Steps of a compensation confirmed on the ledger by the owner, a lease holder or whoever approved it. */
async function confirmedSteps(context: ServerContext, data: CompensationData, key: string): Promise<Set<string>> {
	const executors = participants(await loadGraph(context.deps, data.planSessionId), context.deps.now());
	if (data.decidedBy !== undefined) executors.add(data.decidedBy);
	const confirmed = new Set<string>();
	for (const event of await facts(context.deps, data.planSessionId, "ultrathink.compensation.step")) {
		const by = reporter(event);
		const id = payloadString(event, "effectId");
		if (by !== null && executors.has(by) && id !== null && event.payload["compensation"] === key && event.payload["ok"] === true) confirmed.add(id);
	}
	return confirmed;
}

const plannedSteps = z.object({
	steps: z.array(z.object({ effectId: tokenSchema, undo: textSchema })).max(200),
	irreversible: z.array(tokenSchema).max(200).default([]),
});

export const compensationModule = feature<CompensationData>({
	id: COMPENSATION,
	read: "surface",
	create: creation<CompensationData, z.infer<typeof failure>>({
		role: "surface",
		input: failure,
		key: (input) => recordKey(input.planSessionId, input.wave, input.planRevision),
		repo: (input) => input.repo,
		guard: async (context) => {
			const { input } = context;
			const refusal = await ownerRefusal(context, input.planSessionId);
			if (refusal !== null) return refusal;
			if ((await failedNodes(context, input.planSessionId, input.wave)).length === 0) return "no node of this wave has failed";
			const head = await planHead(context, input.planSessionId);
			if (head !== input.planRevision) return `planRevision ${input.planRevision} is not the plan head ${head}`;
			return repoRefusal(context.deps, input.planSessionId, input.repo);
		},
		data: async (context) => {
			const { input } = context;
			const failed = await failedNodes(context, input.planSessionId, input.wave);
			const nodes = await waveNodes(context.deps, input.planSessionId, input.wave);
			const gates = await gatesOf(context, input.planSessionId, input.wave + 1);
			return {
				holdSeq: Math.max(0, ...gates.flatMap((gate) => [gate.data.directiveSeq, gate.data.releaseSeq ?? 0])) + 1,
				planSessionId: input.planSessionId,
				wave: input.wave,
				planRevision: input.planRevision,
				failed,
				succeeded: nodes.filter((node) => node.state === "completed" && !failed.includes(node.node_id)).map((node) => node.node_id),
				sideEffects: [],
				steps: [],
				irreversible: [],
			};
		},
		// Later waves stay held until the compensation is decided.
		effect: async (context) => {
			const { planSessionId, wave, holdSeq } = context.record.data;
			const created = await context.features.create(GATE, { planSessionId, wave: wave + 1, directiveSeq: holdSeq, ...(context.record.repo === null ? {} : { repo: context.record.repo }) });
			if (!created.ok) return;
			await context.features.act(GATE, created.record.key, "hold");
			await context.features.act(GATE, created.record.key, "settle");
		},
		event: "ultrathink.wave.failed",
	}),
	actions: {
		plan: action<CompensationData, unknown>({
			from: ["detected"],
			to: "planning",
			role: "surface",
			input: z.unknown(),
			guard: async ({ record, deps }) => {
				const nodes = await waveNodes(deps, record.data.planSessionId, record.data.wave);
				const running = nodes.find((node) => isLive(node, deps.now()) && !isTerminal(node));
				return running === undefined ? null : `node ${running.node_id} of the wave is still running`;
			},
			data: async (context) => {
				const { data } = context.record;
				const nodes = new Set((await waveNodes(context.deps, data.planSessionId, data.wave)).map((node) => node.node_id));
				return { ...data, sideEffects: await sideEffectsOf(context, data.planSessionId, nodes) };
			},
		}),
		propose: action<CompensationData, z.infer<typeof plannedSteps>>({
			from: ["planning"],
			to: "awaiting_approval",
			role: "surface",
			input: plannedSteps,
			guard: ({ record, input }) => {
				const covered = new Set([...input.steps.map((step) => step.effectId), ...input.irreversible]);
				const missing = record.data.sideEffects.find((effect) => !covered.has(effect.id));
				return missing === undefined ? null : `side effect ${missing.id} has no compensating step and is not listed as irreversible`;
			},
			data: ({ record, input }) => ({ ...record.data, steps: input.steps, irreversible: input.irreversible }),
		}),
		approve: action<CompensationData, unknown>({
			from: ["awaiting_approval"],
			to: "compensating",
			role: "surface",
			input: z.unknown(),
			guard: (context) => planOwnerRefusal(context, context.record.data.planSessionId),
			data: ({ record, actor }) => ({ ...record.data, decidedBy: actor.surface }),
		}),
		keep: action<CompensationData, unknown>({
			from: ["awaiting_approval"],
			to: "kept",
			role: "surface",
			input: z.unknown(),
			guard: (context) => planOwnerRefusal(context, context.record.data.planSessionId),
			data: ({ record, actor }) => ({ ...record.data, decidedBy: actor.surface }),
			effect: async (context) => releaseHold(context, context.moved.data),
		}),
		restore: action<CompensationData, unknown>({
			from: ["compensating"],
			to: "restored",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { record } = context;
				const confirmed = await confirmedSteps(context, record.data, record.key);
				const missing = record.data.steps.filter((step) => !confirmed.has(step.effectId));
				return missing.length === 0 ? null : `${missing.length} compensating step(s) are not confirmed`;
			},
			effect: async (context) => releaseHold(context, context.moved.data),
			event: "ultrathink.wave.compensated",
		}),
	},
	queries: {
		/** The steps still to run, so a resumed executor repeats none. */
		remaining: query<{ key: string }>({
			role: "surface",
			input: z.object({ key: z.string().max(256) }),
			run: async (context) => {
				const record = await context.features.get<CompensationData>(COMPENSATION, context.input.key);
				if (record === null || record.state !== "compensating") return { steps: [] };
				const confirmed = await confirmedSteps(context, record.data, record.key);
				return { steps: record.data.steps.filter((step) => !confirmed.has(step.effectId)) };
			},
		}),
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			for await (const record of walkRecords(context, COMPENSATION, { state: "detected" })) await context.features.act(COMPENSATION, record.key, "plan");
			for await (const record of walkRecords(context, COMPENSATION, { state: "compensating" })) await context.features.act(COMPENSATION, record.key, "restore");
			// A hold that could not settle when the compensation was decided is released here.
			for (const record of await context.features.list<CompensationData>(COMPENSATION, { state: ["kept", "restored"] })) await releaseHold(context, record.data);
		},
	},
});
