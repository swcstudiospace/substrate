/** CF-IDENTITY-06: a record of refused callers, and throttling that never touches a valid bearer's admission. */
import { z } from "zod";
import type { SubstrateConfig } from "../../../config.ts";
import { isGuestSurface, type Surface } from "../../../types.ts";
import type { IdentityAuthFailureWindow } from "../../catalogue/identity.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { configuredOperator, digestOf, message, NO_INPUT, SHORT, WHEN } from "./shared.ts";

export const LOCKOUT = "CF-IDENTITY-06";
export const WINDOW_MS = 60_000;
export const THROTTLE_AFTER = 30;
export const LOCK_AFTER = 100;
export const LOCKED_MS = 15 * 60_000;
/** Sources tracked at once; a flood of addresses must not grow the map without limit. */
const MAX_SOURCES = 10_000;
const LISTED = 20;
const REFRESH_MS = 5_000;

export interface FailureData extends IdentityAuthFailureWindow {
	readonly refused: readonly string[];
	readonly lastAt: string;
	readonly until?: string;
	readonly liftedBy?: string;
}

export interface RefusedCall {
	/** The caller's address; only its salted digest is kept. */
	readonly address: string;
	readonly reason: IdentityAuthFailureWindow["reason"];
	/** The guest seat or surface the bearer named, when it named one. */
	readonly surface?: Surface | undefined;
	readonly tool?: string | undefined;
}

export interface Throttle {
	readonly status: 429;
	readonly retryAfterS: number;
}

const INPUT = z.object({
	sourceDigest: SHORT,
	reason: z.enum(["unknown-bearer", "missing-bearer", "guest-refused", "fabric-refused"]),
	windowStart: WHEN,
	count: z.number().int().min(1),
	surface: SHORT.optional(),
	refused: z.array(SHORT).max(LISTED),
	lastAt: WHEN,
});
const COUNT = z.object({ count: z.number().int().min(1), lastAt: WHEN, refused: z.array(SHORT).max(LISTED).default([]) });
type Count = z.infer<typeof COUNT>;

/** Stable across instances and secret: derived from the configured tokens, which never leave the process. */
const salt = (config: SubstrateConfig): string => digestOf([...config.tokens.keys()].sort().join("\n"));

interface Source {
	readonly sourceDigest: string;
	readonly reason: RefusedCall["reason"];
	surface: Surface | undefined;
	windowStart: number;
	lastAt: number;
	count: number;
	refused: string[];
	key: string | null;
	state: "counting" | "throttled" | "locked" | "lifted";
	until: number;
}

export class AuthFailures {
	private readonly sources = new Map<string, Source>();
	private loadedAt = Number.NEGATIVE_INFINITY;

	/** Counts a refusal. Answers the throttle to send instead of the plain 401 or 403, or null. */
	async refused(context: ServerContext, call: RefusedCall): Promise<Throttle | null> {
		const now = context.deps.now().getTime();
		const sourceDigest = call.reason === "guest-refused" && call.surface !== undefined ? digestOf(`seat:${call.surface}`) : digestOf(`${salt(context.deps.config)}:${call.address}`);
		const id = `${sourceDigest}|${call.reason}`;
		let source = this.sources.get(id);
		// A lockout that has passed starts over, whichever replica released its record.
		if (source === undefined || (source.state === "locked" ? now >= source.until : source.state !== "lifted" && now - source.lastAt >= WINDOW_MS)) {
			if (this.sources.size >= MAX_SOURCES) this.sources.delete(this.sources.keys().next().value ?? "");
			source = { sourceDigest, reason: call.reason, surface: call.surface, windowStart: now, lastAt: now, count: 0, refused: [], key: null, state: "counting", until: 0 };
			this.sources.set(id, source);
		}
		if (source.state === "lifted" && source.key !== null) {
			const moved = await context.features.act(LOCKOUT, source.key, "resume", { count: 1, lastAt: new Date(now).toISOString() });
			if (moved.ok) Object.assign(source, { state: "counting", count: 0, refused: [] });
		}
		source.count += 1;
		source.lastAt = now;
		if (call.tool !== undefined && source.refused.length < LISTED) source.refused.push(call.tool.slice(0, 128));
		await this.escalate(context, source);
		return this.throttle(source, now);
	}

	/** A failed write leaves the source counting, so nothing is throttled that is not on record; the next refusal retries. */
	private async escalate(context: ServerContext, source: Source): Promise<void> {
		try {
			const input = { count: source.count, lastAt: new Date(source.lastAt).toISOString(), refused: source.refused };
			if (source.state === "counting" && source.count > THROTTLE_AFTER) {
				if (source.key === null) {
					const made = await context.features.create(LOCKOUT, { ...input, sourceDigest: source.sourceDigest, reason: source.reason, windowStart: new Date(source.windowStart).toISOString(), ...(source.surface === undefined ? {} : { surface: source.surface }) });
					if (!made.ok) return;
					source.key = made.record.key;
				}
				if ((await context.features.act(LOCKOUT, source.key, "throttle", input)).ok) source.state = "throttled";
			} else if (source.state === "throttled" && source.count > LOCK_AFTER && source.key !== null) {
				if ((await context.features.act(LOCKOUT, source.key, "lock", input)).ok) {
					source.state = "locked";
					source.until = source.lastAt + LOCKED_MS;
				}
			}
		} catch (cause) {
			process.stderr.write(`[substrate] auth refusals counted but not recorded: ${message(cause)}\n`);
		}
	}

	private throttle(source: Source, now: number): Throttle | null {
		if (source.state === "locked" && now < source.until) return { status: 429, retryAfterS: Math.ceil((source.until - now) / 1000) };
		if (source.state === "throttled" && now - source.lastAt < WINDOW_MS) return { status: 429, retryAfterS: Math.ceil(WINDOW_MS / 1000) };
		return null;
	}

	/**
	 * Asked before a request is served. A valid bearer is never held back for another caller's failures; a guest seat is
	 * held for its own, and an unauthenticated source for what it did itself.
	 */
	async admit(context: ServerContext, caller: { readonly address: string; readonly surface: Surface | null }): Promise<Throttle | null> {
		if (caller.surface !== null && !isGuestSurface(caller.surface)) return null;
		await this.refresh(context);
		const now = context.deps.now().getTime();
		const source = caller.surface === null ? digestOf(`${salt(context.deps.config)}:${caller.address}`) : digestOf(`seat:${caller.surface}`);
		for (const reason of caller.surface === null ? (["unknown-bearer", "missing-bearer", "fabric-refused"] as const) : (["guest-refused"] as const)) {
			const held = this.sources.get(`${source}|${reason}`);
			const throttle = held === undefined ? null : this.throttle(held, now);
			if (throttle !== null) return throttle;
		}
		return null;
	}

	/** Takes up throttles and lifts other instances recorded. */
	private async refresh(context: ServerContext): Promise<void> {
		const now = context.deps.now().getTime();
		if (now - this.loadedAt < REFRESH_MS) return;
		this.loadedAt = now;
		try {
			for await (const record of walkRecords<FailureData>(context, LOCKOUT, { state: ["throttled", "locked", "lifted"] })) {
				const data = record.data;
				const id = `${data.sourceDigest}|${data.reason}`;
				const known = this.sources.get(id);
				if (known !== undefined && known.windowStart > Date.parse(data.windowStart)) continue;
				this.sources.set(id, {
					sourceDigest: data.sourceDigest,
					reason: data.reason,
					surface: data.surface as Surface | undefined,
					windowStart: Date.parse(data.windowStart),
					lastAt: Math.max(Date.parse(data.lastAt), known?.lastAt ?? 0),
					count: Math.max(data.count, known?.count ?? 0),
					refused: known?.refused ?? [...data.refused],
					key: record.key,
					state: record.state as Source["state"],
					until: data.until === undefined ? 0 : Date.parse(data.until),
				});
			}
		} catch (cause) {
			process.stderr.write(`[substrate] auth lockouts not reloaded: ${message(cause)}\n`);
		}
	}

	lifted(sourceDigest: string, reason: string): void {
		const source = this.sources.get(`${sourceDigest}|${reason}`);
		if (source !== undefined) source.state = "lifted";
	}

	/** The newest refusal of a record this instance has seen. */
	lastAt(data: FailureData): string {
		const held = this.sources.get(`${data.sourceDigest}|${data.reason}`);
		return held !== undefined && held.lastAt > Date.parse(data.lastAt) ? new Date(held.lastAt).toISOString() : data.lastAt;
	}

	/** Drops the window a record covered; a later window of the same source stays. */
	forget(data: FailureData): void {
		const id = `${data.sourceDigest}|${data.reason}`;
		if (this.sources.get(id)?.windowStart === Date.parse(data.windowStart)) this.sources.delete(id);
	}

	/** Refused tool names of a source as counted here, beyond what its record held when it was throttled. */
	listed(data: FailureData): readonly string[] {
		return this.sources.get(`${data.sourceDigest}|${data.reason}`)?.refused ?? data.refused;
	}
}

export function lockoutModule(failures: AuthFailures): FeatureModule {
	const counted = (data: FailureData, input: Count): FailureData => ({ ...data, count: input.count, lastAt: input.lastAt, refused: input.refused });
	return feature<FailureData>({
		id: LOCKOUT,
		read: (actor) => actor.isOperator,
		create: creation<FailureData, z.infer<typeof INPUT>>({
			role: "server",
			input: INPUT,
			key: (input) => `${input.sourceDigest}|${input.reason}|${input.windowStart}`,
			data: ({ input }) => input,
		}),
		actions: {
			throttle: action<FailureData, Count>({
				from: ["counting"],
				to: "throttled",
				role: "server",
				input: COUNT,
				guard: ({ input }) => (input.count > THROTTLE_AFTER ? null : "the window threshold is not exceeded"),
				data: ({ record, input }) => counted(record.data, input),
				event: "identity.auth.throttled",
			}),
			lock: action<FailureData, Count>({
				from: ["throttled"],
				to: "locked",
				role: "server",
				input: COUNT,
				guard: ({ input }) => (input.count > LOCK_AFTER ? null : "the lockout threshold is not exceeded"),
				data: ({ record, input, deps }) => ({ ...counted(record.data, input), until: new Date(deps.now().getTime() + LOCKED_MS).toISOString() }),
				event: "identity.auth.locked",
			}),
			cool: action<FailureData, unknown>({
				from: ["throttled"],
				to: "expired",
				role: "server",
				input: NO_INPUT,
				guard: ({ record, deps }) => (deps.now().getTime() - Date.parse(failures.lastAt(record.data)) >= WINDOW_MS ? null : "refusals are still arriving"),
				effect: async ({ record }) => failures.forget(record.data),
			}),
			release: action<FailureData, unknown>({
				from: ["locked"],
				to: "expired",
				role: "server",
				input: NO_INPUT,
				guard: ({ record, deps }) => (record.data.until !== undefined && deps.now().toISOString() >= record.data.until ? null : "the lockout has not passed"),
				effect: async ({ record }) => failures.forget(record.data),
			}),
			lift: action<FailureData, unknown>({
				from: ["locked"],
				to: "lifted",
				role: "operator",
				input: NO_INPUT,
				guard: ({ actor, deps }) => (configuredOperator(deps.config, actor) ? null : "only a configured operator lifts a lockout"),
				data: ({ record, actor }) => ({ ...record.data, liftedBy: actor.surface }),
				effect: async ({ record }) => failures.lifted(record.data.sourceDigest, record.data.reason),
				event: "identity.auth.lifted",
			}),
			resume: action<FailureData, Count>({
				from: ["lifted"],
				to: "counting",
				role: "server",
				input: COUNT,
				data: ({ record, input }) => counted(record.data, input),
			}),
		},
		queries: {
			refusals: query<unknown>({
				role: "operator",
				input: NO_INPUT,
				run: async (context) => {
					const sources = [];
					for await (const record of walkRecords<FailureData>(context, LOCKOUT)) sources.push({ ...record.data, state: record.state, key: record.key, refused: failures.listed(record.data) });
					return { sources };
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for await (const record of walkRecords(context, LOCKOUT, { state: ["throttled", "locked"] })) {
					await context.features.act(LOCKOUT, record.key, record.state === "locked" ? "release" : "cool");
				}
			},
		},
	});
}
