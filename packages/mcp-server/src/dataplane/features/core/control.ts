/** CF-CORE-01 phase loop live control; CF-CORE-15 confirmed dashboard action intents, which are delivered as such directives. */
import { z } from "zod";
import { GPC_STATE_MAP } from "../../../gpc/machine.ts";
import type { Surface } from "../../../types.ts";
import type { BoardAction, PhaseControl, PhaseControlCommand, RunId, IsoTime } from "../../catalogue/core.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { addSeconds, allRecords, Empty, Id, isoAt, LEDGER_DOWN, past, sessionActive, Short, Text, transitionsOf, type NodeTransition } from "./shared.ts";
import { liveLease, runEnded, runOwner } from "./run.ts";

const CONTROL = "CF-CORE-01";
const BOARD = "CF-CORE-15";

export interface ControlData extends Pick<PhaseControl, "runId" | "phase" | "step" | "directiveSeq" | "issuedBy"> {
	readonly command: PhaseControlCommand;
	/** The dashboard intent this directive delivers, as its record key. */
	readonly origin?: string;
	readonly worker?: { readonly surface: string; readonly sessionId: string };
	readonly acknowledgedAt?: IsoTime;
	readonly outcome?: string;
	readonly refusedWhy?: string;
}

const Command = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("pause") }),
	z.strictObject({ kind: z.literal("resume") }),
	z.strictObject({ kind: z.literal("redirect"), instruction: Text }),
	z.strictObject({ kind: z.literal("abort"), why: Short }),
]);
const ControlInput = z.strictObject({
	runId: Id,
	directiveSeq: z.number().int().min(1).max(1_000_000_000),
	phase: Id,
	step: Id,
	command: Command,
	/** Server only: the dashboard intent being delivered. */
	origin: z.string().max(256).optional(),
});
type ControlInput = z.infer<typeof ControlInput>;

const destructive = (command: PhaseControlCommand): boolean => command.kind === "redirect" || command.kind === "abort";

function isSteeringPrincipal(context: ServerContext, surface: string): boolean {
	const steering = context.deps.config.steering;
	return steering?.ok === true && steering.settings.allowlist.includes(surface);
}

/** The latest transition of the step, or undefined when it has none; null when the ledger is down. */
async function stepHead(context: ServerContext, runId: string, step: string): Promise<NodeTransition | undefined | null> {
	const transitions = await transitionsOf(context, runId);
	return transitions === null ? null : transitions.filter((transition) => transition.node_id === step).at(-1);
}

/** Why the phase gate of the step forbids this command, or null. */
function gateRefusal(head: NodeTransition | undefined, command: PhaseControlCommand): string | null {
	const state = head === undefined ? undefined : GPC_STATE_MAP[head.to_state];
	if (state === "landed") return `the step already landed (${head?.to_state})`;
	if ((state === "gated" || state === "held") && (command.kind === "resume" || command.kind === "redirect")) return `a gate holds the step (${head?.to_state}); ${command.kind} cannot override it`;
	return null;
}

const family = (command: PhaseControlCommand): string => (command.kind === "pause" || command.kind === "resume" ? "run-state" : command.kind);

/** A higher sequence of the same command family already reached the worker, so this one is out of date. */
async function superseded(context: ServerContext, data: ControlData): Promise<string | null> {
	const later = await allRecords<ControlData>(context, CONTROL, { keyPrefix: `${data.runId}|`, state: ["delivered", "acknowledged", "applied"] });
	const winner = later.find((record) => record.data.directiveSeq > data.directiveSeq && family(record.data.command) === family(data.command));
	return winner === undefined ? null : `directive ${winner.data.directiveSeq} supersedes directive ${data.directiveSeq}`;
}

/**
 * Why this caller may not report on a delivered directive, or null. The worker is its surface: a restarted one reports
 * from a new session, which must be active on the run.
 */
async function sameWorker(context: ServerContext, record: FeatureRecord<ControlData>, surface: Surface, sessionId: string): Promise<string | null> {
	const refusal = "only the worker the directive was delivered to may report on it";
	const worker = record.data.worker;
	if (worker === undefined || worker.surface !== surface) return refusal;
	const lease = await liveLease(context, record.data.runId);
	if (lease !== null && lease.data.holder.surface !== surface) return "another surface now holds the run's lease";
	if (worker.sessionId === sessionId) return null;
	const active = await sessionActive(context, sessionId, surface, { graph_id: record.data.runId });
	return active === null ? LEDGER_DOWN : active ? null : refusal;
}

/** Only the run's driver receives its directives: the lease holder's session, or without a lease the run owner. */
async function receiverRefusal(context: ServerContext, runId: string, surface: Surface, sessionId: string): Promise<string | null> {
	const lease = await liveLease(context, runId);
	if (lease !== null) {
		const { holder } = lease.data;
		if (holder.surface !== surface || holder.sessionId !== sessionId) return "only the session holding the run's lease receives its directives";
	} else {
		const owner = await runOwner(context, runId);
		if (owner === undefined) return "the run's owner cannot be read";
		if (owner !== surface) return "only the run owner receives its directives";
	}
	const inRun = await sessionActive(context, sessionId, surface, { graph_id: runId });
	return inRun === null ? LEDGER_DOWN : inRun ? null : "the polling session is not working on this run";
}

async function stepEnded(context: ServerContext, record: FeatureRecord<ControlData>): Promise<boolean | null> {
	const { data } = record;
	const head = await stepHead(context, data.runId, data.step);
	if (head === null) return null;
	if (head !== undefined && (GPC_STATE_MAP[head.to_state] === "landed" || (head.phase !== null && head.phase !== data.phase))) return true;
	return runEnded(context, data.runId, record.createdAt);
}

const Worker = z.strictObject({ sessionId: Id });

const control = feature<ControlData>({
	id: CONTROL,
	read: "surface",
	create: creation<ControlData, ControlInput>({
		role: "surface",
		input: ControlInput,
		key: (input) => `${input.runId}|${input.directiveSeq}`,
		async guard(context) {
			const { input, actor } = context;
			if (actor.isServer) return null;
			if (input.origin !== undefined) return "only the server delivers a dashboard intent";
			if (actor.isOperator) return null;
			const owner = await runOwner(context, input.runId);
			if (owner === actor.surface) return null;
			if (destructive(input.command)) return "a destructive redirect needs the run owner";
			return isSteeringPrincipal(context, actor.surface) ? null : "only the run owner or a steering principal may direct this run";
		},
		data: ({ input, actor }) => ({
			runId: input.runId as RunId,
			phase: input.phase,
			step: input.step,
			directiveSeq: input.directiveSeq,
			issuedBy: actor.surface as PhaseControl["issuedBy"],
			command: input.command,
			...(input.origin === undefined ? {} : { origin: input.origin }),
		}),
		event: "core.phase.directive.issued",
	}),
	actions: {
		deliver: action<ControlData, z.infer<typeof Worker>>({
			from: ["issued"],
			to: "delivered",
			role: "surface",
			input: Worker,
			async guard(context) {
				const refused = await receiverRefusal(context, context.record.data.runId, context.actor.surface, context.input.sessionId);
				if (refused !== null) return refused;
				const ended = await stepEnded(context, context.record);
				if (ended === null) return LEDGER_DOWN;
				if (ended) return "the step ended before delivery";
				return superseded(context, context.record.data);
			},
			data: ({ record, actor, input }) => ({ ...record.data, worker: { surface: actor.surface, sessionId: input.sessionId } }),
		}),
		acknowledge: action<ControlData, { sessionId: string; directiveSeq: number }>({
			from: ["delivered"],
			to: "acknowledged",
			role: "surface",
			input: z.strictObject({ sessionId: Id, directiveSeq: z.number().int().min(1) }),
			guard(context) {
				const { record, actor, input } = context;
				if (input.directiveSeq !== record.data.directiveSeq) return `the echoed sequence ${input.directiveSeq} is not ${record.data.directiveSeq}`;
				return sameWorker(context, record, actor.surface, input.sessionId);
			},
			data: (context) => ({ ...context.record.data, acknowledgedAt: isoAt(context.deps.now()) }),
		}),
		apply: action<ControlData, { sessionId: string; outcome: string }>({
			from: ["acknowledged"],
			to: "applied",
			role: "surface",
			input: z.strictObject({ sessionId: Id, outcome: Short }),
			event: "core.phase.directive.applied",
			async guard(context) {
				const worker = await sameWorker(context, context.record, context.actor.surface, context.input.sessionId);
				if (worker !== null) return worker;
				const head = await stepHead(context, context.record.data.runId, context.record.data.step);
				if (head === null) return LEDGER_DOWN;
				return gateRefusal(head, context.record.data.command) ?? superseded(context, context.record.data);
			},
			data: ({ record, input }) => ({ ...record.data, outcome: input.outcome }),
		}),
		refuse: action<ControlData, { sessionId: string }>({
			from: ["acknowledged"],
			to: "refused",
			role: "surface",
			input: Worker,
			async guard(context) {
				const worker = await sameWorker(context, context.record, context.actor.surface, context.input.sessionId);
				if (worker !== null) return worker;
				const head = await stepHead(context, context.record.data.runId, context.record.data.step);
				if (head === null) return LEDGER_DOWN;
				return gateRefusal(head, context.record.data.command) === null && (await superseded(context, context.record.data)) === null ? "no gate forbids this change" : null;
			},
			async data(context) {
				const head = await stepHead(context, context.record.data.runId, context.record.data.step);
				const why = gateRefusal(head ?? undefined, context.record.data.command) ?? (await superseded(context, context.record.data)) ?? "refused";
				return { ...context.record.data, refusedWhy: why };
			},
		}),
		expire: action<ControlData, Record<string, never>>({
			from: ["issued"],
			to: "expired",
			role: "server",
			input: Empty,
			async guard(context) {
				const ended = await stepEnded(context, context.record);
				if (ended === null) return LEDGER_DOWN;
				return ended ? null : "the step is still running";
			},
		}),
	},
	observe: {
		wants: (event) => event.kind === "session.end" || event.payload["action"] === "loop.transition",
		async handle(event, context) {
			if (event.graph_id === null) return;
			const issued = await allRecords<ControlData>(context, CONTROL, { keyPrefix: `${event.graph_id}|`, state: "issued" });
			for (const record of issued) await context.features.act(CONTROL, record.key, "expire", {});
		},
	},
});

export interface BoardData extends Pick<BoardAction, "runId" | "action" | "requestedBy" | "expectedVersion"> {
	readonly nonce: string;
	readonly step: string;
	readonly phase: string;
	readonly expiresAt: IsoTime;
	readonly rejectedWhy?: string;
}

const BoardInput = z.strictObject({
	runId: Id,
	nonce: z.string().uuid(),
	action: z.enum(["pause", "retry", "cancel"]),
	phase: Id,
	step: Id,
	ttlSeconds: z.number().int().min(30).max(3600).default(300),
});
type BoardInput = z.infer<typeof BoardInput>;

/** A run's version is the newest sequence of its loop transitions, 0 before the first. */
async function runVersion(context: ServerContext, runId: string): Promise<number | null> {
	const transitions = await transitionsOf(context, runId);
	return transitions === null ? null : (transitions.at(-1)?.seq ?? 0);
}

const COMMANDS: Record<BoardData["action"], PhaseControlCommand> = {
	pause: { kind: "pause" },
	retry: { kind: "redirect", instruction: "Retry the current step." },
	cancel: { kind: "abort", why: "Cancelled from the dashboard." },
};

const originOf = (data: BoardData): string => `${data.runId}|${data.nonce}`;

const directivesOf = (context: ServerContext, runId: string) => allRecords<ControlData>(context, CONTROL, { keyPrefix: `${runId}|` });

async function directiveOf(context: ServerContext, data: BoardData): Promise<FeatureRecord<ControlData> | undefined> {
	return (await directivesOf(context, data.runId)).find((record) => record.data.origin === originOf(data));
}

/** Issues the intent's directive once, at the run's next free sequence. */
function issueDirective(context: ServerContext, data: BoardData): Promise<void> {
	return context.lock(`core-directive:${data.runId}`, async () => {
		const directives = await directivesOf(context, data.runId);
		const origin = originOf(data);
		if (directives.some((record) => record.data.origin === origin)) return;
		const last = Math.max(0, ...directives.map((record) => record.data.directiveSeq));
		// A caller may take the next sequence meanwhile; its record replays instead of ours.
		for (let directiveSeq = last + 1; directiveSeq <= last + 8; directiveSeq += 1) {
			const made = await context.features.create<ControlData>(CONTROL, { runId: data.runId, directiveSeq, phase: data.phase, step: data.step, command: COMMANDS[data.action], origin });
			if (!made.ok || made.record.data.origin === origin) return;
		}
	});
}

const board = feature<BoardData>({
	id: BOARD,
	create: creation<BoardData, BoardInput>({
		role: "operator",
		input: BoardInput,
		key: (input) => `${input.runId}|${input.nonce}`,
		async guard(context) {
			return (await runVersion(context, context.input.runId)) === null ? LEDGER_DOWN : null;
		},
		async data(context) {
			const { input, actor, deps } = context;
			return {
				runId: input.runId as RunId,
				action: input.action,
				requestedBy: actor.surface as BoardAction["requestedBy"],
				expectedVersion: (await runVersion(context, input.runId)) ?? 0,
				nonce: input.nonce,
				phase: input.phase,
				step: input.step,
				expiresAt: addSeconds(deps.now(), input.ttlSeconds),
			};
		},
	}),
	actions: {
		confirm: action<BoardData, { nonce: string }>({
			from: ["drafted"],
			to: "confirmed",
			role: "operator",
			input: z.strictObject({ nonce: z.string().uuid() }),
			event: "core.action.confirmed",
			guard(context) {
				const { record, actor, input } = context;
				if (actor.surface !== record.data.requestedBy) return "only the requester confirms";
				if (input.nonce !== record.data.nonce) return "the nonce does not match the draft";
				return past(context, record.data.expiresAt) ? "the draft expired" : null;
			},
		}),
		execute: action<BoardData, Record<string, never>>({
			from: ["confirmed"],
			to: "executing",
			role: "operator",
			input: Empty,
			async guard(context) {
				const version = await runVersion(context, context.record.data.runId);
				if (version === null) return LEDGER_DOWN;
				return version === context.record.data.expectedVersion ? null : `the run advanced from version ${context.record.data.expectedVersion} to ${version}`;
			},
			effect: (context) => issueDirective(context, context.moved.data),
		}),
		"reject-changed": action<BoardData, Record<string, never>>({
			from: ["confirmed"],
			to: "rejected",
			role: "server",
			input: Empty,
			async guard(context) {
				const version = await runVersion(context, context.record.data.runId);
				if (version === null) return LEDGER_DOWN;
				return version === context.record.data.expectedVersion ? "the run has not changed" : null;
			},
			data: ({ record }) => ({ ...record.data, rejectedWhy: "the run changed after the draft" }),
		}),
		complete: action<BoardData, Record<string, never>>({
			from: ["executing"],
			to: "done",
			role: "server",
			input: Empty,
			event: "core.action.done",
			async guard(context) {
				const directive = await directiveOf(context, context.record.data);
				return directive?.state === "applied" ? null : "the transition has not committed";
			},
		}),
		"reject-refused": action<BoardData, Record<string, never>>({
			from: ["executing"],
			to: "rejected",
			role: "server",
			input: Empty,
			async guard(context) {
				const directive = await directiveOf(context, context.record.data);
				return directive === undefined || directive.state === "refused" || directive.state === "expired" ? null : "no gate refused the transition";
			},
			async data(context) {
				const directive = await directiveOf(context, context.record.data);
				return { ...context.record.data, rejectedWhy: directive?.data.refusedWhy ?? `the directive ${directive?.state ?? "was never issued"}` };
			},
		}),
		expire: action<BoardData, Record<string, never>>({
			from: ["drafted"],
			to: "rejected",
			role: "server",
			input: Empty,
			guard: (context) => (past(context, context.record.data.expiresAt) ? null : "the draft has not expired"),
			data: ({ record }) => ({ ...record.data, rejectedWhy: "the draft expired" }),
		}),
	},
	sweep: {
		everySeconds: 15,
		async run(context) {
			for (const record of await allRecords<BoardData>(context, BOARD, { state: ["drafted", "confirmed", "executing"] })) {
				if (record.state === "drafted") await context.features.act(BOARD, record.key, "expire", {});
				else if (record.state === "confirmed") {
					const executed = await context.features.act(BOARD, record.key, "execute", {});
					if (!executed.ok) await context.features.act(BOARD, record.key, "reject-changed", {});
				} else {
					// The executor may have stopped before it issued the directive.
					await issueDirective(context, record.data);
					const done = await context.features.act(BOARD, record.key, "complete", {});
					if (!done.ok) await context.features.act(BOARD, record.key, "reject-refused", {});
				}
			}
		},
	},
});

export const controlModules: readonly FeatureModule[] = [control, board];
