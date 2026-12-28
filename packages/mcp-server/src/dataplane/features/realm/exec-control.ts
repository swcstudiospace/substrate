import { z } from "zod";
import { action, creation, feature, type ActionContext } from "../../engine/types.ts";
import { keyOf, sessionIdSchema, textSchema } from "./shared.ts";

export interface ExecControlData {
	readonly sessionId: string;
	readonly execId: string;
	/** The highest directive sequence applied; lower or equal ones are refused. */
	readonly directiveSeq: number;
	readonly pausedSince: string | null;
	readonly exitCode: number | null;
	readonly why: string | null;
}

const seq = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
/** Scheduler states of the group's processes, as the daemon read them; `T` is stopped. */
const processStates = z.array(z.string().length(1)).min(1).max(1024);

/** Directives are delivered by the daemon holding the control socket; a direct call would only queue one. */
function fromDaemon<I>({ record, actor }: ActionContext<ExecControlData, I>): string | null {
	return actor.surface === record.owner ? null : "send the directive to the daemon's control socket: only it can prove delivery";
}

function newer({ record, input }: ActionContext<ExecControlData, { seq: number }>): string | null {
	return input.seq > record.data.directiveSeq ? null : `directive ${String(input.seq)} is not newer than ${String(record.data.directiveSeq)}`;
}

export const execControl = feature<ExecControlData>({
	id: "CF-REALM-02",
	create: creation({
		role: "surface",
		input: z.strictObject({ sessionId: sessionIdSchema, execId: z.string().min(1).max(128) }),
		key: (input) => keyOf(input.sessionId, input.execId, 0),
		data: ({ input }) => ({ sessionId: input.sessionId, execId: input.execId, directiveSeq: 0, pausedSince: null, exitCode: null, why: null }),
	}),
	actions: {
		pause: action<ExecControlData, { seq: number }>({
			from: ["running"],
			to: "pausing",
			role: "owner",
			input: z.strictObject({ seq }),
			guard: (context) => fromDaemon(context) ?? newer(context),
			data: ({ record, input }) => ({ ...record.data, directiveSeq: input.seq }),
		}),
		frozen: action<ExecControlData, { processStates: string[] }>({
			from: ["pausing"],
			to: "paused",
			role: "owner",
			input: z.strictObject({ processStates }),
			guard: (context) => fromDaemon(context) ?? (context.input.processStates.every((state) => state === "T") ? null : "the process group is not frozen"),
			data: ({ record, deps }) => ({ ...record.data, pausedSince: deps.now().toISOString() }),
			event: "realm.exec.paused",
		}),
		resume: action<ExecControlData, { seq: number; processStates: string[] }>({
			from: ["paused"],
			to: "running",
			role: "owner",
			input: z.strictObject({ seq, processStates }),
			guard: (context) =>
				fromDaemon(context) ?? newer(context) ?? (context.input.processStates.every((state) => state !== "T") ? null : "the process group has not resumed"),
			data: ({ record, input }) => ({ ...record.data, directiveSeq: input.seq, pausedSince: null }),
		}),
		stop: action<ExecControlData, { seq: number; why?: string | undefined }>({
			from: ["running", "pausing", "paused"],
			to: "terminating",
			role: "owner",
			input: z.strictObject({ seq, why: textSchema.optional() }),
			guard: (context) => fromDaemon(context) ?? newer(context),
			data: ({ record, input }) => ({ ...record.data, directiveSeq: input.seq, why: input.why ?? "stop directive" }),
		}),
		reaped: action<ExecControlData, { code: number; remaining: number }>({
			from: ["terminating"],
			to: "exited",
			role: "owner",
			input: z.strictObject({ code: z.number().int(), remaining: z.number().int().min(0) }),
			guard: (context) => fromDaemon(context) ?? (context.input.remaining === 0 ? null : "processes of the group are still alive"),
			data: ({ record, input }) => ({ ...record.data, exitCode: input.code }),
			event: "realm.exec.stopped",
		}),
		returned: action<ExecControlData, { code: number }>({
			from: ["running"],
			to: "exited",
			role: "owner",
			input: z.strictObject({ code: z.number().int() }),
			guard: fromDaemon,
			data: ({ record, input }) => ({ ...record.data, exitCode: input.code }),
		}),
		lost: action<ExecControlData, { why: string }>({
			from: ["running"],
			to: "lost",
			role: "owner",
			input: z.strictObject({ why: textSchema }),
			guard: fromDaemon,
			data: ({ record, input }) => ({ ...record.data, why: input.why }),
		}),
	},
});
