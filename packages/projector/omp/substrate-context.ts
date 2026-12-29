/**
 * Omp extension: keeps each finished assistant message in the substrate's context window
 * (`POST /context/append`, surface omp), snapshots the window at compaction and shutdown, and puts the restored
 * snapshot back into the conversation after a compaction or a resume (data plane feature CF-SESSIONS-08).
 *
 * Installed as a symlink: ~/.omp/agent/extensions/substrate-context.ts → this file.
 *
 * Off unless `SUBSTRATE_OMP_CONTEXT_WINDOW=on` in Omp's environment; the server has its own switch
 * (`SUBSTRATE_CONTEXT_WINDOW`). The handler never waits for the request and never throws: a failed or slow
 * append is dropped, and at most MAX_IN_FLIGHT requests run at once.
 *
 * No import from the Omp package: the types below are structural copies.
 */
import { createHash } from "node:crypto";
import { callTool, dataplaneEnabled, recordOf, type Link } from "../src/dataplane/client.ts";
import { resolveBearer, type FetchLike, type OmpContext } from "./substrate-skills.ts";

export const MAX_IN_FLIGHT = 4;
/** Token budget of a restored snapshot. */
export const RESTORE_BUDGET_TOKENS = 4_000;
const SNAPSHOT = "CF-SESSIONS-08";
/** Longest text sent; the server accepts no more. */
export const MAX_SEND_CHARS = 200_000;
/** The server's bounds on an append; a request outside them is refused. */
const MAX_ID_CHARS = 200;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,199}$/;

export interface MessageEndEvent {
	message?: { role?: unknown; content?: unknown; timestamp?: unknown };
}

export interface RestoredMessage {
	message: { customType: "substrate-context"; content: string; display: boolean };
}

export interface OmpPi {
	// `unknown`, not `void`: Omp awaits what a handler returns, and the rehydration handlers below are async.
	on(event: "message_end", handler: (event: MessageEndEvent, ctx?: OmpContext) => unknown): void;
	on(event: "session_start" | "session_switch" | "session_compact" | "session_shutdown", handler: (event: unknown, ctx?: OmpContext) => unknown): void;
	on(event: "before_agent_start", handler: (event: unknown, ctx?: OmpContext) => Promise<RestoredMessage | undefined>): void;
}

export interface HandlerOptions {
	fetchImpl: FetchLike;
	url: string;
	timeoutMs: number;
	/** Explicit bearer (tests). When absent, resolved per call. */
	bearer?: string;
}

/** The text blocks of an assistant message; empty for any other message and for a tool-call-only turn. */
export function assistantText(message: MessageEndEvent["message"]): string {
	if (message?.role !== "assistant") return "";
	if (typeof message.content === "string") return message.content.trim();
	if (!Array.isArray(message.content)) return "";
	const parts: string[] = [];
	for (const block of message.content as unknown[]) {
		if (block === null || typeof block !== "object") continue;
		const { type, text } = block as { type?: unknown; text?: unknown };
		if (type === "text" && typeof text === "string") parts.push(text);
	}
	return parts.join("\n").trim();
}

export function createContextHandler(opts: HandlerOptions): (event: MessageEndEvent, ctx?: OmpContext) => void {
	const endpoint = `${opts.url.replace(/\/+$/, "")}/context/append`;
	let inFlight = 0;
	let warned = false;

	async function send(bearer: string, body: string): Promise<void> {
		inFlight++;
		try {
			const response = await opts.fetchImpl(endpoint, {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
				body,
				signal: AbortSignal.timeout(opts.timeoutMs),
			});
			await response.body?.cancel();
		} catch {
			// The window is a convenience: a lost chunk is not worth interrupting the turn.
		} finally {
			inFlight--;
		}
	}

	return (event, ctx) => {
		try {
			if (inFlight >= MAX_IN_FLIGHT) return;
			const text = assistantText(event.message).slice(0, MAX_SEND_CHARS);
			if (text === "") return;
			const sessionId = ctx?.sessionManager?.getSessionId?.();
			if (typeof sessionId !== "string" || sessionId === "") return;
			if (!SESSION_ID.test(sessionId)) {
				if (!warned) console.warn("[substrate-context] nothing is kept: the server does not accept this session id");
				warned = true;
				return;
			}
			const bearer = opts.bearer ?? resolveBearer();
			if (bearer === null) return;
			const hash = createHash("sha256").update(text).digest("hex").slice(0, 32);
			const at = event.message?.timestamp;
			const id = typeof at === "number" || typeof at === "string" ? `${String(at).slice(0, MAX_ID_CHARS - hash.length - 1)}:${hash}` : hash;
			void send(bearer, JSON.stringify({ session_id: sessionId, kind: "output", id, text }));
		} catch {
			// Never fail Omp's message handling.
		}
	};
}

const currentSession = (ctx: OmpContext | undefined): string | null => {
	const id = ctx?.sessionManager?.getSessionId?.();
	return typeof id === "string" && SESSION_ID.test(id) ? id : null;
};

/** Snapshots the server-side window; the record's key, or null when it holds nothing or the server did not answer. */
export async function captureWindow(link: Link, sessionId: string, trigger: "compaction" | "resume" | "manual"): Promise<string | null> {
	const read = await callTool(link, "dataplane_query", { feature: SNAPSHOT, query: "window_digest", input: { session_id: sessionId } });
	const digest = (read?.["result"] as { digest?: unknown } | undefined)?.digest;
	if (typeof digest !== "string") return null;
	return recordOf(await callTool(link, "dataplane_act", { feature: SNAPSHOT, action: "create", input: { session_id: sessionId, trigger, digest } }))?.key ?? null;
}

/** The text a compaction or resume puts back: the session's snapshot within the budget, or null. */
export async function restoreWindow(link: Link, sessionId: string, trigger: "compaction" | "resume"): Promise<string | null> {
	let key = await captureWindow(link, sessionId, trigger);
	if (key === null) {
		// The live window is gone (expired): the newest stored snapshot of this session serves.
		// Snapshot keys start with the digest of (surface, session), so an old session is found however many came after it.
		const prefix = `${createHash("sha256").update(`${link.surface}\0${sessionId}`).digest("hex").slice(0, 32)}|`;
		const listed = await callTool(link, "dataplane_get", { feature: SNAPSHOT, owner: link.surface, key_prefix: prefix, state: ["captured", "restored"], limit: 500 });
		const records = Array.isArray(listed?.["records"]) ? (listed["records"] as { key?: unknown; data?: { sessionId?: unknown } }[]) : [];
		const found = records.find((record) => record.data?.sessionId === sessionId)?.key;
		if (typeof found !== "string") return null;
		key = found;
	}
	const restored = recordOf(await callTool(link, "dataplane_act", { feature: SNAPSHOT, key, action: "restore", input: { budget_tokens: RESTORE_BUDGET_TOKENS } }));
	const rehydration = restored?.data["rehydration"] as { items?: { kind?: unknown; text?: unknown }[]; fromSnapshot?: unknown } | undefined;
	if (rehydration?.items === undefined || rehydration.items.length === 0) return null;
	const header = `Working context restored after ${trigger}${rehydration.fromSnapshot === true ? " from a stored snapshot (the live window had expired)" : ""}:`;
	return [header, ...rehydration.items.map((item) => `[${String(item.kind)}] ${String(item.text)}`)].join("\n");
}

/** Restores before the first turn after a compaction, start or session switch; captures at shutdown. */
export function registerRehydration(pi: OmpPi, link: Link): void {
	let due: "compaction" | "resume" | null = null;
	pi.on("session_compact", () => {
		due = "compaction";
	});
	pi.on("session_start", () => {
		due = "resume";
	});
	pi.on("session_switch", () => {
		due = "resume";
	});
	pi.on("before_agent_start", async (_event, ctx) => {
		const trigger = due;
		const sessionId = currentSession(ctx);
		if (trigger === null || sessionId === null) return undefined;
		due = null;
		const content = await restoreWindow(link, sessionId, trigger);
		return content === null ? undefined : { message: { customType: "substrate-context", content, display: true } };
	});
	pi.on("session_shutdown", async (_event, ctx) => {
		const sessionId = currentSession(ctx);
		if (sessionId !== null) await captureWindow(link, sessionId, "manual");
	});
}

export default function (pi: OmpPi): void {
	if (!/^(1|true|yes|on)$/i.test(process.env.SUBSTRATE_OMP_CONTEXT_WINDOW?.trim() ?? "")) return;
	pi.on("message_end", createContextHandler({ fetchImpl: fetch, url: process.env.SUBSTRATE_URL ?? "http://127.0.0.1:7410", timeoutMs: 5_000 }));
	if (dataplaneEnabled(process.env)) registerRehydration(pi, { surface: "omp", env: process.env, fetchImpl: fetch });
}
