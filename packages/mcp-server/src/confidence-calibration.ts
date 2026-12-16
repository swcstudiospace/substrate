/**
 * Confidence calibration (v1.18 phase 121, NF19). The source bandit (MF8) believes each (intent, source) arm succeeds with some
 * probability; every MF6 feedback verdict is an outcome against that belief. The Brier score of belief versus outcome says whether
 * the belief can be trusted: 0 is perfect, 0.25 is a constant 0.5 guess, above it is worse than not knowing.
 *
 * The tracker is in-process: it counts verdicts since boot and loses them on restart (the bandit's own counts persist; this is a
 * monitor, not a store). With no feedback a source reads `unknown`, never a zero score.
 */
export interface CalibrationReport {
	source: string;
	samples: number;
	/** Mean squared error of belief versus outcome; null with no samples. */
	brier: number | null;
	/** Mean belief and mean outcome; their gap is the bias. */
	meanBelief: number | null;
	meanOutcome: number | null;
	/** `well-calibrated` at Brier <= 0.15 with 30+ samples, `poor` above 0.25, `unknown` below 30 samples, else `fair`. */
	verdict: "unknown" | "well-calibrated" | "fair" | "poor";
}

export const CALIBRATION_MIN_SAMPLES = 30;

interface Acc {
	n: number;
	sq: number;
	belief: number;
	outcome: number;
}

export class CalibrationTracker {
	private readonly acc = new Map<string, Acc>();

	/** One verdict: `belief` in [0, 1] (the arm's mean before the verdict), `outcome` 1 for helpful/used, 0 for ignored/contradicted. Non-finite or out-of-range input is ignored. */
	observe(source: string, belief: number, outcome: 0 | 1): void {
		if (!Number.isFinite(belief) || belief < 0 || belief > 1) return;
		const a = this.acc.get(source) ?? { n: 0, sq: 0, belief: 0, outcome: 0 };
		a.n += 1;
		a.sq += (belief - outcome) ** 2;
		a.belief += belief;
		a.outcome += outcome;
		this.acc.set(source, a);
	}

	report(): CalibrationReport[] {
		return [...this.acc.entries()]
			.sort(([a], [b]) => (a < b ? -1 : 1))
			.map(([source, a]) => {
				const brier = a.sq / a.n;
				const verdict: CalibrationReport["verdict"] = a.n < CALIBRATION_MIN_SAMPLES ? "unknown" : brier <= 0.15 ? "well-calibrated" : brier > 0.25 ? "poor" : "fair";
				return { source, samples: a.n, brier, meanBelief: a.belief / a.n, meanOutcome: a.outcome / a.n, verdict };
			});
	}
}

/** The mean of a Beta arm: its belief that a recall from this source is a success. */
export const armBelief = (arm: { alpha: number; beta: number }): number => arm.alpha / (arm.alpha + arm.beta);
