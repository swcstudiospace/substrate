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
 * - B8 probe-first (F13 analogue): before the first embed to a
 *   never-seen (`unknown`) plane, one cheap `probe()` gates it; a
 *   definitive negative marks the plane down without paying the embed
 *   timeout, an uncertain probe always proceeds.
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
 * SB-9 (SPE-45232) — economics and the tuned policy. The router now
 * keeps per-plane accounting (attempts, served, failures by reason,
 * fall-overs served, and a bounded latency ring giving p50/p95),
 * surfaced through `planesSnapshot()` onto the fabric health view,
 * where the D6 budget pattern is generalised to two planes
 * (`embed-economics.ts`). The selection policy was tuned against
 * SB-9's measurement window (`.planning/fsm-loop-contract/phases/
 * SB-9/measurement-window.md`, 2026-12-07), and cites its numbers:
 * - Local, live on the VPS host: single p50 31.4 ms / p95 76.8 ms;
 *   per-text compute ~23-37 ms, roughly constant, so a batch of 32
 *   occupies the local plane for ~0.71 s (p50) on a plane shared
 *   with LightRAG extraction and ingest.
 * - Tailnet: a fixed ~285 ms round trip per request (263-295 ms,
 *   SB-2's discovery) before any compute; the Mac's per-text
 *   compute is unmeasured (the plane is not configured in
 *   production), so the policy never claims it is faster.
 * - Interactive calls stay local-first: 77 ms against a 285 ms
 *   floor is not a tuning question. Bulk batches (>=
 *   {@link EMBED_SPILLOVER_DEFAULTS.minBatch} texts) spill to the
 *   tailnet plane first ONLY when the local plane is measurably
 *   contended — its interactive-class p95 (calls of at most
 *   {@link EMBED_INTERACTIVE_MAX_TEXTS} texts) over the ring above
 *   150 ms, ~2x the window's unloaded 76.8 ms — and the tailnet
 *   plane is eligible. The spill's worst case is bounded (+~285 ms
 *   on a ~713 ms job if Mac compute merely matches this host); its
 *   purpose is keeping the shared local plane responsive, not a
 *   proven speed win. No interactive samples yet means no spill.
 *   Absent the `spillover` option, SB-2's policy stands exactly.
 *
 * Breaker verdict (SB-9, from the window's failure shape): a
 * dedicated `tei-tailnet` breaker is NOT warranted. The local member
 * is built on the shared `tei` gated fetch, as before; the tailnet
 * member is not (the fabric breaker registry is a closed plane set,
 * and one plane's outage must not open the other's breaker). This
 * router's health state is the tailnet plane's isolation: the first
 * plane-level failure already removes it from rotation — stricter
 * than a threshold breaker's trip point — and the down window
 * bounds a dead plane's cost to at most one attempt per
 * {@link EMBED_PLANE_HEALTH_TTL_MS} per process. No failure mode in
 * the window needs rate-based tripping, and a registry breaker
 * would duplicate this state machine inside a closed vocabulary.
 * The isolation is instead surfaced (state, reason, stats) and
 * pinned by the router and window suites.
 */
import type { TeiClient, TeiEmbedOptions, TeiEmbedResult, TeiHealthResult, TeiInfoResult, TeiPlane, TeiReason, TeiSnapshot } from "./planes/tei.ts";

/** How long a plane stays out of rotation after it goes down, ms. */
export const EMBED_PLANE_HEALTH_TTL_MS = 30_000;

/** B8 (F13 analogue): bound on the cheap probe before delegating to a never-seen plane, ms. */
export const EMBED_PROBE_FIRST_TIMEOUT_MS = 2_000;

/** A plane's health, as the router last learned it. Closed. */
export const EMBED_PLANE_STATES = ["unknown", "up", "down"] as const;
export type EmbedPlaneState = (typeof EMBED_PLANE_STATES)[number];

/** Calls of at most this many texts count as the interactive class for the contention signal (SB-9). */
export const EMBED_INTERACTIVE_MAX_TEXTS = 4;

/** How many successful latencies each plane's ring keeps for its percentiles (SB-9). */
export const EMBED_LATENCY_RING_SIZE = 128;

/**
 * One plane's embed accounting (SB-9): the router's own counters since
 * this process started — operational, per-process, never persisted.
 * Latency percentiles read the bounded ring of successful embed calls;
 * `interactiveP95Ms` reads only the ring's interactive-class entries
 * (at most {@link EMBED_INTERACTIVE_MAX_TEXTS} texts) and is the
 * spillover rule's contention signal. Nulls mean no samples yet.
 */
export interface EmbedPlaneStats {
	attempts: number;
	served: number;
	failures: number;
	failuresByReason: Partial<Record<TeiReason, number>>;
	/** Calls this plane served after an earlier candidate failed inside the same request. */
	falloversServed: number;
	latencyP50Ms: number | null;
	latencyP95Ms: number | null;
	interactiveP95Ms: number | null;
}

/** The spillover rule's thresholds (SB-9), cited from the measurement window. See the header. */
export interface EmbedSpilloverPolicy {
	/** A call with at least this many texts is a bulk batch. */
	minBatch: number;
	/** Spill only when the local plane's interactive p95 is above this, ms. */
	localInteractiveP95BoundMs: number;
}

/** The window's defaults: a 32-text batch, and contention at ~2x the unloaded interactive p95 (76.8 ms). */
export const EMBED_SPILLOVER_DEFAULTS: EmbedSpilloverPolicy = { minBatch: 32, localInteractiveP95BoundMs: 150 };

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
	/** The plane's embed accounting (SB-9); zeros and nulls before its first call. */
	stats: EmbedPlaneStats;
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
	/** The SB-9 spillover rule; absent keeps SB-2's selection exactly. Ignored with fewer than two planes. */
	spillover?: EmbedSpilloverPolicy;
}

export interface EmbedRouter extends TeiClient {
	/** Every member's standing, in preference order. */
	planesSnapshot(): EmbedPlaneSnapshot[];
	/** Bars a peer plane from serving, or admits it again. The first member is never barred. */
	setAdmitted(plane: TeiPlane, admitted: boolean): boolean;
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
	const barred = new Set<TeiPlane>();
	const health = new Map<TeiPlane, PlaneHealth>(deps.members.map((member) => [member.plane, { state: "unknown", reason: null, at: 0 }]));

	interface PlaneCounters {
		attempts: number;
		served: number;
		failures: number;
		failuresByReason: Partial<Record<TeiReason, number>>;
		falloversServed: number;
		ring: Array<{ ms: number; texts: number }>;
	}
	const counters = new Map<TeiPlane, PlaneCounters>(
		deps.members.map((member) => [member.plane, { attempts: 0, served: 0, failures: 0, failuresByReason: {}, falloversServed: 0, ring: [] }]),
	);

	function percentile(samples: readonly number[], p: number): number | null {
		if (samples.length === 0) return null;
		const sorted = [...samples].sort((a, b) => a - b);
		const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
		return sorted[index] as number;
	}

	function statsOf(plane: TeiPlane): EmbedPlaneStats {
		const entry = counters.get(plane) ?? { attempts: 0, served: 0, failures: 0, failuresByReason: {}, falloversServed: 0, ring: [] };
		const all = entry.ring.map((sample) => sample.ms);
		const interactive = entry.ring.filter((sample) => sample.texts <= EMBED_INTERACTIVE_MAX_TEXTS).map((sample) => sample.ms);
		return {
			attempts: entry.attempts,
			served: entry.served,
			failures: entry.failures,
			failuresByReason: { ...entry.failuresByReason },
			falloversServed: entry.falloversServed,
			latencyP50Ms: percentile(all, 50),
			latencyP95Ms: percentile(all, 95),
			interactiveP95Ms: percentile(interactive, 95),
		};
	}

	/**
	 * The SB-9 spillover: for a bulk batch, when the first candidate is
	 * the local plane, its interactive p95 says it is contended, and a
	 * tailnet candidate is eligible, the tailnet plane goes first for
	 * this call. Every other rule (fall-over, refusal classes) is
	 * untouched — the reordered list is the only change.
	 */
	function orderFor(texts: readonly string[]): EmbedRouterMember[] {
		const ordered = candidates();
		const policy = deps.spillover;
		if (policy === undefined || texts.length < policy.minBatch || ordered.length < 2) return ordered;
		const first = ordered[0];
		if (first === undefined || first.plane !== "local") return ordered;
		const tailnetIndex = ordered.findIndex((member) => member.plane === "tailnet");
		if (tailnetIndex <= 0) return ordered;
		const interactiveP95 = statsOf("local").interactiveP95Ms;
		if (interactiveP95 === null || interactiveP95 <= policy.localInteractiveP95BoundMs) return ordered;
		const tailnet = ordered[tailnetIndex] as EmbedRouterMember;
		return [tailnet, ...ordered.filter((member) => member.plane !== "tailnet")];
	}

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
		const configured = deps.members.filter((member) => member.client.configured && !barred.has(member.plane));
		if (configured.length === 0) return [deps.members[0] as EmbedRouterMember];
		const eligible = configured.filter((member) => !isDownFresh(member));
		return eligible.length > 0 ? eligible : configured;
	}

	async function embed(texts: readonly string[], options?: TeiEmbedOptions): Promise<TeiEmbedResult> {
		let firstFailure: TeiEmbedResult | null = null;
		let fellOver = false;
		for (const member of orderFor(texts)) {
			const entry = counters.get(member.plane);
			// B8 probe-first (F13): a never-seen plane is probed cheaply before the expensive
			// embed; a definitive negative skips it (failure counted, plane marked down), an
			// uncertain probe always proceeds — the gate may only save work, never suppress.
			if (health.get(member.plane)?.state === "unknown" && typeof member.client.probe === "function") {
				const verdict = await member.client.probe(EMBED_PROBE_FIRST_TIMEOUT_MS).catch(() => ({ ok: true as const }));
				if (!verdict.ok) {
					if (entry !== undefined) {
						entry.attempts += 1;
						entry.failures += 1;
						entry.failuresByReason[verdict.reason] = (entry.failuresByReason[verdict.reason] ?? 0) + 1;
					}
					if (firstFailure === null) firstFailure = { ok: false, reason: verdict.reason };
					markDown(member, verdict.reason);
					fellOver = true;
					continue;
				}
			}
			if (entry !== undefined) entry.attempts += 1;
			const started = now();
			const result = await member.client.embed(texts, options);
			const latencyMs = now() - started;
			if (result.ok) {
				markUp(member);
				if (entry !== undefined) {
					entry.served += 1;
					if (fellOver) entry.falloversServed += 1;
					entry.ring.push({ ms: latencyMs, texts: texts.length });
					if (entry.ring.length > EMBED_LATENCY_RING_SIZE) entry.ring.shift();
				}
				return { ...result, plane: member.plane };
			}
			if (entry !== undefined) {
				entry.failures += 1;
				entry.failuresByReason[result.reason] = (entry.failuresByReason[result.reason] ?? 0) + 1;
			}
			if (firstFailure === null) firstFailure = result;
			if (!FALL_OVER_REASONS.has(result.reason)) return result;
			markDown(member, result.reason);
			fellOver = true;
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
	 * Probes every configured member concurrently, so an unreachable peer
	 * costs one deadline and not one on top of the others, and refreshes
	 * each one's health from its own verdict; ok when embedding can be
	 * relied on from at least one plane. With nothing configured, the
	 * first member's own answer stands (`not-configured`).
	 */
	async function probe(timeoutMs?: number): Promise<{ ok: true } | { ok: false; reason: TeiReason }> {
		const configured = deps.members.filter((member) => member.client.configured);
		if (configured.length === 0) return (deps.members[0] as EmbedRouterMember).client.probe(timeoutMs);
		const verdicts = await Promise.all(
			configured.map(async (member) => {
				const result = await member.client.probe(timeoutMs);
				if (result.ok) markUp(member);
				else markDown(member, result.reason);
				return result;
			}),
		);
		return verdicts.some((verdict) => verdict.ok) ? { ok: true } : (verdicts[0] as (typeof verdicts)[number]);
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
				stats: statsOf(member.plane),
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
		setAdmitted(plane, admitted) {
			if (plane === deps.members[0]?.plane || !seen.has(plane)) return false;
			if (admitted) barred.delete(plane);
			else barred.add(plane);
			return true;
		},
	};
}
