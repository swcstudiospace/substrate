/**
 * Shared plane kit (v1.18 phase 119): the mode flag, the bounded-call helper, the breaker and the snapshot shape
 * that the Qdrant, Redpanda and ClickHouse planes share. The NATS plane (v1.17) keeps its own private copies and is
 * deliberately not refactored here; the conformance suite (NF9) holds all four to one behavior.
 *
 * Rules every plane built on this kit keeps: off sends nothing and opens nothing; every network call runs under a
 * deadline, an in-flight cap and a breaker; a plane client never rejects on a transport fault (it settles to a closed outcome).
 */

import type { PlaneCallSample } from "@substrate/observability";

export const PLANE_MODES = ["off", "shadow", "enforce"] as const;
export type PlaneMode = (typeof PLANE_MODES)[number];

/** A mode value other than off, shadow or enforce; blank or unset means off. */
export class PlaneConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PlaneConfigError";
	}
}

/** Parses a plane mode flag: case- and space-insensitive; unset or blank is off; anything else throws. */
export function parsePlaneMode(flag: string, raw: string | undefined): PlaneMode {
	const value = (raw ?? "").trim().toLowerCase();
	if (value === "") return "off";
	if ((PLANE_MODES as readonly string[]).includes(value)) return value as PlaneMode;
	throw new PlaneConfigError(`${flag} must be off, shadow or enforce`);
}

/** Why a call that reached the plane did not succeed. `breaker-open` and `overloaded` mean the port was not called at all. */
export type PlaneFailure = "timeout" | "error" | "breaker-open" | "overloaded";

export type PlaneBreakerState = "closed" | "open" | "half-open";

export type Settled<T> = { ok: true; value: T } | { ok: false; reason: "timeout" | "error" };

/**
 * Runs `work` and settles within `ms`. A synchronous throw, a rejection and a hang all resolve; the late result of a
 * hung call is dropped, and its own rejection is absorbed so it never surfaces as an unhandled rejection. The signal handed
 * to `work` aborts (with a `TimeoutError`) when the deadline passes, so work that honours it stops running.
 */
export async function bounded<T>(work: (signal: AbortSignal) => Promise<T>, ms: number): Promise<Settled<T>> {
	const { promise: deadline, resolve: expire } = Promise.withResolvers<Settled<T>>();
	const abort = new AbortController();
	const timer = setTimeout(() => {
		expire({ ok: false, reason: "timeout" });
		abort.abort(new DOMException("plane deadline exceeded", "TimeoutError"));
	}, ms);
	const attempt = Promise.resolve()
		.then(() => work(abort.signal))
		.then(
			(value): Settled<T> => ({ ok: true, value }),
			(): Settled<T> => ({ ok: false, reason: "error" }),
		);
	try {
		return await Promise.race([attempt, deadline]);
	} finally {
		clearTimeout(timer);
	}
}

/** How many port calls one plane may have running before it refuses more. */
export const PLANE_DEFAULT_MAX_IN_FLIGHT = 64;

/**
 * Counts the port calls still running on one plane. A call keeps its slot until the work itself settles, not until its
 * deadline passes, so work that ignores its signal cannot stack up past the cap.
 */
export class PlaneInFlight {
	private running = 0;
	private readonly max: number;

	constructor(max: number = PLANE_DEFAULT_MAX_IN_FLIGHT) {
		this.max = max;
	}

	get full(): boolean {
		return this.running >= this.max;
	}

	/** Takes a slot now and releases it when the returned work settles. The returned work must be run exactly once. */
	hold<T>(work: (signal: AbortSignal) => Promise<T>): (signal: AbortSignal) => Promise<T> {
		this.running += 1;
		return async (signal) => {
			try {
				return await work(signal);
			} finally {
				this.running -= 1;
			}
		};
	}
}

export interface PlaneBreakerSettings {
	failureThreshold?: number | undefined;
	openMs?: number | undefined;
}

export const DEFAULT_BREAKER_FAILURES = 5;
export const DEFAULT_BREAKER_OPEN_MS = 30_000;
/** The deadline applied to a call when the caller names none. */
export const PLANE_DEFAULT_DEADLINE_MS = 1_000;

/** Open after N consecutive failures; after `openMs`, exactly one caller probes until its call settles. */
export class PlaneBreaker {
	private readonly failureThreshold: number;
	private readonly openMs: number;
	private readonly now: () => number;
	private failures = 0;
	private openedAt: number | null = null;
	private probing = false;

	constructor(settings: PlaneBreakerSettings = {}, now: () => number = Date.now) {
		this.failureThreshold = settings.failureThreshold ?? DEFAULT_BREAKER_FAILURES;
		this.openMs = settings.openMs ?? DEFAULT_BREAKER_OPEN_MS;
		this.now = now;
	}

	state(): PlaneBreakerState {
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

/** What a status row reads for any plane. Counts and enums only: no URL, key, payload or error text. */
export interface PlaneSnapshot {
	mode: PlaneMode;
	/** The last probe's outcome; `null` until a probe has run. */
	probe: "ok" | "failed" | null;
	/** The last call's outcome; `null` until one has run. */
	lastCall: "ok" | "failed" | null;
	breaker: PlaneBreakerState;
	succeeded: number;
	failed: number;
	skipped: number;
	/** Payload bytes written into the plane by succeeded calls. Absent or null: not measured, never zero. */
	bytesIn?: number | null;
	/** Payload bytes read back from the plane by succeeded calls. Absent or null: not measured, never zero. */
	bytesOut?: number | null;
}

/** The payload sizes of one call, where the plane knows them cheaply. `out` reads the answer. */
export interface PlaneCallSizes<T> {
	in?: number | undefined;
	out?: ((value: T) => number) | undefined;
}

/** Told once how each call ended, so the caller can keep an audit record of it. */
export type PlaneCallAuditor = (plane: string, result: PlaneCallResult<unknown> | PlaneProbeResult) => void;

export type PlaneProbeResult =
	| { ok: true; outcome: "probed" }
	| { ok: false; outcome: "skipped"; reason: "off" }
	| { ok: false; outcome: "failed"; reason: PlaneFailure };

/** The surface the conformance suite (NF9) and the status rows (NF6) need from every plane. */
export interface DataPlane {
	/** Stable plane name: `qdrant`, `redpanda`, `clickhouse` (and `nats` through an adapter). */
	readonly name: string;
	snapshot(): PlaneSnapshot;
	probe(): Promise<PlaneProbeResult>;
	close(): Promise<void>;
}

/**
 * Validates a plane URL flag: `https://` with a host, or `http://` with a loopback host only (`localhost`, `127.x.x.x`,
 * `[::1]`). Returns the normalized origin without a trailing slash. Throws {@link PlaneConfigError} naming the flag only.
 */
export function parsePlaneUrl(flag: string, raw: string | undefined): string {
	const value = (raw ?? "").trim();
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new PlaneConfigError(`${flag} must be an https:// URL, or an http:// URL with a loopback host`);
	}
	const host = url.hostname.replace(/^\[|\]$/g, "");
	const loopback127 = /^127\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(host);
	const loopback = host === "localhost" || loopback127 || host === "::1";
	if (url.protocol === "https:" && host !== "") return url.origin;
	if (url.protocol === "http:" && loopback) return url.origin;
	throw new PlaneConfigError(`${flag} must be an https:// URL, or an http:// URL with a loopback host`);
}

/** One finished call: the plane, the label its method fixed, and how it ended. Never a payload, key, URL or error text. */
export type PlaneCallObserver = (sample: PlaneCallSample) => void;

/** What a plane call settles to. `skipped` means the plane is off and the port was not touched. */
export type PlaneCallResult<T> =
	| { ok: true; value: T }
	| { ok: false; outcome: "skipped"; reason: "off" }
	| { ok: false; outcome: "failed"; reason: PlaneFailure };

export interface PlaneCoreOptions {
	name: string;
	mode: PlaneMode;
	/** The plane's liveness check against its port. Only called when mode is not off. */
	probePort: (signal: AbortSignal) => Promise<void>;
	/** Releases the port. Only called when mode is not off. */
	closePort: () => Promise<void>;
	deadlineMs?: number | undefined;
	breaker?: PlaneBreakerSettings | undefined;
	/** Port calls that may run at once; {@link PLANE_DEFAULT_MAX_IN_FLIGHT} when absent. */
	maxInFlight?: number | undefined;
	now?: (() => number) | undefined;
	observe?: PlaneCallObserver | undefined;
	audit?: PlaneCallAuditor | undefined;
}

/** A caller passed an argument the plane can never send (empty key, size outside its range). Thrown before any mode check. */
export class PlaneArgumentError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PlaneArgumentError";
	}
}

/**
 * The behavior every v1.18 plane shares: off touches nothing; every call runs under the cap, the breaker and a deadline; a
 * transport fault settles to a closed outcome and never rejects. A concrete plane extends this and adds its typed methods,
 * each as one `this.run(() => port.x(...))`.
 */
export class PlaneCore implements DataPlane {
	readonly name: string;
	protected readonly mode: PlaneMode;
	protected readonly deadlineMs: number;
	private readonly breaker: PlaneBreaker;
	private readonly inFlight: PlaneInFlight;
	private readonly probePort: (signal: AbortSignal) => Promise<void>;
	private readonly closePort: () => Promise<void>;
	private readonly observe: PlaneCallObserver | null;
	private readonly audit: PlaneCallAuditor | null;
	private bytesIn: number | null = null;
	private bytesOut: number | null = null;
	private probeOutcome: "ok" | "failed" | null = null;
	private lastCall: "ok" | "failed" | null = null;
	private succeeded = 0;
	private failed = 0;
	private skipped = 0;

	constructor(options: PlaneCoreOptions) {
		this.name = options.name;
		this.mode = options.mode;
		this.deadlineMs = options.deadlineMs ?? PLANE_DEFAULT_DEADLINE_MS;
		if (!(this.deadlineMs > 0)) throw new PlaneArgumentError(`${options.name} deadline must be a positive number of milliseconds`);
		this.breaker = new PlaneBreaker(options.breaker ?? {}, options.now ?? Date.now);
		const maxInFlight = options.maxInFlight ?? PLANE_DEFAULT_MAX_IN_FLIGHT;
		if (!(Number.isInteger(maxInFlight) && maxInFlight > 0)) throw new PlaneArgumentError(`${options.name} in-flight cap must be a positive whole number`);
		this.inFlight = new PlaneInFlight(maxInFlight);
		this.probePort = options.probePort;
		this.closePort = options.closePort;
		this.observe = options.observe ?? null;
		this.audit = options.audit ?? null;
	}

	/** Runs one port call under the mode, the in-flight cap, the breaker and the deadline, and records its outcome. `op` is a fixed label for the span, never a caller's value. */
	protected async run<T>(work: (signal: AbortSignal) => Promise<T>, ms: number = this.deadlineMs, op = "call", sizes?: PlaneCallSizes<T>): Promise<PlaneCallResult<T>> {
		const result = await this.attempt(work, ms, op, sizes);
		this.audit?.(this.name, op === "probe" && result.ok ? { ok: true, outcome: "probed" } : result);
		return result;
	}

	private async attempt<T>(work: (signal: AbortSignal) => Promise<T>, ms: number, op: string, sizes: PlaneCallSizes<T> | undefined): Promise<PlaneCallResult<T>> {
		if (this.mode === "off") {
			this.skipped += 1;
			return { ok: false, outcome: "skipped", reason: "off" };
		}
		// Checked before the breaker, so a refused call never takes the half-open probe or counts as a failure.
		if (this.inFlight.full) {
			this.failed += 1;
			this.observe?.({ plane: this.name, op, outcome: "open", durationMs: 0 });
			return { ok: false, outcome: "failed", reason: "overloaded" };
		}
		if (!this.breaker.allow()) {
			this.failed += 1;
			this.observe?.({ plane: this.name, op, outcome: "open", durationMs: 0 });
			return { ok: false, outcome: "failed", reason: "breaker-open" };
		}
		const started = performance.now();
		const settled = await bounded(this.inFlight.hold(work), ms);
		this.observe?.({ plane: this.name, op, outcome: settled.ok ? "ok" : settled.reason, durationMs: performance.now() - started });
		if (settled.ok) {
			this.breaker.onSuccess();
			this.lastCall = "ok";
			this.succeeded += 1;
			if (sizes?.in !== undefined) this.bytesIn = (this.bytesIn ?? 0) + sizes.in;
			if (sizes?.out !== undefined) this.bytesOut = (this.bytesOut ?? 0) + sizes.out(settled.value);
			return { ok: true, value: settled.value };
		}
		this.breaker.onFailure();
		this.lastCall = "failed";
		this.failed += 1;
		return { ok: false, outcome: "failed", reason: settled.reason };
	}

	async probe(): Promise<PlaneProbeResult> {
		const result = await this.run(this.probePort, undefined, "probe");
		if (result.ok) {
			this.probeOutcome = "ok";
			return { ok: true, outcome: "probed" };
		}
		if (result.outcome === "failed") this.probeOutcome = "failed";
		return result;
	}

	async close(): Promise<void> {
		if (this.mode === "off") return;
		await bounded(this.closePort, this.deadlineMs);
	}

	snapshot(): PlaneSnapshot {
		return {
			mode: this.mode,
			probe: this.probeOutcome,
			lastCall: this.lastCall,
			breaker: this.breaker.state(),
			succeeded: this.succeeded,
			failed: this.failed,
			skipped: this.skipped,
			...(this.bytesIn === null ? {} : { bytesIn: this.bytesIn }),
			...(this.bytesOut === null ? {} : { bytesOut: this.bytesOut }),
		};
	}
}

/** Test hooks every fake port exposes so the conformance suite (NF9) can drive any plane the same way. */
export interface FakePortHooks {
	/** Makes the next `n` port calls reject (default 1). */
	failNext(n?: number): void;
	/** Makes the next port call never settle. */
	hangNext(): void;
	/** How many times the port was called. */
	readonly calls: number;
}

/** A tiny shared implementation of {@link FakePortHooks}; a fake port calls `gate()` at the top of every method. */
export class FakeGate implements FakePortHooks {
	calls = 0;
	private failures = 0;
	private hang = false;

	failNext(n = 1): void {
		this.failures += n;
	}

	hangNext(): void {
		this.hang = true;
	}

	/** Counts the call, then rejects or hangs when a hook asked for it. */
	async gate(): Promise<void> {
		this.calls += 1;
		if (this.hang) {
			this.hang = false;
			await new Promise<never>(() => {});
		}
		if (this.failures > 0) {
			this.failures -= 1;
			throw new Error("fake port failure");
		}
	}
}
