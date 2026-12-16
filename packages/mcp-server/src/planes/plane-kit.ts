/**
 * Shared plane kit (v1.18 phase 119): the mode flag, the bounded-call helper, the breaker and the snapshot shape
 * that the Qdrant, Redpanda and ClickHouse planes share. The NATS plane (v1.17) keeps its own private copies and is
 * deliberately not refactored here; the conformance suite (NF9) holds all four to one behavior.
 *
 * Rules every plane built on this kit keeps: off sends nothing and opens nothing; every network call runs under a
 * deadline and a breaker; a plane client never rejects on a transport fault (it settles to a closed outcome).
 */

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

/** Why a call that reached the plane did not succeed. `breaker-open` means the port was not called at all. */
export type PlaneFailure = "timeout" | "error" | "breaker-open";

export type PlaneBreakerState = "closed" | "open" | "half-open";

export type Settled<T> = { ok: true; value: T } | { ok: false; reason: "timeout" | "error" };

/**
 * Runs `work` and settles within `ms`. A synchronous throw, a rejection and a hang all resolve; the late result of a
 * hung call is dropped, and its own rejection is absorbed so it never surfaces as an unhandled rejection.
 */
export async function bounded<T>(work: () => Promise<T>, ms: number): Promise<Settled<T>> {
	const { promise: deadline, resolve: expire } = Promise.withResolvers<Settled<T>>();
	const timer = setTimeout(() => expire({ ok: false, reason: "timeout" }), ms);
	const attempt = Promise.resolve()
		.then(work)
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

export interface PlaneBreakerSettings {
	failureThreshold?: number;
	openMs?: number;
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
}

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
	const loopback = host === "localhost" || /^127\./.test(host) || host === "::1";
	if (url.protocol === "https:" && host !== "") return url.origin;
	if (url.protocol === "http:" && loopback) return url.origin;
	throw new PlaneConfigError(`${flag} must be an https:// URL, or an http:// URL with a loopback host`);
}
