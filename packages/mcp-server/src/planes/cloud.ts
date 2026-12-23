/**
 * The shared half of every hosted read copy (v1.19 phase 131, XFD-28): a plane on the common kit that also remembers why its
 * last call failed, and one read helper that tries the copy only while placement routes to it and otherwise reads locally.
 *
 * A copy is never waited for twice: after a failure its state is not `ok`, so reads go straight to the local store while one
 * background probe at a time, at most every {@link CLOUD_REPROBE_MS}, checks whether it is back.
 */
import { TODAY, placeRoute, type CloudStoreName, type DataClass } from "../dataplane-router.ts";
import type { EndpointClass } from "../db-endpoints.ts";
import { cloudState, type CloudReason, type CloudSnapshot } from "../fabric/status.ts";
import { PlaneCore, type PlaneCallResult, type PlaneCoreOptions, type PlaneProbeResult } from "./plane-kit.ts";

export const CLOUD_REPROBE_MS = 30_000;

export interface CloudPlaneOptions extends PlaneCoreOptions {
	name: CloudStoreName;
	endpointClass: EndpointClass;
	reprobeMs?: number | undefined;
}

export class CloudPlane extends PlaneCore {
	readonly store: CloudStoreName;
	private readonly endpointClass: EndpointClass;
	private readonly clock: () => number;
	private readonly reprobeMs: number;
	private lastFailure: CloudReason | null = null;
	private probing: Promise<PlaneProbeResult> | null = null;
	private probedAt: number | null = null;

	constructor(options: CloudPlaneOptions) {
		super(options);
		this.store = options.name;
		this.endpointClass = options.endpointClass;
		this.clock = options.now ?? Date.now;
		this.reprobeMs = options.reprobeMs ?? CLOUD_REPROBE_MS;
	}

	/** Every call and probe goes through here, so the reason always belongs to the last outcome. A thrown `TimeoutError` reads as a timeout. */
	protected override async run<T>(work: () => Promise<T>, ms?: number): Promise<PlaneCallResult<T>> {
		let timedOut = false;
		const deadline = ms ?? this.deadlineMs;
		const startedAt = performance.now();
		// PlaneCore may settle by racing its own deadline without the work ever throwing, so the deadline is watched here too.
		const timer = setTimeout(() => {
			timedOut = true;
		}, deadline);
		try {
			const result = await super.run(async () => {
				try {
					return await work();
				} catch (cause) {
					timedOut = cause instanceof Error && cause.name === "TimeoutError";
					throw cause;
				}
			}, ms);
			if (result.ok) this.lastFailure = null;
			else if (result.outcome === "failed") this.lastFailure = timedOut || result.reason === "timeout" || performance.now() - startedAt >= deadline ? "timeout" : result.reason;
			// A skipped outcome (off, or breaker open) carries no fault of its own and must not erase the last real
			// failure: the timeout-vs-error distinction stands until a call actually succeeds (F-4).
			return result;
		} finally {
			clearTimeout(timer);
		}
	}

	read<T>(work: () => Promise<T>, ms?: number): Promise<PlaneCallResult<T>> {
		return this.run(work, ms);
	}

	cloudSnapshot(): CloudSnapshot {
		const snap = this.snapshot() as CloudSnapshot & { breaker?: unknown; lastError?: unknown };
		// Strip any breaker/lastError text on a cloud-tls plane (F-8): it can carry the twin URL/credentials.
		if (this.endpointClass === "cloud-tls") {
			if (snap.breaker !== null && typeof snap.breaker === "object") snap.breaker = { ...(snap.breaker as Record<string, unknown>), lastError: "withheld: hosted endpoint" };
			if ("lastError" in snap) snap.lastError = "withheld: hosted endpoint";
		}
		return { ...snap, endpointClass: this.endpointClass, lastFailure: this.lastFailure };
	}

	/** Starts a background probe unless one is running or ran inside the window. Never rejects and is never awaited by a read.
	 *  `force` skips the window for the periodic reprobe timer, which throttles itself by firing at the window. */
	revive(force = false): void {
		const now = this.clock();
		if (this.mode === "off" || this.probing !== null || (!force && this.probedAt !== null && now - this.probedAt < this.reprobeMs)) return;
		this.probedAt = now;
		this.probing = this.probe().finally(() => {
			this.probing = null;
		});
	}
}

/** Reads one class through placement: the hosted copy while it is routed to, the local store when it is absent, down or fails. A local failure is the caller's. */
export async function readPlaced<T>(input: { dataClass: DataClass; plane: CloudPlane | null; cloud: () => Promise<PlaneCallResult<T>>; local: () => Promise<T> }): Promise<T> {
	const { plane } = input;
	if (plane === null) return input.local();
	const state = cloudState(plane.cloudSnapshot());
	const route = placeRoute({ dataClass: input.dataClass, stores: TODAY[input.dataClass] }, { [plane.store]: state });
	if (route.stores[0] === plane.store) {
		try {
			const answer = await input.cloud();
			if (answer.ok) return answer.value;
		} catch (cause) {
			// A refused cloud statement (e.g. a guard false positive in the copy) is a cloud fault for placed reads: answer locally instead of surfacing a 500 (F-24). Direct readIndex callers still see the throw.
			if (!(cause instanceof Error && cause.name === "CloudWriteRefused")) throw cause;
		}
	} else if (state !== "ok") plane.revive();
	return input.local();
}
