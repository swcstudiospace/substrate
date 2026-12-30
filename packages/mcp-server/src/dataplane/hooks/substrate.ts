/** CF-SUBSTRATE-01, 02 and 12 on the service's own paths. */
import { randomUUID } from "node:crypto";
import { within } from "../../fabric/gather.ts";
import type { EventInput } from "../../types.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { composeWithCompleteness, type MissingReason } from "../features/substrate/completeness.ts";
import { comparisonSession, effectiveEnforcement } from "../features/substrate/flags.ts";

export type Mode = "off" | "shadow" | "enforce";

/**
 * The mode an enforcement point applies for `flag`: enforce while a recorded promotion stands, shadow once one was
 * reverted, otherwise the configured value, also when the promotion records cannot be read.
 */
export async function enforcedMode(engine: FeatureEngine | null, flag: string, configured: Mode): Promise<Mode> {
	if (engine === null || configured === "off" || !engine.runs("substrate")) return configured;
	try {
		const features = engine.features();
		if ((await effectiveEnforcement(features, flag)) === "enforce") return "enforce";
		const reverted = await features.list("CF-SUBSTRATE-02", { keyPrefix: `${flag}|`, state: "REVERTED", limit: 1 });
		return reverted.length > 0 ? "shadow" : configured;
	} catch {
		return configured;
	}
}

interface Tally {
	comparisons: number;
	mismatches: number;
	errors: number;
	samples: string[];
	sentAt: number;
}

const FLUSH_MS = 60_000;
const FLUSH_COUNT = 500;

/** Counts the decisions compared under each flag, in shadow or enforce, and reports them as `substrate.flag.comparison`, at most once a minute per flag. */
export class ShadowComparisons {
	private readonly tallies = new Map<string, Tally>();

	constructor(private readonly emit: (event: EventInput) => Promise<unknown>) {}

	note(flag: string, outcome: { mismatch?: boolean; error?: boolean; sample?: string }): void {
		let tally = this.tallies.get(flag);
		if (tally === undefined) {
			tally = { comparisons: 0, mismatches: 0, errors: 0, samples: [], sentAt: 0 };
			this.tallies.set(flag, tally);
		}
		tally.comparisons += 1;
		if (outcome.mismatch === true) tally.mismatches += 1;
		if (outcome.error === true) tally.errors += 1;
		if (outcome.sample !== undefined && (outcome.mismatch === true || outcome.error === true) && tally.samples.length < 5) tally.samples.push(outcome.sample.slice(0, 200));
		if (tally.comparisons >= FLUSH_COUNT || Date.now() - tally.sentAt >= FLUSH_MS) void this.send(flag, tally);
	}

	/** Reports everything still counted. */
	async flush(): Promise<void> {
		await Promise.all([...this.tallies].map(([flag, tally]) => (tally.comparisons > 0 ? this.send(flag, tally) : undefined)));
	}

	private async send(flag: string, tally: Tally): Promise<void> {
		const { comparisons, mismatches, errors, samples } = tally;
		Object.assign(tally, { comparisons: 0, mismatches: 0, errors: 0, samples: [], sentAt: Date.now() });
		await this.emit({
			surface: "substrate",
			kind: "note",
			action: "substrate.flag.comparison",
			session_id: comparisonSession(flag),
			summary: `shadow comparisons of ${flag}: ${mismatches} of ${comparisons} differ`,
			payload: { action: "substrate.flag.comparison", flag, comparisons, mismatches, errors, samples },
		}).catch(() => undefined);
	}
}

/** Reports each non-SQL dataset this process writes, once, as `substrate.authority.write`. */
export class AuthorityWriters {
	private readonly seen = new Set<string>();

	constructor(private readonly emit: (event: EventInput) => Promise<{ stored: boolean }>) {}

	note(dataset: "events" | "hindsight_banks" | "anda_nexus" | "delta_rooms"): void {
		if (this.seen.has(dataset)) return;
		this.seen.add(dataset);
		void this.emit({ surface: "substrate", kind: "note", action: "substrate.authority.write", summary: `the server writes ${dataset}`, payload: { action: "substrate.authority.write", dataset, writer: "substrate" } }).then(
			(result) => {
				if (!result.stored) this.seen.delete(dataset);
			},
			() => this.seen.delete(dataset),
		);
	}
}

export interface Completeness {
	readonly state: "COMPLETE" | "PARTIAL";
	readonly missingPlanes: readonly { readonly plane: string; readonly reason: MissingReason }[];
}

/** The declaration of which planes a brief lacks: `failed` names the sources that did not answer. */
export async function briefCompleteness(engine: FeatureEngine, failed: readonly string[]): Promise<Completeness> {
	const planes = [...new Set(["index", "ledger", ...failed])];
	const sources = planes.map((plane) => ({ plane, read: failed.includes(plane) ? () => Promise.reject(new Error("unavailable")) : () => Promise.resolve(true) }));
	const composed = await within(() => composeWithCompleteness(engine.features(), randomUUID(), sources, 1000), 500);
	if (composed.ok) return { state: composed.value.state, missingPlanes: composed.value.missingPlanes };
	return { state: failed.length === 0 ? "COMPLETE" : "PARTIAL", missingPlanes: failed.map((plane) => ({ plane, reason: "down" })) };
}
