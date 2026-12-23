/**
 * One period's event manifest as each store holds it, and the two report-only judgements over them (v1.19 phase 132):
 * the content-hash verifier (XFD-31) and the triple-check (XFD-36). Pure: the readers are `consistency-live.ts`.
 *
 * The data shape first: every store that holds ledger events answers the same {@link ManifestRead}, rows of
 * `{ id, ts, hash }`. The hash is the ledger's own event hash, copied verbatim into every mirror, so equality of
 * hashes is equality of content. A store that returns whole events also answers `recomputed`, the hash its body gives
 * now; that is what tells a damaged body from a damaged copy, and what lets the ledger itself be found at fault.
 *
 * What leaves this module is counts and hashes only: no event id, summary, payload, URL or error text.
 */
import { stampState } from "./clock-skew.ts";

export const MANIFEST_STORES = ["greptime", "timescale", "databend", "iceberg"] as const;
export type ManifestStore = (typeof MANIFEST_STORES)[number];

export interface ManifestRow {
	id: string;
	tsMs: number;
	/** The stored hash; empty when the mirror predates its hash column. */
	hash: string;
	/** The hash the stored body gives now. Absent when the store does not return whole events. */
	recomputed?: string;
}

export type ManifestRead =
	| {
			state: "read";
			rows: readonly ManifestRow[];
			/** The read stopped at its cap: rows it does not show are not judged missing. */
			truncated: boolean;
			/** Chain breaks the store's own chain view reports for the period (Databend's `wh_v_ledger_chain`); null when it has none or it was not read. */
			viewBreaks?: number | null;
	  }
	/** Nothing is configured or built for this store. `reason` is a fixed phrase. */
	| { state: "off"; reason: string }
	| { state: "failed"; reason: string };

export type ManifestReads = Record<ManifestStore, ManifestRead>;

/** Hashes one store's verdict names. Its counts are always exact. */
export const MANIFEST_HASHES_MAX = 20;
const HEX64 = /^[0-9a-f]{64}$/;

export type StoreVerdictState = "match" | "mismatch" | "incomplete" | "failed" | "off";

export interface StoreVerdict {
	store: ManifestStore;
	verdict: StoreVerdictState;
	/** True for the store the others were compared with. */
	reference: boolean;
	/** Distinct events held. */
	rows: number;
	/** Reference events this store was judged on. */
	compared: number;
	mismatches: { total: number; missing: number; extra: number; differing: number; damaged: number; conflicting: number };
	/** Rows with no stored hash, and reference rows too damaged to judge this store by. Either makes the verdict incomplete at best. */
	unjudged: number;
	/** Rows stamped beyond the clock-skew threshold ahead of the read (XFD-37). */
	degradedSkew: number;
	/** The mismatching hashes, sorted, at most {@link MANIFEST_HASHES_MAX}. For a missing event it is the reference's hash. */
	hashes: string[];
	reason: string | null;
}

export interface ManifestReport {
	period: string;
	reference: ManifestStore | null;
	stores: StoreVerdict[];
	mismatches: number;
	/** Every configured store was read whole, at least two were compared, and nothing differed. */
	clean: boolean;
}

interface Held {
	byId: Map<string, ManifestRow>;
	/** Ids stored more than once under different hashes. */
	conflicting: ManifestRow[];
}

function hold(rows: readonly ManifestRow[]): Held {
	const byId = new Map<string, ManifestRow>();
	const conflicting: ManifestRow[] = [];
	for (const row of rows) {
		const prior = byId.get(row.id);
		if (prior === undefined) byId.set(row.id, row);
		else if (prior.hash !== row.hash) conflicting.push(row);
	}
	return { byId, conflicting };
}

const damaged = (row: ManifestRow): boolean => row.recomputed !== undefined && row.recomputed !== row.hash;

/** The authority the others are held to: the ledger, else its mirror when the ledger was not read. */
function referenceOf(reads: ManifestReads): ManifestStore | null {
	return (["greptime", "timescale"] as const).find((store) => reads[store].state === "read") ?? null;
}

function judge(store: ManifestStore, read: ManifestRead, reference: { store: ManifestStore; held: Held; truncated: boolean } | null, nowMs: number): StoreVerdict {
	const isReference = reference?.store === store;
	const base: StoreVerdict = {
		store,
		verdict: "incomplete",
		reference: isReference,
		rows: 0,
		compared: 0,
		mismatches: { total: 0, missing: 0, extra: 0, differing: 0, damaged: 0, conflicting: 0 },
		unjudged: 0,
		degradedSkew: 0,
		hashes: [],
		reason: null,
	};
	if (read.state !== "read") return { ...base, verdict: read.state, reason: read.reason };
	const held = isReference ? reference.held : hold(read.rows);
	const counts = { missing: 0, extra: 0, differing: 0, damaged: 0, conflicting: held.conflicting.length };
	const hashes = new Set(held.conflicting.map((row) => row.hash));
	let unjudged = 0;
	let degradedSkew = 0;
	for (const row of held.byId.values()) {
		if (stampState(row.tsMs, nowMs) === "degraded-skew") degradedSkew += 1;
		if (row.hash === "") unjudged += 1;
		else if (damaged(row)) {
			counts.damaged += 1;
			hashes.add(row.hash);
		}
	}
	let compared = 0;
	if (reference !== null && !isReference) {
		for (const [id, expected] of reference.held.byId) {
			// A reference row that cannot vouch for itself judges nobody.
			if (damaged(expected) || expected.hash === "") {
				unjudged += 1;
				continue;
			}
			const row = held.byId.get(id);
			if (row === undefined) {
				if (read.truncated) continue;
				compared += 1;
				counts.missing += 1;
				hashes.add(expected.hash);
				continue;
			}
			if (row.hash === "") continue;
			compared += 1;
			// Damaged already counts this row above: one bad row, one category.
			if (!damaged(row) && row.hash !== expected.hash) {
				counts.differing += 1;
				hashes.add(row.hash);
			}
		}
		if (!reference.truncated) {
			for (const [id, row] of held.byId) {
				// A damaged extra row is still extra: skipping it left divergence visible only in the damaged count.
				if (reference.held.byId.has(id)) continue;
				counts.extra += 1;
				hashes.add(row.hash);
			}
		}
	}
	const total = counts.missing + counts.extra + counts.differing + counts.damaged + counts.conflicting;
	const incomplete = read.truncated || unjudged > 0 || reference === null || reference.truncated;
	return {
		...base,
		verdict: total > 0 ? "mismatch" : incomplete ? "incomplete" : "match",
		rows: held.byId.size,
		compared,
		mismatches: { total, ...counts },
		unjudged,
		degradedSkew,
		// A corrupted hash column could hold anything, so only a well-formed hash is ever printed.
		hashes: [...hashes].filter((hash) => HEX64.test(hash)).sort().slice(0, MANIFEST_HASHES_MAX),
		reason: reference === null ? "no authoritative store was read" : read.truncated ? "read truncated" : null,
	};
}

/** XFD-31: every store's verdict against the ledger for one period. */
export function verifyManifests(period: string, reads: ManifestReads, nowMs: number): ManifestReport {
	const store = referenceOf(reads);
	const read = store === null ? null : reads[store];
	const reference = store !== null && read?.state === "read" ? { store, held: hold(read.rows), truncated: read.truncated } : null;
	const stores = MANIFEST_STORES.map((name) => judge(name, reads[name], reference, nowMs));
	const judged = stores.filter((row) => row.verdict !== "off");
	return {
		period,
		reference: store,
		stores,
		mismatches: stores.reduce((sum, row) => sum + row.mismatches.total, 0),
		clean: judged.length >= 2 && judged.every((row) => row.verdict === "match"),
	};
}

// ---------------------------------------------------------------------------
// XFD-36: the triple-check
// ---------------------------------------------------------------------------

export const TRIPLE_LEGS = ["ledger", "databend", "iceberg"] as const;
export type TripleLeg = (typeof TRIPLE_LEGS)[number];
const LEG_STORE: Record<TripleLeg, ManifestStore> = { ledger: "greptime", databend: "databend", iceberg: "iceberg" };

export interface LegSummary {
	leg: TripleLeg;
	state: ManifestRead["state"];
	count: number | null;
	/** The hash of the period's newest event in `(ts, id)` order: the head the archive manifest records (`chainHeadOf`). */
	head: string | null;
	/** Events whose stored body no longer gives their hash, or null where the leg does not return bodies. */
	damaged: number | null;
	/** Rows whose id is held again under a different hash; 0 when none conflict. */
	conflicting: number | null;
	/** Breaks the leg's own chain view reports, or null where it has none. */
	viewBreaks: number | null;
	reason: string | null;
}

export type DivergedOn = "count" | "head" | "chain" | "damaged" | "conflicting";

export interface TripleReport {
	period: string;
	legs: LegSummary[];
	/** The legs at fault and on what. Named even when a third leg could not be read. */
	diverging: Array<{ leg: TripleLeg; on: DivergedOn[] }>;
	/** `agree` needs all three legs. `partial`: the legs that were read agree. `unavailable`: fewer than two were read whole. */
	verdict: "agree" | "diverged" | "partial" | "unavailable";
}

function summarize(leg: TripleLeg, read: ManifestRead): { summary: LegSummary; rawHead: string | null } {
	if (read.state !== "read") return { summary: { leg, state: read.state, count: null, head: null, damaged: null, conflicting: null, viewBreaks: null, reason: read.reason }, rawHead: null };
	const ids = new Set<string>();
	// Head is chosen deterministically over every row at the maximum (ts, id): non-damaged rows first, then the
	// lexicographically largest hash, so input order and conflicting duplicates cannot pick the head by accident.
	let candidates: ManifestRow[] = [];
	for (const row of read.rows) {
		ids.add(row.id);
		const best = candidates[0];
		if (best === undefined || row.tsMs > best.tsMs || (row.tsMs === best.tsMs && row.id > best.id)) candidates = [row];
		else if (best.tsMs === row.tsMs && best.id === row.id) candidates.push(row);
	}
	const usable = candidates.filter((row) => !damaged(row));
	const head = (usable.length > 0 ? usable : candidates).reduce<ManifestRow | null>((bestRow, row) => (bestRow === null || row.hash > bestRow.hash ? row : bestRow), null);
	const whole = read.rows.some((row) => row.recomputed !== undefined);
	return {
		summary: {
			leg,
			state: "read",
			count: ids.size,
			// The public head stays the fixed placeholder for a non-hex64 hash; comparisons use rawHead evidence below so different malformed hashes do not agree.
			head: head === null ? null : HEX64.test(head.hash) ? head.hash : "malformed",
			damaged: whole ? read.rows.filter(damaged).length : null,
			conflicting: hold(read.rows).conflicting.length,
			viewBreaks: read.viewBreaks ?? null,
			reason: read.truncated ? "read truncated" : null,
		},
		rawHead: head?.hash ?? null,
	};
}

/**
 * XFD-36: the three chain heads and counts. When two legs agree and one does not, the odd one is named, the ledger
 * included. With no majority the ledger is the authority, so the legs that differ from it are named.
 */
export function tripleCheck(period: string, reads: ManifestReads): TripleReport {
	const summarized = TRIPLE_LEGS.map((leg) => summarize(leg, reads[LEG_STORE[leg]]));
	const legs = summarized.map(({ summary }) => summary);
	const usable = summarized.filter(({ summary }) => summary.state === "read" && summary.reason === null);
	const same = (a: (typeof summarized)[number], b: (typeof summarized)[number]): boolean => a.summary.count === b.summary.count && a.rawHead === b.rawHead;
	const on = new Map<TripleLeg, Set<DivergedOn>>();
	const blame = (leg: TripleLeg, field: DivergedOn): void => {
		on.set(leg, (on.get(leg) ?? new Set<DivergedOn>()).add(field));
	};
	const ledger = usable.find(({ summary }) => summary.leg === "ledger");
	if (usable.length >= 2) {
		const agreeing = usable.find((item) => usable.some((other) => other !== item && same(item, other)));
		// With two legs disagreeing and no ledger to hold them to, neither can be blamed over the other: both are named.
		const truth = agreeing ?? ledger;
		for (const item of usable) {
			const leg = item.summary;
			if (truth !== undefined) {
				if (leg.count !== truth.summary.count) blame(leg.leg, "count");
				if (item.rawHead !== truth.rawHead) blame(leg.leg, "head");
			} else {
				if (usable.some((other) => other !== item && other.summary.count !== leg.count)) blame(leg.leg, "count");
				if (usable.some((other) => other !== item && other.rawHead !== item.rawHead)) blame(leg.leg, "head");
			}
		}
	}
	for (const { summary: leg } of usable) {
		if ((leg.conflicting ?? 0) > 0) blame(leg.leg, "conflicting");
		if ((leg.damaged ?? 0) > 0) blame(leg.leg, "damaged");
		if ((leg.viewBreaks ?? 0) > 0) blame(leg.leg, "chain");
	}
	const diverging = TRIPLE_LEGS.flatMap((leg) => (on.has(leg) ? [{ leg, on: [...(on.get(leg) ?? [])].sort() }] : []));
	return {
		period,
		legs,
		diverging,
		verdict: diverging.length > 0 ? "diverged" : usable.length < 2 ? "unavailable" : usable.length === TRIPLE_LEGS.length ? "agree" : "partial",
	};
}
