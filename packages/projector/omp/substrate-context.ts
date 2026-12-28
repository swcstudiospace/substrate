/**
 * Omp extension: keeps each finished assistant message in the substrate's context window
 * (`POST /context/append`, surface omp).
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
import { resolveBearer, type FetchLike, type OmpContext } from "./substrate-skills.ts";

export const MAX_IN_FLIGHT = 4;
/** Longest text sent; the server accepts no more. */
export const MAX_SEND_CHARS = 200_000;
/** The server's bounds on an append; a request outside them is refused. */
const MAX_ID_CHARS = 200;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,199}$/;

export interface MessageEndEvent {
	message?: { role?: unknown; content?: unknown; timestamp?: unknown };
}

export interface OmpPi {
	on(event: "message_end", handler: (event: MessageEndEvent, ctx?: OmpContext) => void): void;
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

export default function (pi: OmpPi): void {
	if (!/^(1|true|yes|on)$/i.test(process.env.SUBSTRATE_OMP_CONTEXT_WINDOW?.trim() ?? "")) return;
	pi.on("message_end", createContextHandler({ fetchImpl: fetch, url: process.env.SUBSTRATE_URL ?? "http://127.0.0.1:7410", timeoutMs: 5_000 }));
}
