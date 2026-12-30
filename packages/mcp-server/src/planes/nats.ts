/**
 * The NATS JetStream plane (v1.17 phase 112, MF1): the event and queue plane the fabric publishes to.
 *
 * One stream, `FABRIC`, holds every subject under `fabric.>`. The plane is port-injected: it never connects by itself.
 * Every call goes through the port, under a deadline, behind a breaker, and returns a typed result. Nothing thrown by the
 * port reaches the caller; a failed or hung publish resolves with `ok: false` and a reason, so the request path never
 * waits on the broker past its deadline.
 *
 * Modes (the SUBSTRATE_NATS flag, default off, parsed by the caller with {@link parseNatsMode}):
 *   off     - the port is never touched; publish and pull resolve `skipped`.
 *   shadow  - publish and pull go to the broker and are counted; the caller decides what a failure means.
 *   enforce - the same calls; the caller may rely on `ok` to fall back.
 * The plane itself behaves identically in shadow and enforce; the difference is the caller's contract.
 *
 * Dedupe: `publish(subject, payload, { dedupeKey })` hands the key to the port as `msgId`, which the live adapter sends as
 * the `Nats-Msg-Id` header that JetStream uses for duplicate detection.
 *
 * The live adapter ({@link connectNatsPort}) is the only code here that imports the client library and the only code that
 * opens a socket, and only when a caller invokes it.
 */
import { connect, type NatsConnection } from "@nats-io/transport-node";
import type { DrainReport, FabricOutbox, Publish } from "../fabric-outbox.ts";
import { bounded, type PlaneCallObserver, PLANE_DEFAULT_MAX_IN_FLIGHT, PlaneInFlight } from "./plane-kit.ts";
import { redact } from "../redact.ts";
import { type ConsumerConfig, jetstream, jetstreamManager, type JetStreamManager } from "@nats-io/jetstream";
import { type EnsureStreamResult, ensureFabricStreamTemplate, jetStreamStreamAdmin } from "./nats-stream.ts";
import type { OutboxShedGate } from "../fabric/outbox-shed.ts";

export const NATS_MODES = ["off", "shadow", "enforce"] as const;
export type NatsMode = (typeof NATS_MODES)[number];

/** The one stream the fabric publishes into. */
export const FABRIC_STREAM = "FABRIC";
/** Every fabric subject starts with this prefix. */
export const FABRIC_SUBJECT_PREFIX = "fabric.";
/** The deadline applied to a call when the caller names none. */
export const NATS_DEFAULT_DEADLINE_MS = 1_000;
/** Extra time a pull's deadline allows past the broker's own wait, so a partial batch can come back (XFD-01 live smoke). */
export const NATS_PULL_GRACE_MS = 500;
/** The largest batch one pull may ask for. */
export const NATS_MAX_PULL_BATCH = 1_000;

const DEFAULT_BREAKER_FAILURES = 5;
const DEFAULT_BREAKER_OPEN_MS = 30_000;

/** A mode value other than off, shadow or enforce; blank or unset means off. */
export class NatsConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "NatsConfigError";
	}
}

/** A subject that is not a fabric subject: it does not start with `fabric.` or it is not a literal subject. */
export class NatsSubjectError extends Error {
	readonly code = "subject-outside-fabric" as const;

	constructor() {
		super(`NATS subject must be a literal subject starting with "${FABRIC_SUBJECT_PREFIX}"`);
		this.name = "NatsSubjectError";
	}
}

/** An argument the plane cannot send: an empty dedupe key, a batch outside 1..1000, a non-positive deadline. */
export class NatsArgumentError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "NatsArgumentError";
	}
}

/** Why a call that reached the port did not succeed. `breaker-open` and `overloaded` mean the port was not called at all. */
export type NatsFailure = "timeout" | "error" | "breaker-open" | "overloaded";

/** One message handed back by a pull. The caller acknowledges it; the plane never does. */
export interface NatsDelivery {
	subject: string;
	payload: string;
	ack(): Promise<void>;
	/** How many times the broker has delivered this message, counting this one. Absent from fakes that do not model it. */
	deliveryCount?: number;
	/** The message's sequence in its stream: per-message identity for dead-letter dedupe. Absent from fakes that do not model it. */
	streamSequence?: number;
	/** The publish dedupe key (`Nats-Msg-Id`) when the broker carries it: per-message identity for dead-letter dedupe. */
	messageId?: string;
	/** Asks the broker to redeliver after `delayMs` (XFD-03 bounded retry). */
	nak?(delayMs?: number): Promise<void>;
	/** Tells the broker to stop redelivering this message (after it was dead-lettered). */
	term?(): Promise<void>;
}

/** The broker surface the plane needs. The live adapter and the in-memory fake both implement it. */
export interface NatsPort {
	/** Publishes one message. `msgId` is the Nats-Msg-Id used for JetStream duplicate detection. */
	publish(message: { subject: string; payload: string; msgId: string }): Promise<void>;
	/** Fetches up to `batch` messages from the durable pull consumer, waiting at most `expiresMs` on the server. */
	pull(consumer: string, batch: number, expiresMs: number, signal?: AbortSignal): Promise<NatsDelivery[]>;
	/** The newest stored message on a literal subject, or null when the stream holds none. */
	lastOnSubject(subject: string): Promise<string | null>;
	/** Creates the durable pull consumer on FABRIC, or confirms it. Optional: the live adapter and consumer fakes implement it. */
	ensureConsumer?(config: Partial<ConsumerConfig>): Promise<void>;
	/** Confirms the broker and the FABRIC stream answer. */
	probe(): Promise<void>;
	close(): Promise<void>;
}

export type PublishResult =
	| { ok: true; outcome: "published" }
	| { ok: false; outcome: "skipped"; reason: "off" }
	| { ok: false; outcome: "failed"; reason: NatsFailure };

export type PullResult =
	| { ok: true; outcome: "pulled"; messages: NatsDelivery[] }
	| { ok: false; outcome: "skipped"; reason: "off" }
	| { ok: false; outcome: "failed"; reason: NatsFailure };

export type ProbeResult =
	| { ok: true; outcome: "probed" }
	| { ok: false; outcome: "skipped"; reason: "off" }
	| { ok: false; outcome: "failed"; reason: NatsFailure };

export type BreakerState = "closed" | "open" | "half-open";

/** What the status row reads. Counts and enums only: no subject, key, URL or error text. */
export interface NatsSnapshot {
	mode: NatsMode;
	/** The last probe's outcome; `null` until a probe has run. */
	probe: "ok" | "failed" | null;
	/** The last call's outcome (probe, publish or pull); `null` until one has run. */
	lastCall: "ok" | "failed" | null;
	breaker: BreakerState;
	published: number;
	failed: number;
	skipped: number;
	/** Succeeded calls other than publishes (pull, last); absent while there were none. */
	otherSucceeded?: number;
	/** Publish body bytes the broker took. Absent until one was. */
	bytesIn?: number;
	/** Pulled message bytes. Absent until a pull answered. */
	bytesOut?: number;
}

export interface NatsPlaneOptions {
	mode: NatsMode;
	port: NatsPort;
	/** Per-call deadline for publish and probe. Pull uses its own `timeoutMs`. */
	deadlineMs?: number;
	/** Consecutive failures that open the breaker, and how long it stays open. */
	breaker?: { failureThreshold?: number; openMs?: number };
	/** Port calls that may run at once; {@link PLANE_DEFAULT_MAX_IN_FLIGHT} when absent. */
	maxInFlight?: number;
	now?: () => number;
	observe?: PlaneCallObserver | undefined;
}

/** Parses the SUBSTRATE_NATS flag: case- and space-insensitive; unset or blank is off; anything else throws. */
export function parseNatsMode(raw: string | undefined): NatsMode {
	const value = (raw ?? "").trim().toLowerCase();
	if (value === "") return "off";
	if ((NATS_MODES as readonly string[]).includes(value)) return value as NatsMode;
	throw new NatsConfigError("NATS mode must be off, shadow or enforce");
}

/** A literal fabric subject: `fabric.` then one or more non-empty tokens, none holding whitespace or a wildcard. */
export function assertFabricSubject(subject: string): void {
	if (!subject.startsWith(FABRIC_SUBJECT_PREFIX)) throw new NatsSubjectError();
	const tokens = subject.split(".");
	if (tokens.length < 2) throw new NatsSubjectError();
	for (const token of tokens) {
		if (token === "" || /[\s*>]/.test(token)) throw new NatsSubjectError();
	}
}

/** A single-plane breaker with the same rule as the observability breaker: open after N consecutive failures, one probe after `openMs`. */
class NatsBreaker {
	private readonly failureThreshold: number;
	private readonly openMs: number;
	private readonly now: () => number;
	private failures = 0;
	private openedAt: number | null = null;
	private probing = false;

	constructor(settings: { failureThreshold?: number; openMs?: number }, now: () => number) {
		this.failureThreshold = settings.failureThreshold ?? DEFAULT_BREAKER_FAILURES;
		this.openMs = settings.openMs ?? DEFAULT_BREAKER_OPEN_MS;
		this.now = now;
	}

	state(): BreakerState {
		if (this.openedAt === null) return "closed";
		return this.now() - this.openedAt >= this.openMs ? "half-open" : "open";
	}

	/** Closed: always. Open: never. Half-open: exactly one caller until its call settles. */
	allow(): boolean {
		const state = this.state();
		if (state === "closed") return true;
		if (state === "open" || this.probing) return false;
		this.probing = true;
		return true;
	}

	onSuccess(): void {
		this.failures = 0;
		this.openedAt = null;
		this.probing = false;
	}

	onFailure(): void {
		this.failures += 1;
		if (this.openedAt !== null || this.failures >= this.failureThreshold) this.openedAt = this.now();
		this.probing = false;
	}
}

export class NatsPlane {
	private readonly mode: NatsMode;
	private readonly port: NatsPort;
	private readonly deadlineMs: number;
	private readonly breaker: NatsBreaker;
	private readonly inFlight: PlaneInFlight;
	private probeOutcome: "ok" | "failed" | null = null;
	private lastCall: "ok" | "failed" | null = null;
	private published = 0;
	private failed = 0;
	private skipped = 0;
	private otherSucceeded = 0;
	private bytesIn: number | null = null;
	private bytesOut: number | null = null;

	private readonly observe: PlaneCallObserver | null;

	constructor(options: NatsPlaneOptions) {
		this.observe = options.observe ?? null;
		this.mode = options.mode;
		this.port = options.port;
		this.deadlineMs = options.deadlineMs ?? NATS_DEFAULT_DEADLINE_MS;
		if (!(this.deadlineMs > 0)) throw new NatsArgumentError("NATS deadline must be a positive number of milliseconds");
		this.breaker = new NatsBreaker(options.breaker ?? {}, options.now ?? Date.now);
		const maxInFlight = options.maxInFlight ?? PLANE_DEFAULT_MAX_IN_FLIGHT;
		if (!(Number.isInteger(maxInFlight) && maxInFlight > 0)) throw new NatsArgumentError("NATS in-flight cap must be a positive whole number");
		this.inFlight = new PlaneInFlight(maxInFlight);
	}

	/**
	 * Publishes one JSON payload to a fabric subject. Rejects with {@link NatsSubjectError} or {@link NatsArgumentError} for
	 * a bad subject or key, before any mode check. Otherwise never rejects: the result says what happened.
	 */
	async publish(subject: string, payload: Record<string, unknown>, options: { dedupeKey: string }): Promise<PublishResult> {
		assertFabricSubject(subject);
		if (options.dedupeKey === "") throw new NatsArgumentError("NATS dedupe key must be non-empty");
		if (this.mode === "off") {
			this.skipped += 1;
			return { ok: false, outcome: "skipped", reason: "off" };
		}
		const body = JSON.stringify(payload);
		const result = await this.call(
			"publish",
			() => this.port.publish({ subject, payload: body, msgId: options.dedupeKey }),
			this.deadlineMs,
		);
		if (result.ok) {
			this.published += 1;
			this.bytesIn = (this.bytesIn ?? 0) + Buffer.byteLength(body);
			return { ok: true, outcome: "published" };
		}
		return { ok: false, outcome: "failed", reason: result.reason };
	}

	/** Pulls up to `batch` messages from a durable consumer on FABRIC. Bounded by `timeoutMs`. Never rejects on broker trouble. */
	async pull(consumer: string, batch: number, timeoutMs: number): Promise<PullResult> {
		if (!Number.isInteger(batch) || batch < 1 || batch > NATS_MAX_PULL_BATCH) {
			throw new NatsArgumentError(`NATS pull batch must be an integer from 1 to ${NATS_MAX_PULL_BATCH}`);
		}
		if (!(timeoutMs > 0)) throw new NatsArgumentError("NATS pull timeout must be a positive number of milliseconds");
		if (this.mode === "off") {
			this.skipped += 1;
			return { ok: false, outcome: "skipped", reason: "off" };
		}
		// The broker holds a fetch open until the batch fills or `timeoutMs` passes, so the call needs a little longer than the
		// server-side wait to hand back a partial batch; without the grace a short batch always lost the race and read as a timeout.
		// `call` is bounded by the explicit `ms` argument it is given (timeoutMs + grace here), never by the plane's
		// publish/probe `deadlineMs`, so the grace is a race guard on the broker's own wait, not a second deadline stack.
		const result = await this.call("pull", (signal) => this.port.pull(consumer, batch, timeoutMs, signal), timeoutMs + NATS_PULL_GRACE_MS);
		if (result.ok) {
			for (const message of result.value) this.bytesOut = (this.bytesOut ?? 0) + Buffer.byteLength(message.payload);
			return { ok: true, outcome: "pulled", messages: result.value };
		}
		return { ok: false, outcome: "failed", reason: result.reason };
	}

	/** Creates or confirms a durable pull consumer. False when off, when the port cannot, or on broker trouble. Never rejects. */
	async ensureConsumer(config: Partial<ConsumerConfig>): Promise<boolean> {
		const ensure = this.port.ensureConsumer?.bind(this.port);
		if (this.mode === "off" || ensure === undefined) return false;
		return (await this.call("pull", () => ensure(config), this.deadlineMs)).ok;
	}

	/** The newest message on `subject`: the flow's head for one aggregate. Off never touches the port; broker trouble answers `failed`, never an empty head. */
	async lastOnSubject(subject: string): Promise<{ ok: true; value: string | null } | { ok: false; reason: NatsFailure | "off" }> {
		assertFabricSubject(subject);
		if (this.mode === "off") {
			this.skipped += 1;
			return { ok: false, reason: "off" };
		}
		return this.call("last", () => this.port.lastOnSubject(subject), this.deadlineMs);
	}

	/** Probes the broker. Off never touches the port. */
	async probe(): Promise<ProbeResult> {
		if (this.mode === "off") return { ok: false, outcome: "skipped", reason: "off" };
		if (this.inFlight.full) {
			this.failed += 1;
			this.observe?.({ plane: "nats", op: "probe", outcome: "open", durationMs: 0 });
			return { ok: false, outcome: "failed", reason: "overloaded" };
		}
		if (!this.breaker.allow()) {
			this.failed += 1;
			this.observe?.({ plane: "nats", op: "probe", outcome: "open", durationMs: 0 });
			return { ok: false, outcome: "failed", reason: "breaker-open" };
		}
		const started = performance.now();
		const settled = await bounded(this.inFlight.hold(() => this.port.probe()), this.deadlineMs);
		this.observe?.({ plane: "nats", op: "probe", outcome: settled.ok ? "ok" : settled.reason, durationMs: performance.now() - started });
		if (settled.ok) {
			this.breaker.onSuccess();
			this.lastCall = "ok";
			this.probeOutcome = "ok";
			return { ok: true, outcome: "probed" };
		}
		this.breaker.onFailure();
		this.lastCall = "failed";
		this.probeOutcome = "failed";
		this.failed += 1;
		return { ok: false, outcome: "failed", reason: settled.reason };
	}

	/** Closes the broker connection under the deadline. Off never touched the port, so there is nothing to close. */
	async close(): Promise<void> {
		if (this.mode === "off") return;
		await bounded(() => this.port.close(), this.deadlineMs);
	}

	snapshot(): NatsSnapshot {
		return {
			mode: this.mode,
			probe: this.probeOutcome,
			lastCall: this.lastCall,
			breaker: this.breaker.state(),
			published: this.published,
			failed: this.failed,
			skipped: this.skipped,
			...(this.otherSucceeded === 0 ? {} : { otherSucceeded: this.otherSucceeded }),
			...(this.bytesIn === null ? {} : { bytesIn: this.bytesIn }),
			...(this.bytesOut === null ? {} : { bytesOut: this.bytesOut }),
		};
	}

	/** Runs one port call under the in-flight cap, the breaker and the deadline, and records its outcome. */
	private async call<T>(op: "publish" | "pull" | "last", work: (signal: AbortSignal) => Promise<T>, ms: number): Promise<{ ok: true; value: T } | { ok: false; reason: NatsFailure }> {
		if (this.inFlight.full) {
			this.failed += 1;
			this.observe?.({ plane: "nats", op, outcome: "open", durationMs: 0 });
			return { ok: false, reason: "overloaded" };
		}
		if (!this.breaker.allow()) {
			this.failed += 1;
			this.observe?.({ plane: "nats", op, outcome: "open", durationMs: 0 });
			return { ok: false, reason: "breaker-open" };
		}
		const started = performance.now();
		const settled = await bounded(this.inFlight.hold(work), ms);
		this.observe?.({ plane: "nats", op, outcome: settled.ok ? "ok" : settled.reason, durationMs: performance.now() - started });
		if (settled.ok) {
			this.breaker.onSuccess();
			this.lastCall = "ok";
			if (op !== "publish") this.otherSucceeded += 1;
			return settled;
		}
		this.breaker.onFailure();
		this.lastCall = "failed";
		this.failed += 1;
		return { ok: false, reason: settled.reason };
	}
}

export class NatsConnectError extends Error {
	constructor(reason: "timeout" | "error") {
		super(`NATS connect failed: ${reason}`);
		this.name = "NatsConnectError";
	}
}

/** The FABRIC stream, applied from its template on connect (XFD-01, `nats-stream.ts`): created when absent, limits kept in step. */
/**
 * The FABRIC stream is the plane's to create and keep to the template. An operator-named stream is theirs: it is never
 * created or altered here, and must already capture the fabric subjects, or the connect fails.
 */
async function ensureFabricStream(jsm: JetStreamManager, stream: string, maxBytes: number | undefined): Promise<EnsureStreamResult> {
	if (stream === FABRIC_STREAM) return ensureFabricStreamTemplate(jetStreamStreamAdmin(jsm), { maxBytes });
	const subjects = (await jsm.streams.info(stream)).config.subjects ?? [];
	if (!subjects.includes(">") && !subjects.includes(`${FABRIC_SUBJECT_PREFIX}>`)) throw new NatsArgumentError(`the NATS stream named by SUBSTRATE_NATS_STREAM does not capture ${FABRIC_SUBJECT_PREFIX}>`);
	return { outcome: "unchanged" };
}

/**
 * Connect options for one or more server URLs. A URL may carry the broker credential as userinfo
 * (`nats://<token>@host` or `nats://<user>:<pass>@host`), because `SUBSTRATE_NATS_URL` is the one string an operator sets;
 * the client would present a userinfo token as a user name, so it is moved onto the credential options and stripped from
 * the server string. A string that does not parse passes through for the client to refuse. The last credential wins.
 */
export function natsConnectOptions(servers: string | string[]): { servers: string[]; token?: string; user?: string; pass?: string } {
	const cleaned: string[] = [];
	let credential: { token?: string; user?: string; pass?: string } = {};
	for (const server of Array.isArray(servers) ? servers : [servers]) {
		let url: URL;
		try {
			url = new URL(server);
		} catch {
			cleaned.push(server);
			continue;
		}
		if (url.username === "") {
			cleaned.push(server);
			continue;
		}
		const user = decodeURIComponent(url.username);
		const pass = decodeURIComponent(url.password);
		credential = pass === "" ? { token: user } : { user, pass };
		url.username = "";
		url.password = "";
		cleaned.push(url.toString());
	}
	return { servers: cleaned, ...credential };
}

/**
 * Connects the live adapter. Call it only when the mode is not off: this is the one place a socket opens, and the
 * connect is bounded by `deadlineMs`. Pull consumers must already exist on FABRIC; the adapter does not create them.
 */
export async function connectNatsPort(options: {
	servers: string | string[];
	deadlineMs?: number | undefined;
	/** Opens the socket. The live client by default; a test passes a fake to hold a connect past its deadline. */
	dial?: ((servers: string | string[]) => Promise<NatsConnection>) | undefined;
	/** Receives the FABRIC stream ensure result on connect, so drift can reach status as well as the log below. */
	onStreamResult?: ((result: EnsureStreamResult) => void) | undefined;
	/** The FABRIC stream's byte cap; the template's when absent. A tenant on a shared broker passes what its store can reserve. */
	streamMaxBytes?: number | undefined;
	/** The stream the port reads and pulls from: FABRIC, or an operator's stream that already captures `fabric.>`. */
	stream?: string | undefined;
}): Promise<NatsPort> {
	const deadlineMs = options.deadlineMs ?? NATS_DEFAULT_DEADLINE_MS;
	const { streamMaxBytes } = options;
	if (streamMaxBytes !== undefined && (!Number.isSafeInteger(streamMaxBytes) || streamMaxBytes <= 0)) throw new NatsArgumentError("NATS stream max bytes must be a positive integer");
	const streamName = options.stream === undefined ? FABRIC_STREAM : options.stream.trim();
	if (streamName === "") throw new NatsArgumentError("NATS stream name must be non-empty");
	const dial = options.dial ?? ((servers: string | string[]) => connect(natsConnectOptions(servers)));
	const dialing = Promise.resolve().then(() => dial(options.servers));
	const dialed = await bounded(() => dialing, deadlineMs);
	if (!dialed.ok) {
		// The connect outlasted its deadline, but its socket still opens when it lands. Close it then, so nothing holds it.
		dialing.then(
			(late) => late.close().catch(() => {}),
			() => {},
		);
		throw new NatsConnectError(dialed.reason);
	}
	const nc = dialed.value;
	const startedAt = Date.now();
	const setup = await bounded(async () => {
		const manager = await jetstreamManager(nc);
		const stream = await ensureFabricStream(manager, streamName, streamMaxBytes);
		return { manager, stream };
	}, Math.max(1, deadlineMs - (Date.now() - startedAt)));
	if (!setup.ok) {
		await nc.close().catch(() => {});
		throw new NatsConnectError(setup.reason);
	}
	const jsm = setup.value.manager;
	const streamResult = setup.value.stream;
	try {
		options.onStreamResult?.(streamResult);
	} catch {
		// Fail-soft like the drift log below: a status-recording callback bug must not break an otherwise good connect.
		process.stderr.write("[substrate] FABRIC stream status callback failed on connect; continuing\n");
	}
	if (streamResult.outcome === "drift") {
		process.stderr.write(`[substrate] FABRIC stream drift on connect: ${streamResult.fields.join(", ")} differ from the template and were left unchanged; recreate the stream to apply the template\n`);
	} else if (streamResult.outcome === "updated") {
		process.stderr.write(`[substrate] FABRIC stream updated on connect: ${streamResult.fields.join(", ")}\n`);
	}
	const js = jetstream(nc);
	return {
		publish: async ({ subject, payload, msgId }) => {
			await js.publish(subject, payload, { msgID: msgId });
		},
		pull: async (consumer, batch, expiresMs, signal) => {
			const pullConsumer = await js.consumers.get(streamName, consumer);
			// Past the deadline nobody reads the batch: do not start a fetch, and end one that is running.
			signal?.throwIfAborted();
			const messages = await pullConsumer.fetch({ max_messages: batch, expires: expiresMs });
			if (signal?.aborted === true) void messages.close();
			else signal?.addEventListener("abort", () => void messages.close(), { once: true });
			const deliveries: NatsDelivery[] = [];
			for await (const message of messages) {
				const messageId = message.headers?.get("Nats-Msg-Id");
				deliveries.push({
					subject: message.subject,
					payload: message.string(),
					deliveryCount: message.info.deliveryCount,
					streamSequence: message.info.streamSequence,
					...(messageId !== undefined && messageId !== "" ? { messageId } : {}),
					ack: async () => message.ack(),
					// JsMsg.nak's delay is in nanoseconds; NatsDelivery.nak's is milliseconds.
					nak: async (delayMs?: number) => message.nak(delayMs === undefined ? undefined : delayMs * 1_000_000),
					term: async () => message.term(),
				});
			}
			return deliveries;
		},
		lastOnSubject: async (subject) => {
			let stored: Awaited<ReturnType<typeof jsm.streams.getMessage>>;
			try {
				stored = await jsm.streams.getMessage(streamName, { last_by_subj: subject });
			} catch (cause) {
				// JetStream answers a missing last-by-subject message with an API error, not null: that is "no message".
				// Error shapes vary by client/server version (numeric or string code, apiCode/errCode/status fields, casing), so collect every field that can carry the miss signal before deciding.
				const fields = cause !== null && typeof cause === "object" ? cause as Record<string, unknown> : {};
				const detail = [fields["code"], fields["apiCode"], fields["errCode"], fields["api_code"], fields["status"], fields["description"], fields["message"], fields["name"], cause instanceof Error ? cause.message : String(cause)].map((value) => String(value ?? "")).join(" ");
				const code = fields["code"] ?? fields["apiCode"] ?? fields["errCode"];
				// Only the JetStream "no messages" answer (err 10037) is "no message". A stream-not-found, permission or
				// transient broker error must surface as a failure, never as an empty subject: code/status alone, and
				// bare "not found" text, are not that answer.
				if (code === 10037 || String(code) === "10037") return null;
				if (fields["status"] === 404 && /no (?:further )?messages?/i.test(detail) && !/stream/i.test(detail)) return null;
				throw cause;
			}
			return stored === null ? null : stored.string();
		},
		ensureConsumer: async (config) => {
			await jsm.consumers.add(streamName, config);
		},
		probe: async () => {
			await jsm.streams.info(streamName);
		},
		close: async () => {
			await nc.close();
		},
	};
}

/** The relay's publish did not reach the broker: thrown so the outbox records the attempt and its error on the row. */
export class NatsPublishError extends Error {
	constructor(outcome: "skipped" | "failed", reason: string) {
		super(`NATS publish ${outcome}: ${reason}`);
		this.name = "NatsPublishError";
	}
}

/**
 * The outbox relay's publish, routed through the plane. A result that is not ok throws, so `drainOnce` records the attempt and
 * its error on the row and leaves the row pending. The message id is the dedupe key, as the outbox requires.
 */
export function natsPublisher(plane: NatsPlane): Publish {
	return async (subject, payload, msgId) => {
		const result = await plane.publish(subject, payload as Record<string, unknown>, { dedupeKey: msgId });
		if (!result.ok) throw new NatsPublishError(result.outcome, result.reason);
	};
}

/**
 * The plane the composition root runs. Mode off returns null and never dials, so no socket opens. A connect that fails or
 * outlasts its deadline also returns null, so boot never waits on the broker; the status row then reads unknown.
 */
export async function startNatsPlane(options: {
	mode: NatsMode;
	servers: string | string[] | null;
	deadlineMs?: number | undefined;
	dial?: ((servers: string | string[]) => Promise<NatsConnection>) | undefined;
	observe?: PlaneCallObserver | undefined;
	streamMaxBytes?: number | undefined;
	stream?: string | undefined;
}): Promise<NatsPlane | null> {
	if (options.mode === "off") return null;
	if (options.servers === null) throw new NatsConfigError(`SUBSTRATE_NATS is ${options.mode} but no NATS server is wired`);
	const deadlineMs = options.deadlineMs ?? NATS_DEFAULT_DEADLINE_MS;
	try {
		const port = await connectNatsPort({ servers: options.servers, deadlineMs, dial: options.dial, streamMaxBytes: options.streamMaxBytes, stream: options.stream });
		return new NatsPlane({ mode: options.mode, port, deadlineMs, observe: options.observe });
	} catch (cause) {
		if (cause instanceof NatsConnectError) return null;
		throw cause;
	}
}

/** The relay's drain cadence and the budget one drain may spend on its publishes. */
export const NATS_RELAY_INTERVAL_MS = 1_000;
export const NATS_RELAY_DRAIN_MS = 800;

export interface FabricRelayOptions {
	outbox: FabricOutbox;
	publish: Publish;
	/** Milliseconds between drains. */
	intervalMs: number;
	/** The whole drain's budget in milliseconds. */
	deadlineMs: number;
	/** Receives a drain that rejected (its mark failed and the batch rolled back). The rows publish again on the next drain. Logged to stderr when absent. */
	onError?: (cause: unknown) => void;
	/**
	 * XFD-07: outbox-depth shedding. When set, the relay reads the outbox backlog before every `everyTicks`-th drain, feeds the
	 * gate with it and the breaker state, and publishes through `gate.wrap`, so derived subjects are deferred (never dropped)
	 * while the backlog is past its SLO or the breaker is not closed. Unset: the relay behaves exactly as before.
	 */
	shed?: { gate: OutboxShedGate; breaker?: () => BreakerState | undefined; everyTicks?: number };
}

function logDrainFailure(cause: unknown): void {
	process.stderr.write(`[substrate] fabric relay drain failed: ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}\n`);
}

/**
 * Drains the outbox on a bounded interval. Single-flight: a tick that finds a drain still running does nothing. `stop` clears
 * the timer and waits for the drain in flight, which its deadline bounds.
 */
export class FabricRelay {
	private readonly options: FabricRelayOptions;
	private timer: Timer | null = null;
	private inFlight: Promise<void> | null = null;
	private lastPassOk = false;

	/**
	 * True only when the latest drain pass completed with no error and no failed publish. False before the first pass and after
	 * a pass that failed. An empty queue is not drained-by-definition: the pass must have run. The outbox row reads this flag.
	 */
	get drained(): boolean {
		return this.lastPassOk;
	}

	private readonly publish: Publish;
	private ticks = 0;

	constructor(options: FabricRelayOptions) {
		if (!(options.intervalMs > 0) || !(options.deadlineMs > 0)) {
			throw new NatsArgumentError("fabric relay interval and drain deadline must be positive numbers of milliseconds");
		}
		if (options.shed?.everyTicks !== undefined && !(Number.isInteger(options.shed.everyTicks) && options.shed.everyTicks >= 1)) {
			throw new NatsArgumentError("fabric relay shed cadence must be a positive whole number of ticks");
		}
		this.options = options;
		// Claim-time shedding is the single admission decision for a shed drain (admitSubject/onShed below): wrapping
		// publish with gate.wrap too would re-decide at publish time, so a gate change between claim and publish in
		// the same drain could shed an already-admitted row after its claim (double-counting the shed). The raw
		// publish runs here; the gate only counts admitted landings via notePassed.
		const shed = options.shed;
		this.publish = shed === undefined ? options.publish : async (subject, payload, msgId) => {
			await options.publish(subject, payload, msgId);
			shed.gate.notePassed();
		};
	}

	/** Feeds the shed gate one reading. A backlog read that fails is passed as null, which keeps the gate's last decision. */
	private async observeBacklog(): Promise<void> {
		const shed = this.options.shed;
		if (shed === undefined) return;
		const every = shed.everyTicks ?? 1;
		this.ticks += 1;
		if ((this.ticks - 1) % every !== 0) return;
		let depth: number | null = null;
		let authoritativeDepth: number | null = null;
		try {
			depth = (await this.options.outbox.lag()).pending;
		} catch {
			depth = null;
		}
		// The split is a separate read: its failure must not discard the total depth just obtained.
		if (depth !== null) {
			try {
				const counts = await this.options.outbox.pendingBySubject();
				if (counts !== null) authoritativeDepth = shed.gate.authoritativeDepthFromCounts(counts);
			} catch {
				authoritativeDepth = null;
			}
		}
		// The breaker callback and the gate observe are inside the fail-soft boundary too: if either throws, the
		// tick must still drain with the gate's last decision, not reject as a drain failure and skip the drain.
		try {
			const breaker = shed.breaker?.();
			shed.gate.observe(breaker === undefined ? { depth, authoritativeDepth } : { depth, breaker, authoritativeDepth });
		} catch {
			// Keep the last shedding decision; the drain below still runs.
		}
	}

	start(): void {
		if (this.timer !== null) return;
		this.timer = setInterval(() => void this.tick(), this.options.intervalMs);
	}

	/** One drain now, unless one is running (then null). Never rejects. */
	tick(): Promise<DrainReport | null> {
		if (this.inFlight !== null) return Promise.resolve(null);
		const shed = this.options.shed;
		const run = this.observeBacklog()
			.then(() =>
				this.options.outbox.drainOnce({
					publish: this.publish,
					deadlineMs: this.options.deadlineMs,
					// Claim-time shedding: the drain peeks (unlocked) past shed rows to fill the batch with admitted
					// ones; onShed counts every deferral and names the error recorded on the row, as wrap would.
					...(shed === undefined
						? {}
						: {
								admitSubject: (subject: string) => shed.gate.admits(subject),
								onShed: () => shed.gate.noteShed().message,
							}),
				}),
			)
			.then((report) => {
				this.lastPassOk = report.failed === 0;
				return report;
			})
			.catch((cause: unknown) => {
				this.lastPassOk = false;
				(this.options.onError ?? logDrainFailure)(cause);
				return null;
			})
			.finally(() => {
				this.inFlight = null;
			});
		this.inFlight = run.then(() => undefined);
		return run;
	}

	async stop(): Promise<void> {
		if (this.timer !== null) {
			clearInterval(this.timer);
			this.timer = null;
		}
		await this.inFlight;
	}
}
