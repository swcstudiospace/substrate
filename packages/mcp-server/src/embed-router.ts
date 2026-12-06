/**
 * The dual-plane embedding router (SB-2, SPE-45245).
 *
 * A `TeiClient` over two plane members — the local TEI and the tailnet
 * standby — in preference order. It is the embedding door's selection
 * layer: `embed.ts` (the service, with the cache) sits in front of it,
 * and every answer it serves is stamped with the plane that served it
 * (`plane` on the result), which is how per-plane provenance reaches
 * every embed answer.
 *
 * The stated selection policy:
 * - Preference order is the member order: local first (its round trip
 *   is milliseconds; the tailnet leg measured 263–295 ms in SB-2's
 *   discovery), the tailnet plane as its peer and understudy.
 * - Each plane carries health state — `unknown`, `up` or `down`, with
 *   the closing reason and when it was learned — refreshed by
 *   `probe()` and by embed outcomes. A plane that went down stays out
 *   of rotation for {@link EMBED_PLANE_HEALTH_TTL_MS}; after that
 *   window a request retries it (a request is itself a probe). If
 *   every configured plane is inside its down window, preference
 *   order is attempted anyway rather than refusing outright.
 * - Fall-over happens only on plane-level reasons — `timeout`,
 *   `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`,
 *   `dim-mismatch`: the plane is marked down and the next plane
 *   serves. A plane naming the wrong model or width is excluded, so
 *   its vectors never mix into the one store (the dimension verdict).
 * - Request-level refusals — `input-refused`, `bad-response` — return
 *   at once: another plane would refuse the same input, and serving
 *   it elsewhere would hide a data problem.
 * - If every candidate fails, the answer is the first attempted
 *   plane's failure: the primary's reason is the operator's signal.
 * - A single-member router delegates everything and stamps the plane,
 *   so the default wiring (local only) behaves exactly as the bare
 *   client did, plus provenance.
 *
 * Breaker note: the local member is built on the shared `tei` gated
 * fetch, as before; the tailnet member is not (the fabric breaker
 * registry is a closed plane set, and one plane's outage must not open
 * the other's breaker). This router's health state is the tailnet
 * plane's isolation instead; a dedicated breaker is SB-9's call.
 */
import type { TeiClient, TeiEmbedOptions, TeiEmbedResult, TeiHealthResult, TeiInfoResult, TeiPlane, TeiReason, TeiSnapshot } from "./planes/tei.ts";

/** How long a plane stays out of rotation after it goes down, ms. */
export const EMBED_PLANE_HEALTH_TTL_MS = 30_000;

/** A plane's health, as the router last learned it. Closed. */
export const EMBED_PLANE_STATES = ["unknown", "up", "down"] as const;
export type EmbedPlaneState = (typeof EMBED_PLANE_STATES)[number];

/** One plane's standing, for the health surface (SB-9 reads this). Names and numbers only. */
export interface EmbedPlaneSnapshot {
	plane: TeiPlane;
	/** Whether the member's client has an endpoint at all. */
	configured: boolean;
	state: EmbedPlaneState;
	/** The reason the plane last went down; null while up or never tried. */
	reason: TeiReason | null;
	model: string | null;
	dim: number | null;
	lastLatencyMs: number | null;
}

export interface EmbedRouterMember {
	plane: TeiPlane;
	client: TeiClient;
}

export interface EmbedRouterDeps {
	/** In preference order. At least one member; planes unique. */
	members: readonly EmbedRouterMember[];
	/** A monotonic-enough clock, ms. */
	now?: () => number;
	/** Overrides {@link EMBED_PLANE_HEALTH_TTL_MS}. */
	healthTtlMs?: number;
}

export interface EmbedRouter extends TeiClient {
	/** Every member's standing, in preference order. */
	planesSnapshot(): EmbedPlaneSnapshot[];
}

/** The reasons that indict the plane, not the request: the next plane may serve. */
const FALL_OVER_REASONS: ReadonlySet<TeiReason> = new Set(["timeout", "unavailable", "breaker-open", "not-configured", "model-mismatch", "dim-mismatch"]);

interface PlaneHealth {
	state: EmbedPlaneState;
	reason: TeiReason | null;
	at: number;
}

export function createEmbedRouter(deps: EmbedRouterDeps): EmbedRouter {
	if (deps.members.length === 0) throw new RangeError("embed router requires at least one member");
	const seen = new Set<TeiPlane>();
	for (const member of deps.members) {
		if (seen.has(member.plane)) throw new RangeError(`embed router plane ${member.plane} is listed twice`);
		seen.add(member.plane);
	}
	const healthTtlMs = deps.healthTtlMs ?? EMBED_PLANE_HEALTH_TTL_MS;
	if (!Number.isFinite(healthTtlMs) || healthTtlMs <= 0) throw new RangeError("embed router healthTtlMs must be a positive finite number");
	const now = deps.now ?? Date.now;
	const health = new Map<TeiPlane, PlaneHealth>(deps.members.map((member) => [member.plane, { state: "unknown", reason: null, at: 0 }]));

	function markUp(member: EmbedRouterMember): void {
		health.set(member.plane, { state: "up", reason: null, at: now() });
	}

	function markDown(member: EmbedRouterMember, reason: TeiReason): void {
		health.set(member.plane, { state: "down", reason, at: now() });
	}

	function isDownFresh(member: EmbedRouterMember): boolean {
		const entry = health.get(member.plane);
		return entry !== undefined && entry.state === "down" && now() - entry.at < healthTtlMs;
	}

	/**
	 * The members a call may use, in preference order: configured members
	 * outside their down window; if every configured member is inside
	 * one, all configured members (a request is itself a probe); if no
	 * member is configured, the first member alone (it answers
	 * `not-configured`, as the bare client did).
	 */
	function candidates(): EmbedRouterMember[] {
		const configured = deps.members.filter((member) => member.client.configured);
		if (configured.length === 0) return [deps.members[0] as EmbedRouterMember];
		const eligible = configured.filter((member) => !isDownFresh(member));
		return eligible.length > 0 ? eligible : configured;
	}

	async function embed(texts: readonly string[], options?: TeiEmbedOptions): Promise<TeiEmbedResult> {
		let firstFailure: TeiEmbedResult | null = null;
		for (const member of candidates()) {
			const result = await member.client.embed(texts, options);
			if (result.ok) {
				markUp(member);
				return { ...result, plane: member.plane };
			}
			if (firstFailure === null) firstFailure = result;
			if (!FALL_OVER_REASONS.has(result.reason)) return result;
			markDown(member, result.reason);
		}
		return firstFailure ?? { ok: false, reason: "not-configured" };
	}

	/** The embed loop's shape for the single-shot reads: fall over on plane-level reasons, in candidate order. */
	async function attempt<T extends { ok: true } | { ok: false; reason: TeiReason }>(call: (client: TeiClient) => Promise<T>): Promise<T> {
		let firstFailure: T | null = null;
		for (const member of candidates()) {
			const result = await call(member.client);
			if (result.ok) {
				markUp(member);
				return result;
			}
			if (firstFailure === null) firstFailure = result;
			if (!FALL_OVER_REASONS.has(result.reason)) return result;
			markDown(member, result.reason);
		}
		return firstFailure as T;
	}

	const info = (timeoutMs?: number): Promise<TeiInfoResult> => attempt((client) => client.info(timeoutMs));

	const healthCall = (timeoutMs?: number): Promise<TeiHealthResult> => attempt((client) => client.health(timeoutMs));

	/**
	 * Probes every configured member and refreshes each one's health
	 * from its own verdict; ok when embedding can be relied on from at
	 * least one plane. With nothing configured, the first member's own
	 * answer stands (`not-configured`).
	 */
	async function probe(timeoutMs?: number): Promise<{ ok: true } | { ok: false; reason: TeiReason }> {
		const configured = deps.members.filter((member) => member.client.configured);
		if (configured.length === 0) return (deps.members[0] as EmbedRouterMember).client.probe(timeoutMs);
		let firstFailure: { ok: false; reason: TeiReason } | null = null;
		let anyOk = false;
		for (const member of configured) {
			const result = await member.client.probe(timeoutMs);
			if (result.ok) {
				markUp(member);
				anyOk = true;
			} else {
				markDown(member, result.reason);
				if (firstFailure === null) firstFailure = result;
			}
		}
		return anyOk ? { ok: true } : (firstFailure ?? { ok: false, reason: "not-configured" });
	}

	function snapshot(): TeiSnapshot {
		const ordered = candidates();
		const up = ordered.find((member) => health.get(member.plane)?.state === "up");
		const chosen = up ?? ordered[0] ?? (deps.members[0] as EmbedRouterMember);
		return chosen.client.snapshot();
	}

	function planesSnapshot(): EmbedPlaneSnapshot[] {
		return deps.members.map((member) => {
			const entry = health.get(member.plane);
			const view = member.client.snapshot();
			return {
				plane: member.plane,
				configured: member.client.configured,
				state: entry?.state ?? "unknown",
				reason: entry?.reason ?? null,
				model: view.model,
				dim: view.dim,
				lastLatencyMs: view.lastLatencyMs,
			};
		});
	}

	return {
		get configured(): boolean {
			return deps.members.some((member) => member.client.configured);
		},
		embed,
		info,
		health: healthCall,
		probe,
		snapshot,
		planesSnapshot,
	};
}
