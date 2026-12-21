/**
 * One publish, per-plane verdicts (v1.19 phase 129, XFD-09).
 *
 * The relay publishes each outbox row once; `FanOutPublisher` hands it to every event plane (NATS first, then Redpanda
 * when its CDC sink is on) and records a verdict per plane: published, failed or skipped. The rules match
 * `composePublish` (extra-planes.ts), generalised to N planes:
 * - the primary plane must succeed, or the publish throws and the outbox keeps the row pending;
 * - a secondary in `enforce` must succeed too, or the publish throws (the primary's dedupe absorbs the retry);
 * - a secondary in `shadow` may fail: the failure is counted, never thrown;
 * - a plane in `off` is not called and is counted as skipped.
 *
 * Shadow comparison is by counts, never payloads: `compare()` reports, per secondary plane, how many messages it accepted
 * against the primary over the same publishes. A shadow plane is ready for enforce when its delta is zero over a soak
 * window (see `nats-promotion.ts`).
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
	/** Distinct messages (by dedupe key) the primary accepted while each secondary was on, so a retried row counts once. */
	private readonly primaryWhileOn = new Map<string, Set<string>>();
	/** Distinct messages each secondary accepted, matching `primaryWhileOn`'s messages-based counting. */
	private readonly secondaryReached = new Map<string, Set<string>>();

	constructor(planes: readonly FanOutPlane[], options: { onSecondaryError?: (plane: string, cause: unknown) => void } = {}) {
		if (planes.length === 0) throw new TypeError("fan-out needs at least one plane");
		const names = planes.map((plane) => plane.name);
		if (new Set(names).size !== names.length) throw new TypeError("fan-out plane names must be unique");
		if (planes[0]?.mode === "off") throw new TypeError("the primary plane cannot be off");
		this.planes = planes;
		for (const plane of planes) {
			this.verdicts.set(plane.name, { published: 0, failed: 0, skipped: 0 });
			this.primaryWhileOn.set(plane.name, new Set());
			this.secondaryReached.set(plane.name, new Set());
		}
		this.onSecondaryError = options.onSecondaryError ?? (() => {});
	}

	/** The relay's publish. */
	readonly publish: Publish = async (subject, payload, msgId) => {
		const [primary, ...secondaries] = this.planes as [FanOutPlane, ...FanOutPlane[]];
		try {
			await primary.publish(subject, payload, msgId);
		} catch (cause) {
			this.count(primary.name, "failed");
			throw cause;
		}
		this.count(primary.name, "published");
		for (const plane of secondaries) {
			if (plane.mode === "off") {
				this.count(plane.name, "skipped");
				continue;
			}
			this.primaryWhileOn.get(plane.name)?.add(msgId);
			try {
				await plane.publish(subject, payload, msgId);
				this.secondaryReached.get(plane.name)?.add(msgId);
				this.count(plane.name, "published");
			} catch (cause) {
				this.count(plane.name, "failed");
				if (plane.mode === "enforce") throw cause;
				this.onSecondaryError(plane.name, cause);
			}
		}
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
			const primary = this.primaryWhileOn.get(plane.name)?.size ?? 0;
			const secondary = this.secondaryReached.get(plane.name)?.size ?? 0;
			return [{ plane: plane.name, mode: plane.mode, primary, secondary, delta: secondary - primary }];
		});
	}

	private count(plane: string, verdict: keyof PlaneVerdicts): void {
		const verdicts = this.verdicts.get(plane) as PlaneVerdicts;
		verdicts[verdict] += 1;
	}
}
