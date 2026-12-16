/**
 * Embedding drift detection (v1.18 phase 122, NF24). Per bank, the centroid of the first `warmup` embedded vectors is the
 * baseline; each later batch moves a smoothed current centroid; the drift is `1 - cosine(baseline, current)`. A model swap, a
 * changed truncation rule or a shifted corpus all move it. A different vector size is drift outright (drift 1).
 *
 * One alert per drifting run: the detector alerts when drift rises above `threshold` and re-arms only after it falls below
 * `clearBelow` (hysteresis), so a bank hovering at the line does not page twice. Warm-up reports `warming`, never `ok`.
 */
import { cosine } from "./recall-enhance.ts";

export interface DriftOptions {
	/** Vectors observed before the baseline is frozen. Default 200. */
	warmup?: number | undefined;
	threshold?: number | undefined;
	clearBelow?: number | undefined;
	/** Weight of a new batch centroid in the smoothed current centroid. Default 0.3. */
	smoothing?: number | undefined;
}

export type DriftPhase = "warming" | "ok" | "drifting";

export interface DriftState {
	bank: string;
	phase: DriftPhase;
	/** `1 - cosine`, or null while warming. */
	drift: number | null;
	/** True exactly once per drifting run: on the observation that crossed the threshold. */
	alert: boolean;
	observed: number;
}

interface Bank {
	sum: number[];
	n: number;
	baseline: number[] | null;
	current: number[] | null;
	phase: DriftPhase;
}

const centroidOf = (vectors: readonly (readonly number[])[]): number[] => {
	const dim = vectors[0]?.length ?? 0;
	const sum = new Array<number>(dim).fill(0);
	for (const v of vectors) for (let i = 0; i < dim; i++) sum[i] = (sum[i] ?? 0) + (v[i] ?? 0);
	return sum.map((x) => x / vectors.length);
};

export class EmbeddingDriftDetector {
	private readonly banks = new Map<string, Bank>();
	private readonly warmup: number;
	private readonly threshold: number;
	private readonly clearBelow: number;
	private readonly smoothing: number;

	constructor(options: DriftOptions = {}) {
		this.warmup = Math.max(1, options.warmup ?? 200);
		this.threshold = options.threshold ?? 0.15;
		this.clearBelow = options.clearBelow ?? this.threshold * 0.7;
		this.smoothing = options.smoothing ?? 0.3;
	}

	/** One batch of vectors for a bank. An empty batch changes nothing. */
	observe(bank: string, vectors: readonly (readonly number[])[]): DriftState {
		const b = this.banks.get(bank) ?? { sum: [], n: 0, baseline: null, current: null, phase: "warming" as DriftPhase };
		this.banks.set(bank, b);
		if (vectors.length === 0) return this.stateOf(bank, b, false);
		const batch = centroidOf(vectors);
		if (b.baseline === null) {
			if (b.sum.length === 0) b.sum = new Array<number>(batch.length).fill(0);
			if (batch.length === b.sum.length) {
				for (let i = 0; i < batch.length; i++) b.sum[i] = (b.sum[i] ?? 0) + (batch[i] ?? 0) * vectors.length;
				b.n += vectors.length;
			}
			if (b.n >= this.warmup) {
				b.baseline = b.sum.map((x) => x / b.n);
				b.current = [...b.baseline];
				b.phase = "ok";
			}
			return this.stateOf(bank, b, false);
		}
		let drift: number;
		if (batch.length !== b.baseline.length) {
			drift = 1;
		} else {
			const cur = b.current ?? b.baseline;
			b.current = cur.map((x, i) => x * (1 - this.smoothing) + (batch[i] ?? 0) * this.smoothing);
			drift = 1 - cosine(b.baseline, b.current);
		}
		let alert = false;
		if (b.phase !== "drifting" && drift > this.threshold) {
			b.phase = "drifting";
			alert = true;
		} else if (b.phase === "drifting" && drift < this.clearBelow) {
			b.phase = "ok";
		} else if (b.phase === "warming") {
			b.phase = "ok";
		}
		b.n += vectors.length;
		return { bank, phase: b.phase, drift, alert, observed: b.n };
	}

	private stateOf(bank: string, b: Bank, alert: boolean): DriftState {
		const phase: DriftPhase = b.baseline === null ? "warming" : b.phase;
		return { bank, phase, drift: b.baseline === null || b.current === null ? null : 1 - cosine(b.baseline, b.current), alert, observed: b.n };
	}

	states(): DriftState[] {
		return [...this.banks.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([bank, b]) => this.stateOf(bank, b, false));
	}
}
