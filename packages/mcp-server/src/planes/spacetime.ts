/**
 * The SpacetimeDB live board mirror (ADR 0030): presence publishes and room and huddle posts written through to the
 * `infra/spacetime-live-board` module, so an operator can watch them live. Write-only: nothing here is ever read back.
 *
 * `SUBSTRATE_SPACETIME`: `off` (default) builds no plane; `shadow` and `on` both write. Writes go to the SpacetimeDB HTTP API
 * one at a time in call order, behind the plane kit's deadline and breaker, and never make the caller wait or fail. Every
 * string sent is redacted again here, the last step before it leaves the host, and capped to what the module stores.
 */
import { redact } from "../redact.ts";
import { bounded, PlaneConfigError, PlaneCore, type PlaneCallObserver, type PlaneCallAuditor, type PlaneSnapshot } from "./plane-kit.ts";

export const SPACETIME_MODES = ["off", "shadow", "on"] as const;
export type SpacetimeMode = (typeof SPACETIME_MODES)[number];

export const SPACETIME_URL = "https://maincloud.spacetimedb.com";
export const SPACETIME_DEADLINE_MS = 2_000;
/** The longest message body, question or summary sent; the module holds to the same cap. */
export const SPACETIME_TEXT_MAX = 4_000;
/** Writes waiting behind the one in flight. Past this a write is dropped, so a slow service cannot grow the process. */
export const SPACETIME_MAX_PENDING = 100;

export interface SpacetimeSettings {
	mode: Exclude<SpacetimeMode, "off">;
	database: string;
	token: string;
}

/** Null while the flag is off or unset. Throws {@link PlaneConfigError} naming the variable only. */
export function loadSpacetimeSettings(env: Record<string, string | undefined>): SpacetimeSettings | null {
	const mode = env.SUBSTRATE_SPACETIME?.trim().toLowerCase() ?? "";
	if (mode === "" || mode === "off") return null;
	if (mode !== "shadow" && mode !== "on") throw new PlaneConfigError("SUBSTRATE_SPACETIME must be off, shadow or on");
	const database = env.SUBSTRATE_SPACETIME_DB?.trim() ?? "";
	if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(database)) throw new PlaneConfigError("SUBSTRATE_SPACETIME_DB must name a SpacetimeDB database");
	const token = env.SUBSTRATE_SPACETIME_TOKEN?.trim() ?? "";
	if (token === "") throw new PlaneConfigError("SUBSTRATE_SPACETIME_TOKEN is required while SUBSTRATE_SPACETIME is not off");
	return { mode, database, token };
}

export type SpacetimeFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Applied to every string in a reducer's arguments, so no field can leave unredacted or uncapped. */
const scrub = (_key: string, value: unknown): unknown => (typeof value === "string" ? redact(value).slice(0, SPACETIME_TEXT_MAX) : value);

export interface SpacetimeTarget {
	database: string;
	token: string;
}

/** One request to a database's HTTP API. Throws on any non-2xx status; the caller owns the response body. */
export async function spacetimeRequest(target: SpacetimeTarget, send: SpacetimeFetch, path: string, body: string, deadlineMs: number, contentType = "application/json"): Promise<Response> {
	const response = await send(`${SPACETIME_URL}/v1/database/${target.database}${path}`, {
		method: "POST",
		body,
		headers: { authorization: `Bearer ${target.token}`, "content-type": contentType },
		redirect: "error",
		signal: AbortSignal.timeout(deadlineMs),
	});
	if (!response.ok) {
		await response.body?.cancel().catch(() => {});
		throw new Error(`spacetime ${response.status}`);
	}
	return response;
}

export interface SpacetimeWriterOptions {
	name: string;
	/** Null builds a plane that sends nothing. */
	settings: (SpacetimeTarget & { mode: "shadow" | "enforce" }) | null;
	fetch?: SpacetimeFetch | undefined;
	deadlineMs?: number | undefined;
	maxPending?: number | undefined;
	observe?: PlaneCallObserver | undefined;
	audit?: PlaneCallAuditor | undefined;
}

/** Reducer calls sent one at a time in call order, off the caller's path; past the queue bound they are dropped and counted. */
export class SpacetimeWriter extends PlaneCore {
	private readonly target: SpacetimeTarget | null;
	protected readonly send: SpacetimeFetch;
	private readonly maxPending: number;
	private readonly report: PlaneCallObserver | null;
	private tail: Promise<unknown> = Promise.resolve();
	private pending = 0;
	/** Writes discarded because too many were already waiting. */
	dropped = 0;
	/** When a write was first lost since one last landed; null while the mirror is not behind. */
	private missedAt: number | null = null;
	private closed = false;
	/** The one shutdown, so a second close() waits for the first instead of starting another. */
	private closing: Promise<void> | null = null;
	/** Set once shutdown has stopped waiting: writes still queued are not sent. */
	private abandoned = false;

	constructor(options: SpacetimeWriterOptions) {
		const { settings } = options;
		const send: SpacetimeFetch = options.fetch ?? fetch;
		const deadlineMs = options.deadlineMs ?? SPACETIME_DEADLINE_MS;
		super({
			name: options.name,
			mode: settings === null ? "off" : settings.mode,
			// The probe takes the writes' own path: the module's `ping` answers only the writer, so a refused token or an unpublished module reads as down.
			probePort: async () => {
				if (settings !== null) await discard(await spacetimeRequest(settings, send, "/call/ping", "[]", deadlineMs));
			},
			closePort: async () => {},
			deadlineMs,
			observe: options.observe,
			audit: options.audit,
		});
		this.target = settings;
		this.send = send;
		this.maxPending = options.maxPending ?? SPACETIME_MAX_PENDING;
		this.report = options.observe ?? null;
	}

	/** The plane's counts, with `staleSince` while the mirror is behind: a write failed or was dropped and none has landed since. */
	override snapshot(): PlaneSnapshot & { staleSince?: string } {
		return { ...super.snapshot(), ...(this.missedAt === null ? {} : { staleSince: new Date(this.missedAt).toISOString() }) };
	}

	/** Settles once every write accepted so far has finished. */
	async drain(): Promise<void> {
		await this.tail;
	}

	/** Refuses new writes at once, gives the queued ones one deadline to land, then closes the plane. Safe to call again. */
	override close(): Promise<void> {
		this.closed = true;
		this.closing ??= this.shutDown();
		return this.closing;
	}

	private async shutDown(): Promise<void> {
		if (this.mode !== "off") await bounded(() => this.drain(), this.deadlineMs);
		this.abandoned = true;
		await super.close();
	}

	/** Calls one reducer with its arguments in declaration order. Returns at once. */
	protected write(reducer: string, args: readonly unknown[]): void {
		const target = this.target;
		if (target === null || this.closed) return;
		if (this.pending >= this.maxPending) {
			this.dropped += 1;
			this.missedAt ??= Date.now();
			try {
				this.report?.({ plane: this.name, op: reducer, outcome: "open", durationMs: 0 });
			} catch {
				// Swallowed as on the queued path: the caller's own operation has already succeeded. Nothing reaches here once close() began.
			}
			return;
		}
		this.pending += 1;
		const body = JSON.stringify(args, scrub);
		this.tail = this.tail
			.then(async () => {
				if (this.abandoned) return;
				const result = await this.run(async () => discard(await spacetimeRequest(target, this.send, `/call/${reducer}`, body, this.deadlineMs)), this.deadlineMs, reducer);
				if (result.ok) this.missedAt = null;
				else this.missedAt ??= Date.now();
			})
			// `run` settles every transport fault; only a throwing observer could reject, and it must not stop the writes behind it.
			.catch(() => {})
			.finally(() => {
				this.pending -= 1;
			});
	}
}

/** The status is the answer; draining the unused body is best-effort and must not turn a landed write into a failure. */
async function discard(response: Response): Promise<void> {
	await response.body?.cancel().catch(() => {});
}

export class SpacetimePlane extends SpacetimeWriter {
	constructor(options: {
		settings: SpacetimeSettings | null;
		fetch?: SpacetimeFetch | undefined;
		deadlineMs?: number | undefined;
		observe?: PlaneCallObserver | undefined;
		audit?: PlaneCallAuditor | undefined;
	}) {
		const { settings, ...rest } = options;
		// The kit's modes are off, shadow and enforce; this plane writes the same way in both of its live modes, so `on` is enforce.
		super({ ...rest, name: "spacetime", settings: settings === null ? null : { database: settings.database, token: settings.token, mode: settings.mode === "on" ? "enforce" : "shadow" } });
	}

	publishPresence(focus: { surface: string; sessionId: string; repo: string; files: readonly string[]; intent: string; ttlS: number }): void {
		this.write("presence_publish", [focus.surface, focus.sessionId, focus.repo, focus.files, focus.intent, focus.ttlS]);
	}

	clearPresence(focus: { surface: string; sessionId: string }): void {
		this.write("presence_clear", [focus.surface, focus.sessionId]);
	}

	openHuddle(huddle: { graphId: string; huddleId: string; openedBy: string; participants: readonly string[]; question: string; ttlS: number }): void {
		this.write("huddle_open", [huddle.graphId, huddle.huddleId, huddle.openedBy, huddle.participants, huddle.question, huddle.ttlS]);
	}

	/** One message: a huddle turn, or with an empty `huddleId` a room post. */
	post(message: { graphId: string; huddleId: string; sender: string; recipient: string; body: string }): void {
		this.write("huddle_post", [message.graphId, message.huddleId, message.sender, message.recipient, message.body]);
	}

	/** A huddle that reached its deadline or turn limit. */
	holdHuddle(huddle: { graphId: string; huddleId: string }): void {
		this.write("huddle_hold", [huddle.graphId, huddle.huddleId]);
	}

	closeHuddle(huddle: { graphId: string; huddleId: string; closedBy: string; summary: string }): void {
		this.write("huddle_close", [huddle.graphId, huddle.huddleId, huddle.closedBy, huddle.summary]);
	}
}
