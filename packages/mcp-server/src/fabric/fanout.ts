/**
 * One publish, per-plane verdicts (v1.19 phase 129, XFD-09).
 *
 * The relay publishes each outbox row once; `FanOutPublisher` hands it to every event plane (NATS first, then Redpanda
 * when its CDC sink is on) and records a verdict per plane: published, failed or skipped. The rules match
 * `composePublish` (extra-planes.ts), generalised to N planes:
 * - the primary plane must succeed, or the publish throws and the outbox keeps the row pending;
 * - a secondary in `enforce` must succeed too, or the publish throws (the primary's dedupe absorbs the retry);
 * - a secondary in `shadow` may fail: the failure is counted, never thrown;
 * - a shadow primary's failure does not block the secondaries, but the publish still throws unless an `enforce`
 *   secondary accepted it: a shadow secondary's success alone never marks the row published, so a publish no
 *   primary or enforce secondary accepted stays pending instead of being lost.
 * - a plane in `off` is not called and is counted as skipped.
 *
 * Shadow comparison is by counts, never payloads: `compare()` reports, per secondary plane, how many messages it accepted
 * against the primary over the same publishes. A shadow plane is ready for enforce when its delta is zero over a soak
 * window (see `nats-promotion.ts`).
 *
 * Memory is bounded (F-1): the dedupe ids kept so a retried row counts once are a FIFO window of at most
 * `maxTrackedMessages` per set. Counts in `compare()` are cumulative, so eviction does not rewrite history; a retry
 * arriving after its id left the window may count again, which is the bounded-memory trade-off.
 */
import type { Publish } from "../fabric-outbox.ts";
import type { PlaneMode } from "../planes/plane-kit.ts";

export interface FanOutPlane {
	name: string;
	mode: PlaneMode;
	publish: Publish;
}

export interface PlaneVerdicts {
	published: number;
	failed: number;
	skipped: number;
}

/** Default cap on dedupe ids retained per plane for the shadow comparison. */
export const DEFAULT_MAX_TRACKED_MESSAGES = 10_000;

export interface ShadowComparison {
	plane: string;
	mode: PlaneMode;
	/** Messages the primary accepted while this plane was being compared. */
	primary: number;
	/** Messages this plane accepted over the same publishes. */
	secondary: number;
	/** secondary - primary: negative means the plane missed messages. */
	delta: number;
}

export class FanOutPublisher {
	private readonly planes: readonly FanOutPlane[];
	private readonly verdicts = new Map<string, PlaneVerdicts>();
	private readonly onSecondaryError: (plane: string, cause: unknown) => void;
	private readonly maxTrackedMessages: number;
	/** Distinct messages (by dedupe key) the primary accepted while each secondary was on, so a retried row counts once. */
	private readonly primaryWhileOn = new Map<string, Set<string>>();
	/** Distinct messages each secondary accepted, matching `primaryWhileOn`'s messages-based counting. */
	private readonly secondaryReached = new Map<string, Set<string>>();
	private readonly primaryCounts = new Map<string, number>();
	private readonly secondaryCounts = new Map<string, number>();

	constructor(
		planes: readonly FanOutPlane[],
		options: { onSecondaryError?: (plane: string, cause: unknown) => void; maxTrackedMessages?: number } = {},
	) {
		if (planes.length === 0) throw new TypeError("fan-out needs at least one plane");
		const names = planes.map((plane) => plane.name);
		if (new Set(names).size !== names.length) throw new TypeError("fan-out plane names must be unique");
		if (planes[0]?.mode === "off") throw new TypeError("the primary plane cannot be off");
		this.maxTrackedMessages = options.maxTrackedMessages ?? DEFAULT_MAX_TRACKED_MESSAGES;
		if (!Number.isInteger(this.maxTrackedMessages) || this.maxTrackedMessages < 1) throw new RangeError("max tracked messages must be a positive integer");
		this.planes = planes;
		for (const plane of planes) {
			this.verdicts.set(plane.name, { published: 0, failed: 0, skipped: 0 });
			this.primaryWhileOn.set(plane.name, new Set());
			this.secondaryReached.set(plane.name, new Set());
			this.primaryCounts.set(plane.name, 0);
			this.secondaryCounts.set(plane.name, 0);
		}
		this.onSecondaryError = options.onSecondaryError ?? (() => {});
	}

	/**
	 * The relay's publish. Verdicts are per-plane attempts: the primary's `published` verdict is counted only when the
	 * whole publish succeeds (including any enforce secondary), so a publish that throws on an enforce secondary does
	 * not leave the primary counted published for a message the outbox will retry and recount.
	 */
	readonly publish: Publish = async (subject, payload, msgId) => {
		const [primary, ...secondaries] = this.planes as [FanOutPlane, ...FanOutPlane[]];
		let primaryPublished = true;
		let primaryCause: unknown;
		try {
			await primary.publish(subject, payload, msgId);
		} catch (cause) {
			this.count(primary.name, "failed");
			// A shadow primary (e.g. NATS off/unavailable behind the CDC sink) may fail without
			// blocking the secondaries; an enforce primary must succeed. The publish still
			// throws below unless an enforce secondary accepted it, so the row stays pending.
			if (primary.mode !== "shadow") throw cause;
			primaryPublished = false;
			primaryCause = cause;
			try {
				this.onSecondaryError(primary.name, cause);
			} catch {
				// Shadow failures never throw, including from the error reporter itself.
			}
		}
		let enforceAccepted = false;
		let enforceFailed = false;
		let enforceCause: unknown;
		for (const plane of secondaries) {
			if (plane.mode === "off") {
				this.count(plane.name, "skipped");
				continue;
			}
			if (primaryPublished) this.record(this.primaryWhileOn.get(plane.name) as Set<string>, this.primaryCounts, plane.name, msgId);
			try {
				await plane.publish(subject, payload, msgId);
				if (plane.mode === "enforce") enforceAccepted = true;
				this.record(this.secondaryReached.get(plane.name) as Set<string>, this.secondaryCounts, plane.name, msgId);
				this.count(plane.name, "published");
			} catch (cause) {
				this.count(plane.name, "failed");
				// An enforce failure is deferred until every secondary has been attempted and
				// verdict-counted, so later planes are not skipped for this publish (which would
				// leave compare() reporting a delta over publishes they never reached).
				if (plane.mode === "enforce") {
					if (!enforceFailed) {
						enforceFailed = true;
						enforceCause = cause;
					}
				} else {
					try {
						this.onSecondaryError(plane.name, cause);
					} catch {
						// Shadow failures never throw, including from the error reporter itself.
					}
				}
			}
		}
		if (enforceFailed) throw enforceCause;
		if (!primaryPublished && !enforceAccepted) throw primaryCause;
		if (primaryPublished) this.count(primary.name, "published");
	};

	verdictsFor(plane: string): PlaneVerdicts {
		const verdicts = this.verdicts.get(plane);
		if (verdicts === undefined) throw new TypeError(`no fan-out plane named ${plane}`);
		return { ...verdicts };
	}

	/** Every plane's verdict counts, in plane order. */
	snapshot(): Record<string, PlaneVerdicts> {
		const out: Record<string, PlaneVerdicts> = {};
		for (const plane of this.planes) out[plane.name] = this.verdictsFor(plane.name);
		return out;
	}

	/** Count comparison for each secondary plane that is not off. */
	compare(): ShadowComparison[] {
		return this.planes.slice(1).flatMap((plane) => {
			if (plane.mode === "off") return [];
			const primary = this.primaryCounts.get(plane.name) ?? 0;
			const secondary = this.secondaryCounts.get(plane.name) ?? 0;
			return [{ plane: plane.name, mode: plane.mode, primary, secondary, delta: secondary - primary }];
		});
	}

	/** Dedupe ids currently retained across all sets; bounded by `maxTrackedMessages` per set. */
	get trackedMsgIds(): number {
		let total = 0;
		for (const set of this.primaryWhileOn.values()) total += set.size;
		for (const set of this.secondaryReached.values()) total += set.size;
		return total;
	}

	/** Starts a fresh comparison window: clears retained ids and the cumulative comparison counts. Verdicts are kept. */
	resetComparison(): void {
		for (const set of this.primaryWhileOn.values()) set.clear();
		for (const set of this.secondaryReached.values()) set.clear();
		for (const name of this.primaryCounts.keys()) this.primaryCounts.set(name, 0);
		for (const name of this.secondaryCounts.keys()) this.secondaryCounts.set(name, 0);
	}

	private record(set: Set<string>, counts: Map<string, number>, plane: string, msgId: string): void {
		if (set.has(msgId)) {
			// Refresh insertion order (LRU): an actively retried id is the most recent, not the oldest, so eviction
			// does not drop a still-in-flight retry while keeping colder ids.
			set.delete(msgId);
			set.add(msgId);
			return;
		}
		set.add(msgId);
		counts.set(plane, (counts.get(plane) ?? 0) + 1);
		// Evict paired ids (in both sets) first: evicting a one-sided id — in primaryWhileOn after an
		// enforce-secondary failure, absent from secondaryReached — would recount it on the primary side of a
		// retry while the secondary counts its first success, drifting compare()'s delta permanently. One-sided
		// ids are evicted only when no paired id remains to evict (the bounded-memory trade-off).
		const primarySet = this.primaryWhileOn.get(plane) as Set<string>;
		const secondarySet = this.secondaryReached.get(plane) as Set<string>;
		while (primarySet.size > this.maxTrackedMessages || secondarySet.size > this.maxTrackedMessages) {
			let oldest: string | undefined;
			for (const id of primarySet) if (secondarySet.has(id)) { oldest = id; break; }
			if (oldest === undefined) for (const id of secondarySet) if (primarySet.has(id)) { oldest = id; break; }
			oldest ??= (primarySet.size > this.maxTrackedMessages ? primarySet.keys().next().value : secondarySet.keys().next().value);
			if (oldest === undefined) break;
			primarySet.delete(oldest);
			secondarySet.delete(oldest);
		}
	}

	private count(plane: string, verdict: keyof PlaneVerdicts): void {
		const verdicts = this.verdicts.get(plane) as PlaneVerdicts;
		verdicts[verdict] += 1;
	}
}
