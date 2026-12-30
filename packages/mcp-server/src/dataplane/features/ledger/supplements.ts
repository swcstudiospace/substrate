/**
 * CF-LEDGER-08 supplement roots for events that sort into an anchored hour, and CF-LEDGER-09 the hash links between
 * hourly checkpoints.
 */
import { domainDigestHex, HOUR_MS, hourIso, merkleProofHex, parseMemo } from "@substrate/ledger";
import { z } from "zod";
import type { HourLeaf } from "../../../greptime.ts";
import type { CheckpointLink, SupplementRoot } from "../../catalogue/ledger.ts";
import { action, creation, feature, type FeatureApi, type FeatureDeps, type FeatureModule, type FeatureRecord, query, type ServerContext } from "../../engine/types.ts";
import { budgetedRotation, deadline } from "../rotation.ts";
import { allRecords, anchoredHour, carry, leafRoot, type LedgerPorts, noInput, operatorRead, refusal, short, step, store, zHour } from "./common.ts";

/**
 * A record holds every member's id (about 39 bytes each) within the engine's 256 KiB cap, with room for supplements.
 * A larger hour is refused before its members are read: that read takes a minute and the record would be refused.
 */
const MAX_HOUR_LEAVES = 6_000;
const LOOKBACK_MS = 7 * 24 * HOUR_MS;
/** CF-LEDGER-08 sweep bounds: how many records one run creates and checks; each reads its hour's members once. */
export const SUPPLEMENT_CREATES_PER_RUN = 12;
export const SUPPLEMENT_CHECKS_PER_RUN = 24;
/** Of the checks, those spent each run on the newest anchored records: late events mostly land in recent hours. */
const SUPPLEMENT_NEWEST_CHECKS_PER_RUN = 12;
/** The most recently moved records read to find how far hours were picked up; an older answer only widens the read. */
const RECENT_RECORDS = 20;
/** Read instead by a run that remembers no record yet, so one read says which hours of the lookback have one. */
const COLD_RECORDS = 500;
/**
 * Reading an hour's members costs seconds to a minute, so a run also stops by the clock: no item starts after
 * RUN_BUDGET_MS, which leaves the rest of the engine's 60 s slot to the last one. Within it: creations, newest checks,
 * all checks.
 */
const RUN_BUDGET_MS = 35_000;
const CREATE_BUDGET_MS = 15_000;
const NEWEST_BUDGET_MS = 10_000;
const CHECK_BUDGET_MS = 25_000;

/**
 * Anchored hours still to pick up: the whole lookback, and everything since the newest handled hour, so hours anchored
 * late after an outage are not skipped.
 */
async function unhandled(deps: FeatureDeps, handled: readonly number[]) {
	const now = deps.now().getTime();
	const newest = handled.reduce((found, periodMs) => Math.max(found, periodMs), Number.NEGATIVE_INFINITY);
	const since = newest === Number.NEGATIVE_INFINITY ? now - LOOKBACK_MS : Math.min(now - LOOKBACK_MS, newest + HOUR_MS);
	return store(deps).anchorsBetween(since, now);
}

export interface Supplement extends SupplementRoot {
	tx: string;
}

export interface SupplementData {
	periodStartMs: number;
	rootHex: string;
	count: number;
	/** The members the hourly root covers, in ledger order. */
	originalIds: string[];
	supplements: Supplement[];
}

export const supplementMemo = (periodMs: number, supplement: number, root: string, count: number): string =>
	`substrate:supplement:v1:${hourIso(periodMs)}:${supplement}:${root}:${count}`;

function late(data: SupplementData, leaves: readonly HourLeaf[]): HourLeaf[] {
	const covered = new Set(data.originalIds);
	for (const supplement of data.supplements) for (const id of supplement.lateEventIds) covered.add(id);
	return leaves.filter((leaf) => !covered.has(leaf.event_id));
}

const members = (leaves: readonly HourLeaf[], ids: readonly string[]): HourLeaf[] => {
	const wanted = new Set(ids);
	return leaves.filter((leaf) => wanted.has(leaf.event_id));
};

/** An hour's leaves as its root saw them: late arrivals a supplement record knows of are left out. */
export async function originalLeaves(deps: FeatureDeps, features: FeatureApi, periodMs: number): Promise<HourLeaf[]> {
	const leaves = await store(deps).hourLeaves(periodMs);
	const record = await features.get<SupplementData>("CF-LEDGER-08", hourIso(periodMs));
	return record === null ? leaves : members(leaves, record.data.originalIds);
}

/** The proof of a late event under the supplement that commits it, or null. */
export async function supplementProof(deps: FeatureDeps, features: FeatureApi, periodMs: number, eventId: string) {
	const record = await features.get<SupplementData>("CF-LEDGER-08", hourIso(periodMs));
	const supplement = record?.data.supplements.find((entry) => entry.lateEventIds.includes(eventId));
	if (supplement === undefined) return null;
	const leaves = members(await store(deps).hourLeaves(periodMs), supplement.lateEventIds);
	if (leaves.length !== supplement.count || leafRoot(leaves) !== supplement.rootHex) return null;
	const proof = merkleProofHex(leaves.map((leaf) => leaf.hash), leaves.findIndex((leaf) => leaf.event_id === eventId));
	return { ...proof, root: supplement.rootHex, supplement: supplement.supplement, tx: supplement.tx };
}

const hourOnly = z.strictObject({ period_start: zHour });
type HourOnly = z.infer<typeof hourOnly>;

export function supplements(send: (deps: FeatureDeps, memo: string) => Promise<string>): FeatureModule {
	const sent = carry<Supplement>();
	const open = budgetedRotation<SupplementData>("CF-LEDGER-08", { state: ["anchored", "late-detected", "supplemented"] }, SUPPLEMENT_CHECKS_PER_RUN - SUPPLEMENT_NEWEST_CHECKS_PER_RUN);
	/** The one ledger read of each hour the sweep is working on, shared by that item's guards and data. */
	const held = new Map<number, Promise<HourLeaf[]> | null>();
	const leavesOf = (deps: FeatureDeps, periodMs: number): Promise<HourLeaf[]> => {
		const shared = held.get(periodMs);
		if (shared !== undefined && shared !== null) return shared;
		const read = store(deps).hourLeaves(periodMs);
		if (shared === null) held.set(periodMs, read);
		return read;
	};
	const item = async (periodMs: number, work: () => Promise<unknown>): Promise<void> => {
		held.set(periodMs, null);
		try {
			await work();
		} finally {
			held.delete(periodMs);
		}
	};
	/** Hours seen to have a record, so each is looked up once. */
	const recorded = new Set<string>();
	/** The last hour a creation was tried for: refused hours do not hold back the ones after them. */
	let tried = Number.NEGATIVE_INFINITY;
	const pickUp = async (context: ServerContext, runExpired: () => boolean): Promise<void> => {
		const limit = recorded.size === 0 ? COLD_RECORDS : RECENT_RECORDS;
		const recent = await context.features.list<SupplementData>("CF-LEDGER-08", { limit });
		for (const record of recent) recorded.add(record.key);
		// A record moves after its hour starts, so the page holds the record of every hour after its oldest move.
		const oldest = recent.length < limit ? undefined : recent.at(-1);
		const listedAfter = oldest === undefined ? Number.NEGATIVE_INFINITY : Date.parse(oldest.updatedAt);
		const missing: number[] = [];
		for (const row of await unhandled(context.deps, recent.map((record) => record.data.periodStartMs))) {
			const periodMs = Date.parse(row.period_start);
			const key = hourIso(periodMs);
			if (recorded.has(key)) continue;
			if (periodMs > listedAfter || (await context.features.get("CF-LEDGER-08", key)) === null) missing.push(periodMs);
			else recorded.add(key);
			if (runExpired()) break;
		}
		const from = Math.max(0, missing.findIndex((periodMs) => periodMs > tried));
		const expired = deadline(context.deps, CREATE_BUDGET_MS);
		for (const periodMs of missing.slice(from, from + SUPPLEMENT_CREATES_PER_RUN)) {
			tried = periodMs;
			await item(periodMs, () => context.features.create("CF-LEDGER-08", { period_start: hourIso(periodMs) }));
			if (expired() || runExpired()) break;
		}
	};
	const advance = async (context: ServerContext, key: string, state: string): Promise<void> => {
		if (state === "anchored" || state === "supplemented") {
			const moved = await context.features.act("CF-LEDGER-08", key, "detect");
			if (!moved.ok) {
				if (state === "supplemented") await context.features.act("CF-LEDGER-08", key, "verify");
				return;
			}
		}
		await context.features.act("CF-LEDGER-08", key, "supplement");
	};
	const checkNewest = async (context: ServerContext, runExpired: () => boolean, checked: Set<string>): Promise<void> => {
		const newest = await context.features.list<SupplementData>("CF-LEDGER-08", { state: "anchored", limit: SUPPLEMENT_NEWEST_CHECKS_PER_RUN });
		const expired = deadline(context.deps, NEWEST_BUDGET_MS);
		for (const record of newest) {
			checked.add(record.key);
			await item(record.data.periodStartMs, () => advance(context, record.key, record.state));
			if (expired() || runExpired()) break;
		}
	};
	const checkBacklog = async (context: ServerContext, runExpired: () => boolean, checked: Set<string>): Promise<void> => {
		const expired = deadline(context.deps, CHECK_BUDGET_MS);
		await open(context, () => expired() || runExpired(), async (record) => {
			if (!checked.has(record.key)) await item(record.data.periodStartMs, () => advance(context, record.key, record.state));
		});
	};
	// New hours, then the newest page, then the rotation through the whole backlog with the rest of the budget.
	const parts = [pickUp, checkNewest, checkBacklog];
	/** The part a run starts with: the first one the last run had no time for, so a slow read starves none. */
	let first = 0;
	return feature<SupplementData>({
		id: "CF-LEDGER-08",
		read: operatorRead,
		create: creation<SupplementData, HourOnly>({
			role: "server",
			input: hourOnly,
			key: (input) => hourIso(Date.parse(input.period_start)),
			guard: ({ deps, input }) =>
				refusal(async () => {
					const periodMs = Date.parse(input.period_start);
					const anchored = await anchoredHour(deps, periodMs);
					if (anchored === null) return "the hour is not anchored";
					if (anchored.memo.count > MAX_HOUR_LEAVES) return "the hour is too large to track";
					const leaves = await leavesOf(deps, periodMs);
					return leaves.length > 0 && leafRoot(leaves) === anchored.memo.rootHex ? null : "the hour's members no longer give the anchored root, so late ones cannot be told apart";
				}),
			data: async ({ deps, input }) => {
				const periodStartMs = Date.parse(input.period_start);
				const originalIds = (await leavesOf(deps, periodStartMs)).map((leaf) => leaf.event_id);
				const anchored = await anchoredHour(deps, periodStartMs);
				if (anchored === null) throw new Error("the anchor row is gone");
				return { periodStartMs, rootHex: anchored.memo.rootHex, count: anchored.memo.count, originalIds, supplements: [] };
			},
		}),
		actions: {
			detect: action<SupplementData, unknown>({
				from: ["anchored", "supplemented"],
				to: "late-detected",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => (late(record.data, await leavesOf(deps, record.data.periodStartMs)).length > 0 ? null : "no event is uncovered")),
			}),
			supplement: action<SupplementData, unknown>({
				from: ["late-detected"],
				to: "supplemented",
				role: "server",
				input: noInput,
				// The send happens before the move: while the chain is down the events stay listed as uncovered.
				guard: ({ deps, record }) =>
					refusal(async () => {
						const periodStartMs = record.data.periodStartMs;
						const leaves = late(record.data, await leavesOf(deps, periodStartMs));
						if (leaves.length === 0) return "no event is uncovered";
						const supplement = record.data.supplements.length + 1;
						const rootHex = leafRoot(leaves);
						const tx = await send(deps, supplementMemo(periodStartMs, supplement, rootHex, leaves.length));
						sent.put(record, { periodStartMs, supplement, rootHex, count: leaves.length, lateEventIds: leaves.map((leaf) => leaf.event_id), tx });
						return null;
					}),
				data: ({ record }) => ({ ...record.data, supplements: [...record.data.supplements, sent.get(record)] }),
				event: "anchor.supplemented",
			}),
			verify: action<SupplementData, unknown>({
				from: ["supplemented"],
				to: "verified",
				role: "server",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						const leaves = await leavesOf(deps, record.data.periodStartMs);
						const original = members(leaves, record.data.originalIds);
						if (original.length !== record.data.count || leafRoot(original) !== record.data.rootHex) return "the original root does not recompute";
						for (const supplement of record.data.supplements) {
							const own = members(leaves, supplement.lateEventIds);
							if (own.length !== supplement.count || leafRoot(own) !== supplement.rootHex) return `supplement ${supplement.supplement} does not recompute`;
						}
						return late(record.data, leaves).length === 0 ? null : "more events have arrived";
					}),
			}),
		},
		queries: {
			uncovered: query({
				role: "surface",
				input: noInput,
				run: async (context) => {
					const { deps } = context;
					const found: Array<{ periodStart: string; eventIds: string[] }> = [];
					for (const record of await allRecords<SupplementData>(context, "CF-LEDGER-08", { state: "late-detected" })) {
						const eventIds = late(record.data, await store(deps).hourLeaves(record.data.periodStartMs)).map((leaf) => leaf.event_id);
						found.push({ periodStart: record.key, eventIds });
					}
					return found;
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				const expired = deadline(context.deps, RUN_BUDGET_MS);
				const checked = new Set<string>();
				const from = first;
				first = 0;
				for (let at = 0; at < parts.length; at++) {
					const part = (from + at) % parts.length;
					if (at > 0 && expired()) {
						first = part;
						break;
					}
					await parts[part]?.(context, expired, checked);
				}
			},
		},
	});
}

// --- CF-LEDGER-09 ---

export interface LinkData extends CheckpointLink {
	/** The anchored memo this checkpoint commits. */
	memo: string;
	prevPeriodMs: number | null;
	problem: string | null;
}

export const GENESIS_CHECKPOINT = "0".repeat(64);
export const checkpointHash = (prev: string, memo: string): string => domainDigestHex("substrate.checkpoint.v1", [prev, memo]);

const sealInput = z.strictObject({ period_start: zHour, memo: z.string().min(1).max(256) });
type SealInput = z.infer<typeof sealInput>;

type Access = Pick<ServerContext, "features" | "deps">;

/** Every checkpoint in any state; those past `sealed` are the chain's links. */
const checkpointRecords = (context: Access): Promise<FeatureRecord<LinkData>[]> => allRecords<LinkData>(context, "CF-LEDGER-09");
const linksOf = (records: readonly FeatureRecord<LinkData>[]): LinkData[] => records.filter((record) => record.state !== "sealed").map((record) => record.data);
const newestOf = (links: readonly LinkData[]): LinkData | null => links.reduce<LinkData | null>((best, link) => (best === null || link.periodStartMs > best.periodStartMs ? link : best), null);

/**
 * The newest hour before `periodMs` that was checkpointed or anchored; a removed hour is still remembered by its link.
 * Hours anchored before the first checkpoint ever made are not part of the chain.
 */
async function predecessor(context: Access, periodMs: number): Promise<{ periodMs: number; link: LinkData | null } | null> {
	const records = await checkpointRecords(context);
	const genesisMs = records.reduce((first, record) => Math.min(first, record.data.periodStartMs), periodMs);
	const rows = await store(context.deps).anchorsBetween(Math.max(periodMs - LOOKBACK_MS, genesisMs), periodMs);
	const newestLink = newestOf(linksOf(records).filter((link) => link.periodStartMs < periodMs));
	const newestRow = rows.reduce((best, row) => Math.max(best, Date.parse(row.period_start)), Number.NEGATIVE_INFINITY);
	const at = Math.max(newestRow, newestLink?.periodStartMs ?? Number.NEGATIVE_INFINITY);
	if (at === Number.NEGATIVE_INFINITY) return null;
	return { periodMs: at, link: newestLink?.periodStartMs === at ? newestLink : null };
}

/** Walks a segment back to genesis or to `stop`; returns the first thing wrong, naming its hour. */
async function walk(context: Access, head: LinkData, stop: (link: LinkData) => boolean): Promise<string | null> {
	const { deps, features } = context;
	const byHash = new Map(linksOf(await checkpointRecords(context)).map((link) => [link.checkpointHash, link]));
	const seen = new Set<string>();
	let link = head;
	for (;;) {
		const hour = hourIso(link.periodStartMs);
		if (seen.has(link.checkpointHash)) return `the checkpoint of hour ${hour} is linked in a loop`;
		seen.add(link.checkpointHash);
		const anchored = await anchoredHour(deps, link.periodStartMs);
		if (anchored === null) return `hour ${hour} is missing`;
		if (anchored.row.memo !== link.memo) return `hour ${hour} differs from its checkpoint`;
		if (checkpointHash(link.prevCheckpointHash, link.memo) !== link.checkpointHash) return `the checkpoint of hour ${hour} does not recompute`;
		const leaves = await originalLeaves(deps, features, link.periodStartMs);
		if (leaves.length === 0 || leafRoot(leaves) !== link.rootHex) return `the events of hour ${hour} do not give its root`;
		if (link.prevPeriodMs === null) return null;
		const between = await store(deps).anchorsBetween(link.prevPeriodMs + HOUR_MS, link.periodStartMs);
		if (between[0] !== undefined) return `hour ${between[0].period_start} is anchored but not in the chain`;
		const previous = byHash.get(link.prevCheckpointHash);
		if (previous === undefined) return `the checkpoint of hour ${hourIso(link.prevPeriodMs)} is missing`;
		if (stop(previous)) return (await anchoredHour(deps, previous.periodStartMs)) === null ? `hour ${hourIso(previous.periodStartMs)} is missing` : null;
		link = previous;
	}
}

export function checkpoints(ports: LedgerPorts): FeatureModule {
	const trusted = async (context: Access): Promise<(link: LinkData) => boolean> => {
		const verified = new Set((await allRecords<LinkData>(context, "CF-LEDGER-09", { state: "verified" })).map((record) => record.data.checkpointHash));
		return (link) => verified.has(link.checkpointHash);
	};
	return feature<LinkData>({
		id: "CF-LEDGER-09",
		read: "surface",
		create: creation<LinkData, SealInput>({
			role: "server",
			state: "sealed",
			input: sealInput,
			key: (input) => `${hourIso(Date.parse(input.period_start))}:${short(input.memo)}`,
			guard: ({ deps, input }) =>
				refusal(async () => {
					const anchored = await anchoredHour(deps, Date.parse(input.period_start));
					return anchored?.row.memo === input.memo ? null : "the memo is not this hour's anchor";
				}),
			data: ({ input }) => {
				const memo = parseMemo(input.memo);
				if (memo === null) throw new Error("not an anchor memo");
				return { ...memo, headsRootHex: memo.headsRootHex ?? "", memo: input.memo, prevCheckpointHash: "", checkpointHash: "", prevPeriodMs: null, problem: null };
			},
		}),
		actions: {
			link: action<LinkData, unknown>({
				from: ["sealed"],
				to: "linked",
				role: "server",
				input: noInput,
				guard: (context) =>
					refusal(async () => {
						const { deps, record } = context;
						const previous = await predecessor(context, record.data.periodStartMs);
						if (previous !== null && previous.link === null) return `the link waits for the checkpoint of hour ${hourIso(previous.periodMs)}`;
						const coverage = await store(deps).anchorCoverage({ now: deps.now().getTime(), wholeGap: true });
						// Only hours the anchor job can still reach are worth waiting for.
						const floor = Math.max(previous?.periodMs ?? Number.NEGATIVE_INFINITY, deps.now().getTime() - LOOKBACK_MS);
						const waiting = coverage.uncoveredHours.find((hour) => Date.parse(hour) < record.data.periodStartMs && Date.parse(hour) > floor);
						return waiting === undefined ? null : `the link waits: hour ${waiting} is not anchored yet`;
					}),
				data: async (context) => {
					const { record } = context;
					const previous = await predecessor(context, record.data.periodStartMs);
					const prevCheckpointHash = previous?.link?.checkpointHash ?? GENESIS_CHECKPOINT;
					return { ...record.data, prevCheckpointHash, prevPeriodMs: previous?.periodMs ?? null, checkpointHash: checkpointHash(prevCheckpointHash, record.data.memo) };
				},
				event: "anchor.checkpoint",
			}),
			verify: action<LinkData, unknown>({
				from: ["linked"],
				to: "verified",
				role: "server",
				input: noInput,
				guard: (context) => refusal(async () => walk(context, context.record.data, await trusted(context))),
			}),
			break: action<LinkData, unknown>({
				from: ["linked"],
				to: "broken",
				role: "server",
				input: noInput,
				// An unreadable ledger is not a broken chain.
				guard: async (context) => {
					try {
						return (await walk(context, context.record.data, await trusted(context))) === null ? "the segment recomputes" : null;
					} catch {
						return "the ledger could not be read";
					}
				},
				data: async (context) => ({ ...context.record.data, problem: await walk(context, context.record.data, await trusted(context)) }),
				event: "ledger.chain.broken",
			}),
		},
		queries: {
			chain: query({
				role: "surface",
				input: noInput,
				run: async (context) => {
					const all = linksOf(await checkpointRecords(context));
					const head = newestOf(all);
					if (head === null) return { ok: true, links: 0, problem: null };
					const problem = await walk(context, head, () => false);
					return { ok: problem === null, links: all.length, problem };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				try {
					const linked = linksOf(await checkpointRecords(context)).map((link) => link.periodStartMs);
					for (const row of await unhandled(context.deps, linked)) {
						await context.features.create("CF-LEDGER-09", { period_start: hourIso(Date.parse(row.period_start)), memo: row.memo });
					}
				} catch (cause) {
					ports.log(`[substrate] checkpoint sweep could not read anchors: ${String(cause).slice(0, 100)}`);
					return;
				}
				const open = await allRecords<LinkData>(context, "CF-LEDGER-09", { state: ["sealed", "linked"] });
				for (const record of open.toSorted((a, b) => a.data.periodStartMs - b.data.periodStartMs)) {
					if (record.state === "sealed" && !(await context.features.act("CF-LEDGER-09", record.key, "link")).ok) continue;
					await step(context.features, "CF-LEDGER-09", record.key, ["verify", "break"]);
				}
			},
		},
	});
}
