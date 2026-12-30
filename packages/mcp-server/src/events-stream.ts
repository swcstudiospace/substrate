/**
 * `GET /events/stream`: the bounds, the refusals, the open-stream slots and the Server-Sent Events poll loop. The route itself is in `server.ts`.
 */
import type { IncomingHttpHeaders, ServerResponse } from "node:http";
import { LongPollSlots } from "./admission.ts";
import type { EventBus } from "./event-bus.ts";
import type { CursorPosition, GreptimeClient } from "./greptime.ts";
import { isLoopbackRemote, isProxied } from "./http-io.ts";
import { redact } from "./redact.ts";
import type { Surface } from "./types.ts";

/** Why an anonymous stream is refused, even on a run that allows anonymous callers. */
export const STREAM_NEEDS_SURFACE = "events stream needs an authenticated surface; nothing was streamed";

/*
 * The bounds of one `/events/stream` connection. Deliberately constants, not
 * configuration: a poll interval a config file can crank down is a ledger load it
 * can silently multiply, and the bounds exist so a stream never costs more than
 * the polling it replaces. Tests inject smaller values through `HttpServerOptions`.
 */

/** How often one connection polls the ledger for rows after its cursor. */
export const STREAM_POLL_MS = 500;
/** Close a connection that has delivered nothing for this long; the client reconnects with Last-Event-ID and resumes. */
export const STREAM_IDLE_MS = 5 * 60_000;
/** Rows one poll may deliver: the ledger is the buffer, so no connection reads past this per tick. */
export const STREAM_BATCH = 200;
/** Unflushed bytes past which a slow consumer is cut off instead of buffered without limit. */
export const STREAM_MAX_BACKLOG_BYTES = 1_000_000;

/**
 * The refusals a `/events/stream` connection is answered with before anything
 * opens, in the order they are checked. The 401 is the same door decision
 * `/docs/merge-trigger` makes: an unauthenticated caller is refused even on a run
 * that allows anonymous callers, because a stream is a standing read of the whole
 * trail and no bridge run should hand that to whoever can reach the port. Only
 * then the loopback check, for the same reason the merge-trigger is loopback-only.
 * Null when the connection may proceed.
 */
export function streamRefusal(
	surface: Surface | null,
	remoteAddress: string | undefined,
	headers: IncomingHttpHeaders = {},
): { status: number; error: string } | null {
	if (surface === null) return { status: 401, error: STREAM_NEEDS_SURFACE };
	if (!isLoopbackRemote(remoteAddress) || isProxied(headers)) {
		return { status: 403, error: "events stream is a loopback route; the caller is not loopback" };
	}
	return null;
}

/** Most `/events/stream` connections one surface may hold at once. */
export const STREAM_MAX_PER_SURFACE = 8;
/** Most `/events/stream` connections the server holds at once, over all surfaces. */
export const STREAM_MAX_TOTAL = 64;
/** `Retry-After` of a refused stream: a slot frees when a client leaves or idles out, which has no computed wait. */
export const STREAM_RETRY_AFTER_S = 5;

/** The open-stream slots of one server: a cap per surface and one over all. */
export class StreamSlots {
	private readonly total = new LongPollSlots(STREAM_MAX_TOTAL);
	private readonly surfaces = new Map<Surface, LongPollSlots>();

	/** Takes one slot and returns its release (safe to call twice), or null when either cap is full. */
	acquire(surface: Surface): (() => void) | null {
		let own = this.surfaces.get(surface);
		if (own === undefined) {
			own = new LongPollSlots(STREAM_MAX_PER_SURFACE);
			this.surfaces.set(surface, own);
		}
		const releaseOwn = own.acquire();
		if (releaseOwn === null) return null;
		const releaseTotal = this.total.acquire();
		if (releaseTotal === null) {
			releaseOwn();
			return null;
		}
		return () => {
			releaseOwn();
			releaseTotal();
		};
	}
}

/**
 * The body of one stream frame: the same event shape `/events/query` returns for
 * a read without payload. Mirrors `rowToEvent` in `service.ts` — Greptime hands
 * back loosely typed rows and epoch millis — and adds no redaction of its own,
 * because these rows were redacted on the write path, exactly as for every other
 * read of them. `payload` is not selected, the read path's default.
 */
function ledgerEventFrame(row: Record<string, unknown>): string {
	const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
	return JSON.stringify({
		id: String(row.id),
		ts: new Date(Number(row.ts)).toISOString(),
		surface: String(row.surface),
		session_id: text(row.session_id),
		graph_id: text(row.graph_id),
		node_id: text(row.node_id),
		linear_identifier: text(row.linear_identifier),
		step: row.step === null || row.step === undefined ? null : Number(row.step),
		repo: text(row.repo),
		branch: text(row.branch),
		actor: String(row.actor),
		kind: String(row.kind),
		summary: String(row.summary),
		hash: String(row.hash),
		prev: text(row.prev),
	});
}

/**
 * Open one Server-Sent Events response: resolve the cursor, then hand the
 * response to a poll loop that writes one `id:`/`data:` frame per ledger event,
 * in (ingested_at, id) order, until the client goes away, the stream idles out
 * or `shutdown` aborts (the client reconnects with Last-Event-ID and resumes).
 *
 * Everything before the response headers is setup: a failure there throws, and
 * the route answers an ordinary error — fail-open means the caller learns the
 * stream did not open, not that it silently got nothing. Once the headers are
 * written the failure rule inverts: a ledger that will not answer skips its tick
 * and the connection stays open, because tearing down every consumer on one
 * blip would make the stream less reliable than the polling it replaces.
 *
 * The ledger is the buffer. No fan-out list, no queue beyond the socket's own,
 * and no shared state an emit path could touch: each connection's whole
 * footprint is its cursor, one unref'd interval, and whatever it has not yet
 * flushed.
 */
/**
 * The position an empty ledger starts a cursorless stream at: before every
 * record the ledger can ever hold, so the first later event is strictly after
 * it and is delivered. A null with no boundary would mean "read the tip at the
 * first tick" — and the tip would then name the very event that arrived first.
 */
const LEDGER_START: CursorPosition = { id: "", ingestedAt: 0 };

export async function openEventStream(
	res: ServerResponse,
	greptime: GreptimeClient,
	cursorId: string,
	bounds: { pollMs: number; idleMs: number; batch: number; maxBacklogBytes: number },
	bus: EventBus | null,
	shutdown: AbortSignal,
): Promise<void> {
	// The connection-life listeners go on before any await, because the setup
	// reads below are the first async steps and a cursorless client can vanish
	// while `latestPosition()` is still pending — before the headers, and
	// before anything else would notice. Ending the socket during setup has to
	// leave no timer behind.
	let timer: ReturnType<typeof setInterval> | null = null;
	let closed = false;
	let unsubscribe: (() => void) | null = null;

	const cleanup = (): void => {
		if (closed) return;
		closed = true;
		if (timer !== null) {
			clearInterval(timer);
			timer = null;
		}
		if (unsubscribe !== null) {
			unsubscribe();
			unsubscribe = null;
		}
		shutdown.removeEventListener("abort", endForShutdown);
	};
	const endForShutdown = (): void => {
		res.end();
		cleanup();
	};
	// Both ends of the connection's life — a normal end, a client that vanished,
	// a socket error — land here, and the timer never outlives any of them.
	res.on("close", cleanup);
	res.on("error", cleanup);

	// Setup. An id the ledger does not know replays nothing: the stream starts
	// live from the tip, which is also the honest answer for a cursor older than
	// the ledger's memory — there is nothing behind it left to replay.
	let resolved: CursorPosition | null = null;
	if (cursorId !== "") {
		try {
			resolved = await greptime.cursorPosition(cursorId);
		} catch (cause) {
			throw new Error(`the ledger would not resolve the stream cursor: ${redact(String(cause))}`);
		}
	}
	// The live start is captured before the response opens, not on the first
	// tick: a tip read after the first poll would adopt the events that arrived
	// between connect and that tick as the starting cursor — sent to no one —
	// and an empty ledger read late would swallow its first event. "Live" means
	// everything after the position the ledger already had when the caller
	// connected, or from the very first event when it was empty.
	let cursor: CursorPosition;
	if (resolved !== null) {
		cursor = resolved;
	} else {
		try {
			cursor = (await greptime.latestPosition()) ?? LEDGER_START;
		} catch (cause) {
			throw new Error(`the ledger would not resolve the stream start: ${redact(String(cause))}`);
		}
	}
	// The socket died during those reads: the response has nobody left to open
	// for, and a setup that went on to write headers and start the interval
	// would create a timer whose cleanup had already fired. Returning here is
	// the whole point of the listeners sitting above the setup.
	if (closed || res.destroyed) return;

	res.writeHead(200, {
		"content-type": "text/event-stream; charset=utf-8",
		"cache-control": "no-cache, no-transform",
		// The stream *is* the response; when it ends the connection has no further
		// use, and closing it lets a server shutdown wait on no idle socket.
		connection: "close",
	});
	// A reconnect hint an EventSource honours; custom consumers ignore it.
	res.write("retry: 5000\n\n");
	// A server that began closing during setup ends the stream at once: a held one would keep `close` waiting.
	if (shutdown.aborted) {
		endForShutdown();
		return;
	}
	shutdown.addEventListener("abort", endForShutdown, { once: true });

	let polling = false;
	let wakeAgain = false;
	let lastActivity = Date.now();

	const tick = (): void => {
		if (closed || polling) return;
		polling = true;
		void (async () => {
			try {
				// Checked after the read on purpose, not before it: a client that
				// vanished mid-poll still made its last read, which is what keeps a
				// leaked timer observable — the disconnect test counts ledger reads,
				// and a timer nobody cleared would keep counting after the socket
				// closed.
				if (res.destroyed || res.writableEnded) return;
				if (Date.now() - lastActivity >= bounds.idleMs) {
					// Idle close. The client reconnects with Last-Event-ID and resumes
					// exactly where this cursor stopped; the ledger held the gap, not
					// this process.
					res.end();
					cleanup();
					return;
				}
				const positions = await greptime.eventIdsAfter(cursor, bounds.batch);
				if (positions.length === 0) return;
				// Positions, not ids: each carries `eventTs`, which bounds the row read in time (uplift-2 R5).
				const rows = await greptime.eventsByIds(positions);
				// Ended while the reads were in flight: nothing may be written after the end.
				if (closed) return;
				const byId = new Map(rows.map((row) => [String(row.id), row]));
				for (const position of positions) {
					const row = byId.get(position.id);
					// The event row is written before its ingest record, so a position
					// without a row is not a state storage reaches; if it ever lies,
					// stop on it and retry the same cursor rather than skip a frame in
					// silence.
					if (!row || !Number.isFinite(Number(row.ts))) return;
					res.write(`id: ${position.id}\ndata: ${ledgerEventFrame(row)}\n\n`);
					cursor = position;
					lastActivity = Date.now();
					// Slow consumer: the unflushed backlog is the memory this one
					// connection costs the server, and past the cap the connection is
					// worth less than the memory. Destroying it fires `close`, clears
					// the timer, and the client replays from its Last-Event-ID.
					if (res.writableLength > bounds.maxBacklogBytes) {
						res.destroy();
						cleanup();
						return;
					}
				}
			} catch {
				// A ledger that will not answer is a skipped tick, not a torn-down
				// stream: the cursor stays put, and the next poll retries it.
			} finally {
				polling = false;
				if (wakeAgain) {
					wakeAgain = false;
					tick();
				}
			}
		})();
	};

	// Phase 50: a hint reads the ledger now instead of at the next poll. It only wakes the loop; the ledger
	// decides what is sent, so a lost or late hint costs latency and nothing else.
	const wake = (): void => {
		if (polling) wakeAgain = true;
		else tick();
	};

	// The subscription lives as long as the response: cleanup releases it on close, error and idle close alike.
	if (bus !== null) unsubscribe = bus.subscribe(() => wake());
	// Unref'd, like every other timer this server holds: an open stream must not
	// be the thing keeping a closing process alive.
	timer = setInterval(tick, bounds.pollMs);
	timer.unref?.();
}
