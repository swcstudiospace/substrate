/**
 * `context_append` and `context_window`: the service both doors call, and the MCP registration.
 *
 * `SUBSTRATE_CONTEXT_WINDOW=on` enables it. Off, every call is refused with `context-window.disabled` and
 * Dragonfly is never touched. On, a Dragonfly that cannot answer never fails the caller: an append answers
 * `stored: false` and a read an empty window, both marked `degraded`.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { bunRedis } from "../cache.ts";
import type { SubstrateConfig } from "../config.ts";
import { json, surfaceClaimRefusal } from "../mcp-attribution.ts";
import { redact } from "../redact.ts";
import { SURFACES, type Surface } from "../types.ts";
import { assemble, type Assembly } from "./assemble.ts";
import { DragonflyContextStore } from "./dragonfly-store.ts";
import { MAX_INPUT_CHARS, MAX_ITEM_CHARS } from "./store.ts";
import { ITEM_KINDS, type ContextItem, type ContextStore } from "./types.ts";

export const CONTEXT_WINDOW_DISABLED = "context-window.disabled";
export const CONTEXT_WINDOW_DISABLED_MESSAGE = "the context window is off (SUBSTRATE_CONTEXT_WINDOW)";
export const DEFAULT_BUDGET_TOKENS = 4_000;
export const MAX_BUDGET_TOKENS = 1_000_000;

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,199}$/;

export const APPEND_INPUT = z.object({
	session_id: z.string().regex(SESSION_ID).describe("your own session id"),
	text: z.string().min(1).max(MAX_INPUT_CHARS).describe(`the content; cut to ${MAX_ITEM_CHARS} characters after redaction`),
	kind: z.enum(ITEM_KINDS).optional().describe("output (default, an assistant output chunk), pinned, steering or recall"),
	id: z.string().min(1).max(200).optional().describe("chunk id; a repeat in the same session is ignored. Default: a hash of kind and text"),
	surface: z.enum(SURFACES).optional().describe("must be your own surface"),
});

export const WINDOW_INPUT = z.object({
	session_id: z.string().regex(SESSION_ID).describe("your own session id"),
	budget_tokens: z.number().int().min(1).max(MAX_BUDGET_TOKENS).optional().describe(`estimated-token budget (default ${DEFAULT_BUDGET_TOKENS})`),
	surface: z.enum(SURFACES).optional().describe("must be your own surface"),
});

export interface Refused {
	ok: false;
	reason: string;
	error: string;
}

export interface Appended {
	ok: true;
	id: string;
	/** False for a duplicate, and when the store could not be reached. */
	stored: boolean;
	duplicate: boolean;
	truncated: boolean;
	degraded: boolean;
}

export type Window = { ok: true; degraded: boolean } & Assembly;

/** What the sessions surface of the data plane does to a window (CF-SESSIONS-06 and 07). Each answers null while it is not running. */
export interface WindowPlane {
	/** The items a read serves. */
	filter(surface: Surface, sessionId: string, items: readonly ContextItem[]): Promise<{ items: ContextItem[]; degraded: boolean } | null>;
	/** Pins one slot through the pin ledger. */
	pin(surface: Surface, input: { session_id: string; slot: string; text: string }): Promise<{ ok: true; duplicate: boolean } | Refused> | null;
}

export class ContextWindow {
	plane: WindowPlane | null = null;

	constructor(
		private readonly enabled: boolean,
		/** Null when no Dragonfly is configured: every answer is degraded. */
		private readonly store: ContextStore | null,
		private readonly now: () => number = Date.now,
	) {}

	/** The backing store, or null when the window is off or unconfigured. */
	backingStore(): ContextStore | null {
		return this.enabled ? this.store : null;
	}

	async append(callerSurface: Surface | null, input: z.infer<typeof APPEND_INPUT>): Promise<Appended | Refused> {
		const surface = this.admit(callerSurface, input.surface);
		if (typeof surface !== "string") return surface;
		const kind = input.kind ?? "output";
		const clean = redact(input.text);
		const truncated = clean.length > MAX_ITEM_CHARS;
		const text = truncated ? clean.slice(0, MAX_ITEM_CHARS) : clean;
		// The default id follows the stored text. A supplied id that redaction would rewrite is hashed instead, so the
		// secret is not stored and two such ids stay distinct.
		const id =
			input.id !== undefined && redact(input.id) === input.id
				? input.id
				: createHash("sha256").update(input.id ?? `${kind}\n${text}`).digest("hex").slice(0, 32);
		const item: ContextItem = {
			id,
			kind,
			text,
			at: this.now(),
			truncated,
		};
		if (kind === "pinned" && this.plane !== null) {
			const slot = input.id !== undefined && id === input.id && id.length <= 64 && !id.includes("|") ? id : createHash("sha256").update(id).digest("hex").slice(0, 32);
			const pinned = this.plane.pin(surface, { session_id: input.session_id, slot, text });
			if (pinned !== null) {
				const result = await pinned;
				return result.ok ? { ok: true, id, stored: !result.duplicate, duplicate: result.duplicate, truncated, degraded: false } : result;
			}
		}
		let outcome: Awaited<ReturnType<ContextStore["append"]>> | null = null;
		if (this.store !== null) {
			try {
				outcome = await this.store.append({ surface, sessionId: input.session_id }, item);
			} catch (cause) {
				warn(cause);
			}
		}
		return { ok: true, id: item.id, stored: outcome === "stored", duplicate: outcome === "duplicate", truncated, degraded: outcome === null };
	}

	async window(callerSurface: Surface | null, input: z.infer<typeof WINDOW_INPUT>): Promise<Window | Refused> {
		const surface = this.admit(callerSurface, input.surface);
		if (typeof surface !== "string") return surface;
		const budget = input.budget_tokens ?? DEFAULT_BUDGET_TOKENS;
		let items: ContextItem[] = [];
		let degraded = this.store === null;
		if (this.store !== null) {
			try {
				items = await this.store.read({ surface, sessionId: input.session_id });
			} catch (cause) {
				warn(cause);
				degraded = true;
			}
		}
		const filtered = this.plane === null ? null : await this.plane.filter(surface, input.session_id, items);
		return { ok: true, degraded: degraded || (filtered?.degraded ?? false), ...assemble(filtered?.items ?? items, budget) };
	}

	/** The surface the call acts as, or why it is refused. The flag is answered first. */
	private admit(callerSurface: Surface | null, claimed: Surface | undefined): Surface | Refused {
		if (!this.enabled) return { ok: false, reason: CONTEXT_WINDOW_DISABLED, error: CONTEXT_WINDOW_DISABLED_MESSAGE };
		if (callerSurface === null) return { ok: false, reason: "context-window.unauthenticated", error: "the context window needs an authenticated surface" };
		const refused = surfaceClaimRefusal(callerSurface, claimed);
		return refused === null ? callerSurface : { ok: false, reason: "context-window.foreign-surface", error: refused };
	}
}

const WARN_INTERVAL_MS = 60_000;
let warnedAt = 0;

function warn(cause: unknown): void {
	const now = Date.now();
	if (now - warnedAt < WARN_INTERVAL_MS) return;
	warnedAt = now;
	process.stderr.write(`[substrate] context window degraded: ${redact(String(cause))}\n`);
}

const instances = new WeakMap<SubstrateConfig, ContextWindow>();

/** Replaces one config's window, so a test can give the real doors an in-process store. */
export function useContextWindow(config: SubstrateConfig, window: ContextWindow): void {
	instances.set(config, window);
}

/** One per config, so both doors and every MCP request share one Dragonfly connection. */
export function contextWindowFor(config: SubstrateConfig): ContextWindow {
	let instance = instances.get(config);
	if (instance === undefined) {
		const enabled = config.contextWindow;
		const store =
			enabled && config.dragonflyUrl !== undefined && config.dragonflyRefused === null
				? new DragonflyContextStore(bunRedis(config.dragonflyUrl, { connectTimeoutMs: config.cacheConnectTimeoutMs, commandTimeoutMs: config.cacheCommandTimeoutMs }))
				: null;
		instance = new ContextWindow(enabled, store);
		instances.set(config, instance);
	}
	return instance;
}

function reply(result: Appended | Window | Refused) {
	return result.ok ? json(result) : { ...json(result), isError: true };
}

export function registerContextWindowTools(server: McpServer, contextWindow: ContextWindow, callerSurface: Surface | null): void {
	server.registerTool(
		"context_append",
		{
			title: "Append to your context window",
			description:
				"Keeps an assistant output chunk or a pinned item (also steering or recall text) in your own surface and session's bounded, expiring context window. " +
				"The text is redacted before it is stored, and a repeated id is ignored. `degraded: true` means it was not stored; carry on.",
			inputSchema: APPEND_INPUT.shape,
		},
		async (input) => reply(await contextWindow.append(callerSurface, input)),
	);
	server.registerTool(
		"context_window",
		{
			title: "Read your context window",
			description:
				"Your own session's context window within an estimated token budget: pinned first, then steering, recall and recent output. " +
				"`dropped` lists what did not fit; token counts are estimates. `degraded: true` means the store did not answer.",
			inputSchema: WINDOW_INPUT.shape,
			annotations: { readOnlyHint: true },
		},
		async (input) => reply(await contextWindow.window(callerSurface, input)),
	);
}
