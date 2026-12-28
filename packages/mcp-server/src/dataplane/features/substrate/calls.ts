/** CF-SUBSTRATE-06 and 07: one claim per tool call, and one deadline for everything a request does. */
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { z } from "zod";
import { within } from "../../../fabric/gather.ts";
import type { Read } from "../../../fabric/gather.ts";
import type { DeadlineBudget, ToolCallClaim } from "../../catalogue/substrate.ts";
import { action, creation, feature, walkRecords } from "../../engine/types.ts";
import type { FeatureApi, FeatureModule, FeatureRecord, ServerContext } from "../../engine/types.ts";
import { canonical, ident, noInput, sha256, sha256Hex } from "./shared.ts";

const CLAIM = "CF-SUBSTRATE-06";
const REQUEST = "CF-SUBSTRATE-07";
const MAX_RESULT_CHARS = 65_536;

// ── 06: tool-call idempotency ───────────────────────────────────────────────

/** One server process: what a claim is held by. The host is a digest, so no host name is stored. */
export interface ProcessId {
	readonly host: string;
	readonly pid: number;
	readonly instance: string;
}

const SELF: ProcessId = { host: sha256(hostname()).slice(0, 16), pid: process.pid, instance: randomUUID() };

/** True only when the process is certainly gone: a process of another host cannot be judged from here. */
function processGone(holder: ProcessId): boolean {
	if (holder.host !== SELF.host || holder.instance === SELF.instance) return false;
	// Another instance under this process's own id is a predecessor, as after a restart in the same container.
	if (holder.pid === SELF.pid) return true;
	try {
		process.kill(holder.pid, 0);
		return false;
	} catch (cause) {
		return (cause as { code?: unknown }).code === "ESRCH";
	}
}

interface ClaimData extends ToolCallClaim {
	/** The server process running the call; null for a claim a surface made itself. */
	readonly holder: ProcessId | null;
	/** Names the attempt holding the claim, so only it may settle. */
	readonly token: string | null;
	readonly expiresAt: string | null;
	/** The recorded result as JSON; null when unsettled or too large to keep. */
	readonly result: string | null;
}

export interface ClaimOptions {
	/** Whether the process holding a claim is certainly gone. */
	readonly gone?: (holder: ProcessId) => boolean;
}

export function claimModule(options: ClaimOptions = {}): FeatureModule {
	const gone = options.gone ?? processGone;
	return feature<ClaimData>({
		id: CLAIM,
		// A result can carry what the tool read or wrote, so only the calling surface and operators see its claim.
		read: (actor, record) => actor.isOperator || actor.surface === record.data.surface,
		// Emitted by `runIdempotent`: a replay moves no record.
		observedEvents: ["substrate.tool.replayed"],
		create: creation({
			role: "surface",
			input: z.object({ tool: ident(80), callId: ident(100), argsSha256: sha256Hex, surface: ident(40).optional() }).strict(),
			// An outside caller claims only under its authenticated surface; `surface` is for the server's gate.
			key: (input, actor) => `${actor.isServer ? (input.surface ?? actor.surface) : actor.surface}|${input.tool}|${input.callId}`,
			state: "UNCLAIMED",
			data: ({ input, actor }) => ({
				surface: actor.isServer ? (input.surface ?? actor.surface) : actor.surface,
				tool: input.tool,
				callId: input.callId,
				argsSha256: input.argsSha256,
				resultRef: null,
				token: null,
				expiresAt: null,
				result: null,
				holder: null,
			}),
		}),
		actions: {
			claim: action({
				from: ["UNCLAIMED"],
				to: "IN_FLIGHT",
				role: "owner",
				input: z.object({ token: ident(64), argsSha256: sha256Hex, leaseSeconds: z.number().int().min(1).max(3600) }).strict(),
				guard: ({ record, input }) => (input.argsSha256 === record.data.argsSha256 ? null : "this call id was used with other arguments"),
				data: ({ record, input, actor, deps }) => ({
					...record.data,
					token: input.token,
					expiresAt: new Date(deps.now().getTime() + input.leaseSeconds * 1000).toISOString(),
					holder: actor.isServer ? SELF : null,
				}),
			}),
			settle: action({
				from: ["IN_FLIGHT"],
				to: "SETTLED",
				role: "owner",
				input: z.object({ token: ident(64), result: z.string().max(MAX_RESULT_CHARS).nullable() }).strict(),
				guard: ({ record, input }) => (input.token === record.data.token ? null : "another attempt holds the claim"),
				data: ({ record, input }) => ({ ...record.data, result: input.result, resultRef: input.result === null ? null : sha256(input.result), expiresAt: null }),
			}),
			expire: action({
				from: ["IN_FLIGHT"],
				to: "UNCLAIMED",
				role: "server",
				input: noInput,
				// A missing receipt proves nothing: a long call has none until it ends. A server claim is released only once
				// the process running it is gone.
				guard: ({ record, deps }) => {
					const { expiresAt, holder } = record.data;
					if (expiresAt === null || Date.parse(expiresAt) > deps.now().getTime()) return "the claim has not expired";
					return holder === null || gone(holder) ? null : "the process running the call may still be alive, so the effect is unknown";
				},
				data: ({ record }) => ({ ...record.data, token: null, expiresAt: null, holder: null }),
			}),
			conflict: action({
				from: ["SETTLED"],
				to: "CONFLICT",
				role: "owner",
				input: z.object({ argsSha256: sha256Hex }).strict(),
				event: "substrate.tool.conflict",
				guard: ({ record, input }) => (input.argsSha256 === record.data.argsSha256 ? "the arguments are the same" : null),
			}),
			refuse: action({ from: ["CONFLICT"], to: "SETTLED", role: "owner", input: noInput }),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for await (const record of walkRecords<ClaimData>(context, CLAIM, { state: ["IN_FLIGHT", "CONFLICT"] })) {
					await context.features.act(CLAIM, record.key, record.state === "IN_FLIGHT" ? "expire" : "refuse");
				}
			},
		},
	});
}

export const CLAIM_MODULE: FeatureModule = claimModule();

export interface ToolCall {
	readonly surface: string;
	readonly tool: string;
	readonly callId: string;
	readonly args: unknown;
	readonly mutating: boolean;
	/** The tool already deduplicates on its own key. */
	readonly nativeKey?: boolean;
}

export type CallOutcome =
	| { readonly status: "executed"; readonly result: unknown }
	/** `result` is null and `truncated` true when the first result was too large to keep. */
	| { readonly status: "replayed"; readonly result: unknown; readonly truncated: boolean }
	| { readonly status: "in_flight" }
	| { readonly status: "refused"; readonly reason: string };

/** Runs `execute` once per `surface + tool + call id`; a retry after a lost response gets the first result. */
export async function runIdempotent(context: ServerContext, call: ToolCall, execute: () => Promise<unknown>, leaseSeconds = 60): Promise<CallOutcome> {
	const { features, deps } = context;
	const argsSha256 = sha256(canonical(call.args));
	const unavailable = async (): Promise<CallOutcome> =>
		call.mutating && call.nativeKey !== true ? { status: "refused", reason: "the claim store is unavailable" } : { status: "executed", result: await execute() };
	let record: FeatureRecord<ClaimData>;
	const token = randomUUID();
	try {
		const created = await features.create<ClaimData>(CLAIM, { surface: call.surface, tool: call.tool, callId: call.callId, argsSha256 });
		if (!created.ok) return created.code === "dataplane.unavailable" || created.code === "dataplane.disabled" ? unavailable() : { status: "refused", reason: created.error };
		record = created.record;
	} catch {
		return unavailable();
	}
	if (record.data.argsSha256 !== argsSha256) {
		if (record.state === "SETTLED") {
			await features.act(CLAIM, record.key, "conflict", { argsSha256 });
			await features.act(CLAIM, record.key, "refuse");
		}
		return { status: "refused", reason: "this call id was used with other arguments" };
	}
	if (record.state === "SETTLED" || record.state === "CONFLICT") {
		await deps.substrate.emit({
			surface: "substrate",
			kind: "note",
			summary: `tool call replayed: ${call.tool}`,
			action: "substrate.tool.replayed",
			payload: { tool: call.tool, call_id: call.callId, caller: call.surface },
		}, { writer: "server" });
		const stored = record.data.result;
		return stored === null ? { status: "replayed", result: null, truncated: true } : { status: "replayed", result: JSON.parse(stored), truncated: false };
	}
	if (record.state === "IN_FLIGHT") return { status: "in_flight" };
	const claimed = await features.act<ClaimData>(CLAIM, record.key, "claim", { token, argsSha256, leaseSeconds });
	if (!claimed.ok) return claimed.code === "dataplane.unavailable" ? unavailable() : { status: "in_flight" };
	// A throw leaves the claim in flight while this process lives: the effect is unknown.
	const result = await execute();
	const encoded = JSON.stringify(result) ?? "null";
	await features.act(CLAIM, record.key, "settle", { token, result: encoded.length > MAX_RESULT_CHARS ? null : encoded });
	return { status: "executed", result };
}

// ── 07: deadlines ───────────────────────────────────────────────────────────

interface RequestData extends DeadlineBudget {}

const spent = z.record(z.string().max(64), z.number().min(0).max(3_600_000)).refine((value) => Object.keys(value).length <= 32, "at most 32 entries");

export interface DeadlineOptions {
	/** The server ceiling, which is also the default for a call without a deadline. */
	readonly ceilingMs?: number;
}

export function deadlineModule(options: DeadlineOptions = {}): FeatureModule {
	const ceilingMs = options.ceilingMs ?? 30_000;
	return feature<RequestData>({
		id: REQUEST,
		create: creation({
			role: "surface",
			input: z.object({ requestId: ident(128), budgetMs: z.number().int().min(1).max(3_600_000).optional() }).strict(),
			key: (input) => input.requestId,
			data: ({ input, deps }) => ({
				requestId: input.requestId,
				deadlineAt: new Date(deps.now().getTime() + Math.min(input.budgetMs ?? ceilingMs, ceilingMs)).toISOString(),
				spentMs: {},
			}),
		}),
		actions: {
			start: action({
				from: ["OPEN"],
				to: "SPENDING",
				role: "owner",
				input: noInput,
				guard: ({ record, deps }) => (Date.parse(record.data.deadlineAt) > deps.now().getTime() ? null : "the deadline has passed"),
			}),
			complete: action({
				from: ["SPENDING"],
				to: "COMPLETED",
				role: "owner",
				input: z.object({ spentMs: spent }).strict(),
				guard: ({ record, deps }) => (Date.parse(record.data.deadlineAt) > deps.now().getTime() ? null : "the deadline has passed"),
				data: ({ record, input }) => ({ ...record.data, spentMs: input.spentMs }),
			}),
			expire: action({
				from: ["OPEN", "SPENDING"],
				to: "EXPIRED",
				role: "owner",
				input: z.object({ spentMs: spent.optional() }).strict().optional(),
				event: "substrate.request.expired",
				guard: ({ record, deps }) => (Date.parse(record.data.deadlineAt) <= deps.now().getTime() ? null : "the deadline has not passed"),
				data: ({ record, input }) => ({ ...record.data, spentMs: input?.spentMs ?? record.data.spentMs }),
			}),
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for await (const record of walkRecords<RequestData>(context, REQUEST, { state: ["OPEN", "SPENDING"] })) await context.features.act(REQUEST, record.key, "expire");
			},
		},
	});
}

export type ReadStep<T> = { readonly status: "ok"; readonly value: T } | { readonly status: "failed" | "timeout" | "not_started" };

export type WriteStep<T> =
	| { readonly status: "ok"; readonly value: T }
	| { readonly status: "failed" }
	| { readonly status: "not_performed" }
	/** The write was sent and may have committed: retry with the same call id to learn the result. */
	| { readonly status: "unknown"; readonly replayable: true; readonly callId: string };

/** One request's budget: every dependency call gets what is left, and nothing starts once it is gone. */
export class RequestBudget {
	readonly #deadlineAt: number;
	readonly #now: () => Date;
	readonly #spentMs: Record<string, number> = {};
	#started = false;

	constructor(
		readonly requestId: string,
		deadlineAt: string,
		private readonly features: FeatureApi,
		now: () => Date,
	) {
		this.#deadlineAt = Date.parse(deadlineAt);
		this.#now = now;
	}

	remainingMs(): number {
		return Math.max(0, this.#deadlineAt - this.#now().getTime());
	}

	async #spend<T>(plane: string, work: () => Promise<T>): Promise<Read<T>> {
		if (!this.#started) {
			this.#started = true;
			await this.features.act(REQUEST, this.requestId, "start").catch(() => undefined);
		}
		const from = this.#now().getTime();
		const answer = await within(work, this.remainingMs());
		this.#spentMs[plane] = (this.#spentMs[plane] ?? 0) + Math.max(0, this.#now().getTime() - from);
		return answer;
	}

	async read<T>(plane: string, work: () => Promise<T>): Promise<ReadStep<T>> {
		if (this.remainingMs() === 0) return { status: "not_started" };
		const answer = await this.#spend(plane, work);
		return answer.ok ? { status: "ok", value: answer.value } : { status: answer.reason };
	}

	/** `work` should run under {@link runIdempotent} with `callId`, so that an unknown outcome can be asked for again. */
	async write<T>(plane: string, callId: string, work: () => Promise<T>): Promise<WriteStep<T>> {
		if (this.remainingMs() === 0) return { status: "not_performed" };
		const answer = await this.#spend(plane, work);
		if (answer.ok) return { status: "ok", value: answer.value };
		return answer.reason === "timeout" ? { status: "unknown", replayable: true, callId } : { status: "failed" };
	}

	/** Records the end of the request once the response is sent. */
	async finish(): Promise<void> {
		const action = this.remainingMs() === 0 ? "expire" : "complete";
		await this.features.act(REQUEST, this.requestId, action, { spentMs: this.#spentMs }).catch(() => undefined);
	}
}

/** Opens a request's budget. A store that cannot record it does not stop the deadline from holding. */
export async function openBudget(context: ServerContext, requestId: string, budgetMs?: number, ceilingMs = 30_000): Promise<RequestBudget> {
	const fallback = new Date(context.deps.now().getTime() + Math.min(budgetMs ?? ceilingMs, ceilingMs)).toISOString();
	let deadlineAt = fallback;
	try {
		const created = await context.features.create<RequestData>(REQUEST, budgetMs === undefined ? { requestId } : { requestId, budgetMs });
		if (created.ok) deadlineAt = created.record.data.deadlineAt;
	} catch {
		// The computed deadline applies.
	}
	return new RequestBudget(requestId, deadlineAt, context.features, context.deps.now);
}
