import { describe, expect, test } from "bun:test";
import { briefFanoutOf, type BankAnswer, type DerivedMemoryHit } from "./memory-recall.ts";
import type { RecallHit } from "./planes/hindsight.ts";
import {
	DECAY_HALF_LIFE_S,
	DECAY_READ_DEADLINE_MS,
	DECAY_REFRESH_MS,
	UTILITY_MIN_FACTOR,
	decayFactor,
	loadRecallDecayState,
	utilityOf,
	type DecayClass,
	type DecayPenalty,
	type RecallDecayRefresh,
	type RecallDecayRow,
	type RecallDecayStore,
} from "./recall-decay.ts";
import { MEMORY_KINDS, type MemoryKind } from "./types.ts";

const NOW_MS = Date.parse("2026-12-01T00:00:00.000Z");
const DAY_MS = 86_400_000;
/** Thirty days before `NOW_MS`: the created time the equal-age hits share. */
const CREATED = "2026-11-01T00:00:00.000Z";
/** The fixed seed grid every property below runs over. */
const SEEDS = Array.from({ length: 200 }, (_, index) => index + 1);

/** A deterministic generator over [0, 1): one seed always gives the same sequence. */
function seeded(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
		return state / 4_294_967_296;
	};
}

/** A penalty giving each listed kind the shared half-life and the listed utility; a kind not listed has no state. */
function penaltyOf(utilities: Partial<Record<MemoryKind, number>>): DecayPenalty {
	const classes = new Map<string, DecayClass>();
	for (const kind of MEMORY_KINDS) {
		const utility = utilities[kind];
		if (utility !== undefined) classes.set(kind, { halfLifeS: DECAY_HALF_LIFE_S, utility });
	}
	return { classes };
}

/** A hit carrying the metadata the retain writes: its `kind` and its `created` time. */
function hitOf(id: string, score: number, metadata: Record<string, unknown>): RecallHit {
	return { id, text: `text of ${id}`, tags: [], metadata, score };
}

/** One bank's answer holding the given hits. */
function answersOf(hits: readonly RecallHit[]): BankAnswer[] {
	return [{ bank: "sub-cursor", hits: [...hits] }];
}

function scoreOf(hits: readonly DerivedMemoryHit[], id: string): number | undefined {
	return hits.find((hit) => hit.id === id)?.score;
}

function idsOf(hits: readonly DerivedMemoryHit[]): string[] {
	return hits.map((hit) => hit.id);
}

describe("MF26 decay factor", () => {
	test("at equal age, a higher-utility item keeps a strictly higher factor, across the seed grid", () => {
		for (const seed of SEEDS) {
			const next = seeded(seed);
			const ageMs = next() * 3 * DECAY_HALF_LIFE_S * 1000;
			const lowPositive = Math.floor(next() * 20);
			const highPositive = lowPositive + 1 + Math.floor(next() * (40 - lowPositive));
			const low = decayFactor(ageMs, DECAY_HALF_LIFE_S, utilityOf(lowPositive, 40));
			const high = decayFactor(ageMs, DECAY_HALF_LIFE_S, utilityOf(highPositive, 40));
			expect(high).toBeGreaterThan(low);
		}
	});

	test("the factor stays in (0, 1], never reaches zero, and never rises as the item ages", () => {
		for (const seed of SEEDS) {
			const next = seeded(seed);
			const utility = utilityOf(Math.floor(next() * 41), 40);
			const younger = next() * 10 * DECAY_HALF_LIFE_S * 1000;
			const older = younger + next() * 10 * DECAY_HALF_LIFE_S * 1000;
			const youngerFactor = decayFactor(younger, DECAY_HALF_LIFE_S, utility);
			const olderFactor = decayFactor(older, DECAY_HALF_LIFE_S, utility);
			expect(youngerFactor).toBeGreaterThan(0);
			expect(youngerFactor).toBeLessThanOrEqual(1);
			expect(olderFactor).toBeGreaterThan(0);
			expect(olderFactor).toBeLessThanOrEqual(youngerFactor);
		}
	});
});

describe("MF26 ranking by kind and created time", () => {
	test("two equal-relevance hits of one created time: the higher-utility kind ranks first, whatever the input order", () => {
		const penalty = penaltyOf({ decision: utilityOf(40, 40), handoff: utilityOf(2, 40) });
		const handoff = hitOf("handoff-hit", 0.6, { kind: "handoff", created: CREATED });
		const decision = hitOf("decision-hit", 0.6, { kind: "decision", created: CREATED });
		const handoffFirst = briefFanoutOf(answersOf([handoff, decision]), { nowMs: NOW_MS, decay: penalty }).hits;
		const decisionFirst = briefFanoutOf(answersOf([decision, handoff]), { nowMs: NOW_MS, decay: penalty }).hits;
		expect(idsOf(handoffFirst)).toEqual(["decision-hit", "handoff-hit"]);
		expect(idsOf(decisionFirst)).toEqual(["decision-hit", "handoff-hit"]);
		expect(handoffFirst).toHaveLength(2);
	});

	test("across the seed grid, the higher-utility kind ranks above the lower-utility kind at equal relevance and created time", () => {
		const pairs: ReadonlyArray<readonly [MemoryKind, MemoryKind]> = [
			["decision", "handoff"],
			["fact", "todo"],
			["warning", "decision"],
		];
		for (const seed of SEEDS) {
			const next = seeded(seed);
			for (const [high, low] of pairs) {
				const relevance = 0.2 + next() * 0.6;
				const lowPositive = Math.floor(next() * 20);
				const highPositive = lowPositive + 1 + Math.floor(next() * (40 - lowPositive));
				const utilities: Partial<Record<MemoryKind, number>> = {};
				utilities[high] = utilityOf(highPositive, 40);
				utilities[low] = utilityOf(lowPositive, 40);
				const penalty = penaltyOf(utilities);
				const lowHit = hitOf("low-hit", relevance, { kind: low, created: CREATED });
				const highHit = hitOf("high-hit", relevance, { kind: high, created: CREATED });
				const ranked = briefFanoutOf(answersOf([lowHit, highHit]), { nowMs: NOW_MS, decay: penalty }).hits;
				expect(idsOf(ranked)).toEqual(["high-hit", "low-hit"]);
			}
		}
	});

	test("the age is each hit's own created time: of one kind, the older hit is penalised more and ranks below", () => {
		const penalty = penaltyOf({ fact: utilityOf(20, 40) });
		const older = hitOf("older", 0.7, { kind: "fact", created: "2026-09-01T00:00:00.000Z" });
		const newer = hitOf("newer", 0.7, { kind: "fact", created: "2026-11-30T00:00:00.000Z" });
		const ranked = briefFanoutOf(answersOf([older, newer]), { nowMs: NOW_MS, decay: penalty }).hits;
		expect(idsOf(ranked)).toEqual(["newer", "older"]);
	});

	test("a hit whose kind has no state keeps its score exactly", () => {
		const penalty = penaltyOf({ decision: utilityOf(40, 40) });
		const plain = briefFanoutOf(answersOf([hitOf("todo-hit", 0.5, { kind: "todo", created: CREATED })]), { nowMs: NOW_MS });
		const decayed = briefFanoutOf(answersOf([hitOf("todo-hit", 0.5, { kind: "todo", created: CREATED })]), { nowMs: NOW_MS, decay: penalty });
		expect(JSON.stringify(decayed)).toBe(JSON.stringify(plain));
	});

	test("a hit with no created time, or an unparseable one, keeps its score exactly", () => {
		const penalty = penaltyOf({ fact: utilityOf(2, 40) });
		const undated = hitOf("undated", 0.5, { kind: "fact" });
		const garbled = hitOf("garbled", 0.5, { kind: "fact", created: "not a date" });
		const plain = briefFanoutOf(answersOf([undated, garbled]), { nowMs: NOW_MS });
		const decayed = briefFanoutOf(answersOf([undated, garbled]), { nowMs: NOW_MS, decay: penalty });
		expect(JSON.stringify(decayed)).toBe(JSON.stringify(plain));
	});

	test("a created time after now counts as age zero: the factor is the utility floor", () => {
		const utility = utilityOf(40, 40);
		const penalty = penaltyOf({ fact: utility });
		const future = hitOf("future", 0.5, { kind: "fact", created: "2027-01-01T00:00:00.000Z" });
		const scored = scoreOf(briefFanoutOf(answersOf([future]), { nowMs: NOW_MS, decay: penalty }).hits, "future");
		const floor = 1 - (1 - UTILITY_MIN_FACTOR) * (1 - utility);
		expect(scored).toBeCloseTo(0.5 * floor, 12);
	});

	test("the penalty never removes a hit: the count is unchanged, and an empty state ranks byte-identically", () => {
		const hits = [
			hitOf("a", 0.9, { kind: "handoff", created: "2026-01-01T00:00:00.000Z" }),
			hitOf("b", 0.5, { kind: "decision", created: CREATED }),
			hitOf("c", 0.4, { kind: "todo" }),
		];
		const plain = briefFanoutOf(answersOf(hits), { nowMs: NOW_MS });
		const empty = briefFanoutOf(answersOf(hits), { nowMs: NOW_MS, decay: { classes: new Map() } });
		expect(JSON.stringify(empty)).toBe(JSON.stringify(plain));
		const decayed = briefFanoutOf(answersOf(hits), { nowMs: NOW_MS, decay: penaltyOf({ handoff: utilityOf(2, 40), decision: utilityOf(40, 40), todo: utilityOf(0, 40) }) });
		expect(decayed.hits).toHaveLength(plain.hits.length);
	});
});

interface FakeStore extends RecallDecayStore {
	readonly refreshes: RecallDecayRefresh[];
}

/** A store whose read and refresh run the given functions; every refresh it receives is recorded. */
function storeOf(read: () => Promise<RecallDecayRow[]>, refresh: () => Promise<void> = async () => undefined): FakeStore {
	const refreshes: RecallDecayRefresh[] = [];
	return {
		refreshes,
		readRecallDecayRows: read,
		refreshRecallDecayState: (write) => {
			refreshes.push(write);
			return refresh();
		},
	};
}

const FRESH_ROWS: RecallDecayRow[] = MEMORY_KINDS.map((memoryClass) => ({
	memoryClass,
	halfLifeS: DECAY_HALF_LIFE_S,
	utilitySum: 40,
	sampleCount: 40,
	refreshedMs: NOW_MS - 1000,
}));

const STALE_ROWS: RecallDecayRow[] = FRESH_ROWS.map((row) => ({ ...row, refreshedMs: NOW_MS - DECAY_REFRESH_MS - 1 }));

/** Lets every queued microtask run: the background refresh starts within a few of them. */
async function flush(): Promise<void> {
	for (let tick = 0; tick < 10; tick++) await Promise.resolve();
}

describe("MF26 decay state read (fail open)", () => {
	test("a failed read applies no penalty", async () => {
		const store = storeOf(() => Promise.reject(new Error("plane down")));
		expect(await loadRecallDecayState(store, NOW_MS)).toBeNull();
	});

	// The deadline is a platform timer inside the loader, so this one test runs against the real clock.
	test("a read that runs past its deadline applies no penalty", async () => {
		const never = Promise.withResolvers<RecallDecayRow[]>();
		const store = storeOf(() => never.promise);
		const started = performance.now();
		expect(await loadRecallDecayState(store, NOW_MS)).toBeNull();
		expect(performance.now() - started).toBeLessThan(DECAY_READ_DEADLINE_MS + 750);
	});

	test("fresh rows give each kind its half-life and utility, and start no refresh", async () => {
		const store = storeOf(async () => FRESH_ROWS);
		const classes = await loadRecallDecayState(store, NOW_MS);
		expect(classes?.get("fact")).toEqual({ halfLifeS: DECAY_HALF_LIFE_S, utility: utilityOf(40, 40) });
		await flush();
		expect(store.refreshes).toEqual([]);
	});

	test("a stale state is served as read and refreshed in the background, for every kind", async () => {
		const store = storeOf(async () => STALE_ROWS);
		const classes = await loadRecallDecayState(store, NOW_MS);
		expect(classes?.size).toBe(MEMORY_KINDS.length);
		await flush();
		expect(store.refreshes).toHaveLength(1);
		expect(store.refreshes[0]?.atMs).toBe(NOW_MS);
		expect(store.refreshes[0]?.classes.map((cls) => cls.memoryClass).sort()).toEqual([...MEMORY_KINDS].sort());
		expect(store.refreshes[0]?.positiveOutcomes).toEqual(["helpful", "used"]);
	});

	test("a stale state is refreshed once while a refresh is in flight", async () => {
		const release = Promise.withResolvers<void>();
		const store = storeOf(
			async () => STALE_ROWS,
			() => release.promise,
		);
		await loadRecallDecayState(store, NOW_MS);
		await loadRecallDecayState(store, NOW_MS);
		await flush();
		expect(store.refreshes).toHaveLength(1);
		release.resolve();
	});

	test("a failed refresh does not fail the read", async () => {
		const store = storeOf(
			async () => STALE_ROWS,
			async () => {
				throw new Error("write failed");
			},
		);
		const classes = await loadRecallDecayState(store, NOW_MS);
		expect(classes?.get("warning")?.utility).toBeCloseTo(utilityOf(40, 40), 12);
	});
});
