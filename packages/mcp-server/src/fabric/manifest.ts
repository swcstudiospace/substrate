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
import { createHash } from "node:crypto";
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
	// One divergent row is one mismatch however many categories it falls in (a damaged extra row
	// is both damaged and extra): the total counts distinct divergent ids, the categories may overlap.
	const divergent = new Set<string>(held.conflicting.map((row) => row.id));
	let unjudged = 0;
	let degradedSkew = 0;
	for (const row of held.byId.values()) {
		if (stampState(row.tsMs, nowMs) === "degraded-skew") degradedSkew += 1;
		if (row.hash === "") unjudged += 1;
		else if (damaged(row)) {
			counts.damaged += 1;
			hashes.add(row.hash);
			divergent.add(row.id);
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
				divergent.add(id);
				continue;
			}
			if (row.hash === "") continue;
			compared += 1;
			if (row.hash !== expected.hash) {
				counts.differing += 1;
				hashes.add(row.hash);
				divergent.add(id);
			}
		}
		if (!reference.truncated) {
			for (const [id, row] of held.byId) {
				if (reference.held.byId.has(id)) continue;
				counts.extra += 1;
				hashes.add(row.hash);
				divergent.add(id);
			}
		}
	}
	const total = divergent.size;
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
	/** Breaks the leg's own chain view reports, or null where it has none. */
	viewBreaks: number | null;
	reason: string | null;
}

export type DivergedOn = "count" | "head" | "chain" | "damaged";

export interface TripleReport {
	period: string;
	legs: LegSummary[];
	/** The legs at fault and on what. Named even when a third leg could not be read. */
	diverging: Array<{ leg: TripleLeg; on: DivergedOn[] }>;
	/** `agree` needs all three legs. `partial`: the legs that were read agree. `unavailable`: fewer than two were read whole. */
	verdict: "agree" | "diverged" | "partial" | "unavailable";
}

function summarize(leg: TripleLeg, read: ManifestRead): LegSummary {
	if (read.state !== "read") return { leg, state: read.state, count: null, head: null, damaged: null, viewBreaks: null, reason: read.reason };
	let head: ManifestRow | null = null;
	const ids = new Set<string>();
	for (const row of read.rows) {
		ids.add(row.id);
		if (head === null || row.tsMs > head.tsMs || (row.tsMs === head.tsMs && row.id > head.id)) head = row;
	}
	const whole = read.rows.some((row) => row.recomputed !== undefined);
	return {
		leg,
		state: "read",
		count: ids.size,
		head: head === null ? null : HEX64.test(head.hash) ? head.hash : `malformed-${createHash("sha256").update(head.hash).digest("hex")}`,
		damaged: whole ? new Set(read.rows.filter(damaged).map((row) => row.id)).size : null,
		viewBreaks: read.viewBreaks ?? null,
		reason: read.truncated ? "read truncated" : null,
	};
}

/**
 * XFD-36: the three chain heads and counts. When two legs agree and one does not, the odd one is named, the ledger
 * included. With no majority the ledger is the authority, so the legs that differ from it are named.
 */
export function tripleCheck(period: string, reads: ManifestReads): TripleReport {
	const legs = TRIPLE_LEGS.map((leg) => summarize(leg, reads[LEG_STORE[leg]]));
	const usable = legs.filter((leg) => leg.state === "read" && leg.reason === null);
	const same = (a: LegSummary, b: LegSummary): boolean => a.count === b.count && a.head === b.head;
	const on = new Map<TripleLeg, Set<DivergedOn>>();
	const blame = (leg: TripleLeg, field: DivergedOn): void => {
		on.set(leg, (on.get(leg) ?? new Set<DivergedOn>()).add(field));
	};
	const ledger = usable.find((leg) => leg.leg === "ledger");
	if (usable.length >= 2) {
		const agreeing = usable.find((leg) => usable.some((other) => other !== leg && same(leg, other)));
		// With two legs disagreeing and no ledger to hold them to, neither can be blamed over the other: both are named,
		// but only on the fields where they actually differ from each other.
		const truth = agreeing ?? ledger;
		if (truth !== undefined) {
			for (const leg of usable) {
				if (leg.count !== truth.count) blame(leg.leg, "count");
				if (leg.head !== truth.head) blame(leg.leg, "head");
			}
		} else {
			for (const [index, leg] of usable.entries()) {
				for (const other of usable.slice(index + 1)) {
					if (leg.count !== other.count) {
						blame(leg.leg, "count");
						blame(other.leg, "count");
					}
					if (leg.head !== other.head) {
						blame(leg.leg, "head");
						blame(other.leg, "head");
					}
				}
			}
		}
	}
	for (const leg of usable) {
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
