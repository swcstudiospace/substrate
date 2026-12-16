/**
 * The spaced-reinforcement scheduler (v1.18 phase 121, NF20, extending MF26). Memory decays (`decayFactor`): a high-utility kind
 * decays slowly, but a memory that has been useful and is about to lose most of its rank is worth resurfacing before it does.
 * This module only DECIDES what is due; it never writes. The service returns the due list to a caller (a sleep round, a brief)
 * and the caller chooses what resurfacing means.
 *
 * Due when: utility is at least `minUtility`, the decay factor sits between `floor` and `dueBelow` (still worth saving, already
 * slipping), and the entry was not scheduled within `cooldownMs`. Order: lowest factor first (closest to the floor), then id.
 * Bounded by `limit` per round.
 */
import { decayFactor } from "./recall-decay.ts";

export interface ReinforceCandidate {
	id: string;
	kind: string;
	createdMs: number;
}

export interface ReinforceClass {
	halfLifeS: number;
	utility: number;
}

export interface ReinforceOptions {
	nowMs: number;
	classes: ReadonlyMap<string, ReinforceClass>;
	/** Entry id -> when it was last scheduled (ms); an entry inside the cooldown is skipped. */
	lastScheduledMs?: ReadonlyMap<string, number> | undefined;
	minUtility?: number | undefined;
	dueBelow?: number | undefined;
	floor?: number | undefined;
	cooldownMs?: number | undefined;
	limit?: number | undefined;
}

export interface DueReinforcement {
	id: string;
	kind: string;
	factor: number;
	utility: number;
}

export function dueReinforcements(candidates: readonly ReinforceCandidate[], options: ReinforceOptions): DueReinforcement[] {
	const minUtility = options.minUtility ?? 0.6;
	const dueBelow = options.dueBelow ?? 0.9;
	const floor = options.floor ?? 0.82;
	const cooldown = options.cooldownMs ?? 7 * 86_400_000;
	const due: DueReinforcement[] = [];
	for (const c of candidates) {
		const cls = options.classes.get(c.kind);
		if (cls === undefined || cls.utility < minUtility) continue;
		const last = options.lastScheduledMs?.get(c.id);
		if (last !== undefined && options.nowMs - last < cooldown) continue;
		const factor = decayFactor(options.nowMs - c.createdMs, cls.halfLifeS, cls.utility);
		if (factor <= dueBelow && factor >= floor) due.push({ id: c.id, kind: c.kind, factor, utility: cls.utility });
	}
	due.sort((a, b) => a.factor - b.factor || (a.id < b.id ? -1 : 1));
	return due.slice(0, Math.max(0, options.limit ?? 20));
}
