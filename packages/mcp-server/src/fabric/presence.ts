/**
 * "Which of these ids does each derived plane hold?" and the two report-only judgements over the answer (v1.19 phase 132):
 * the vector/graph parity sampler (XFD-35) wants the sampled ids present, the governed-forget verification (XFD-38) wants
 * the forgotten ones absent. Pure over injected probes: the live ones are `consistency-live.ts`.
 *
 * Ids and counts only. A probe never returns document text, and nothing here could carry it.
 */
import { type ConsistencyEvent, consistencyEvent } from "./consistency-events.ts";
import { FABRIC_SOURCE_DEADLINE_MS, within } from "./gather.ts";

/** What a derived plane stores: memory entries, or repository documents. A plane is only asked about what it carries. */
export type ItemClass = "memory" | "document";

export interface PresenceItem {
	id: string;
	cls: ItemClass;
}

export type PresenceRead =
	| { state: "read"; present: ReadonlySet<string> }
	/** The plane is not configured. */
	| { state: "off" }
	/** The plane's schema has no place for these items, so there is nothing to look for. `reason` says why. */
	| { state: "not-held"; reason: string }
	/** The plane has no way to answer for one id. `reason` is a fixed phrase. */
	| { state: "unsupported"; reason: string }
	| { state: "failed"; reason: string };

export interface PresenceProbe<T extends PresenceItem = PresenceItem> {
	plane: string;
	carries: readonly ItemClass[];
	/** Which of `items` the plane holds. May throw: it is reported as failed, for this plane alone. */
	present(items: readonly T[]): Promise<PresenceRead>;
}

export interface PlanePresence {
	plane: string;
	state: PresenceRead["state"];
	reason: string | null;
	sampled: number;
	present: number;
	absent: number;
}

interface Asked<T extends PresenceItem> {
	row: PlanePresence;
	held: T[];
	lacking: T[];
	/** Classes this probe actually answered for: read probes for their sampled classes, not-held probes for the classes they carry among the items. */
	answeredClasses: ItemClass[];
}

async function ask<T extends PresenceItem>(items: readonly T[], probe: PresenceProbe<T>, deadlineMs: number): Promise<Asked<T>> {
	const mine = items.filter((item) => probe.carries.includes(item.cls));
	const settled = await within(() => probe.present(mine), deadlineMs);
	const read: PresenceRead = settled.ok ? settled.value : { state: "failed", reason: settled.reason };
	const base = { plane: probe.plane, state: read.state, sampled: mine.length };
	if (read.state !== "read") return { row: { ...base, reason: read.state === "off" ? null : read.reason, present: 0, absent: 0 }, held: [], lacking: [], answeredClasses: read.state === "not-held" ? [...new Set(mine.map((item) => item.cls))] : [] };
	const held = mine.filter((item) => read.present.has(item.id));
	const lacking = mine.filter((item) => !read.present.has(item.id));
	return { row: { ...base, reason: null, present: held.length, absent: lacking.length }, held, lacking, answeredClasses: [...new Set(mine.map((item) => item.cls))] };
}

/** A sample is many point lookups, so its bound is wider than one status read's. */
export const PRESENCE_DEADLINE_MS = FABRIC_SOURCE_DEADLINE_MS * 20;

const idsOf = (items: readonly PresenceItem[]): string[] => items.map((item) => item.id).sort();
const askAll = <T extends PresenceItem>(items: readonly T[], probes: readonly PresenceProbe<T>[], deadlineMs: number): Promise<Asked<T>[]> => Promise.all(probes.map((probe) => ask(items, probe, deadlineMs)));
const failures = (check: "parity" | "forget", asked: readonly Asked<PresenceItem>[]): ConsistencyEvent[] =>
	asked.filter((entry) => entry.row.state === "failed").map((entry) => consistencyEvent({ check, plane: entry.row.plane, code: "failed", count: entry.row.sampled }));

export interface ParityReport {
	sampled: number;
	planes: PlanePresence[];
	/** `parity`: every configured plane that carries sampled items answered and holds its whole sample. `incomplete`: none drifted, but one failed, cannot answer (unsupported), or no plane answered for a sampled class. */
	verdict: "parity" | "drift" | "incomplete";
	events: ConsistencyEvent[];
}

/** XFD-35. The sample is what the source of truth says is in force, so an absence is the plane's drift. */
export async function sampleParity<T extends PresenceItem>(items: readonly T[], probes: readonly PresenceProbe<T>[], deadlineMs: number = PRESENCE_DEADLINE_MS): Promise<ParityReport> {
	const asked = await askAll(items, probes, deadlineMs);
	const drifted = asked.filter((entry) => entry.lacking.length > 0);
	const covered = new Set(asked.flatMap((entry) => [...entry.held, ...entry.lacking].map((item) => item.cls)));
	const judged = items.length > 0 && [...new Set(items.map((item) => item.cls))].every((cls) => covered.has(cls));
	// A configured plane that carries sampled items but cannot answer does not get masked by another plane answering for the same class.
	const unanswered = asked.some((entry) => entry.row.sampled > 0 && (entry.row.state === "failed" || entry.row.state === "unsupported"));
	return {
		sampled: items.length,
		planes: asked.map((entry) => entry.row),
		verdict: drifted.length > 0 ? "drift" : unanswered || !judged ? "incomplete" : "parity",
		events: [...drifted.map((entry) => consistencyEvent({ check: "parity", plane: entry.row.plane, code: "drift", count: entry.lacking.length, ids: idsOf(entry.lacking) })), ...failures("parity", asked)],
	};
}

export interface ForgetVerification {
	forgetId: string;
	/** Entries the tombstone names. */
	entries: number;
	planes: Array<PlanePresence & { confirmed: boolean; survivors: string[] }>;
	/** `confirmed` needs an answer of "absent" from every configured plane: one that failed or cannot answer keeps it `incomplete`. */
	verdict: "confirmed" | "survivors" | "incomplete";
	events: ConsistencyEvent[];
}

/** XFD-38. After a forget tombstone, every derived plane must answer that it no longer holds the entries. Survivors are listed by id. */
export async function verifyForget<T extends PresenceItem>(forgetId: string, items: readonly T[], probes: readonly PresenceProbe<T>[], deadlineMs: number = PRESENCE_DEADLINE_MS): Promise<ForgetVerification> {
	const asked = await askAll(items, probes, deadlineMs);
	const planes = asked.map((entry) => ({ ...entry.row, confirmed: entry.row.sampled > 0 && (entry.row.state === "not-held" || (entry.row.state === "read" && entry.held.length === 0)), survivors: idsOf(entry.held) }));
	// A not-held plane sampled for zero items confirms nothing and must not drop out of `configured`: otherwise a
	// forget it was never asked about could be confirmed with no probe attesting absence for its class.
	const configured = planes.filter((plane) => plane.state !== "off" && plane.sampled > 0);
	// Coverage is per-class from any answering probe (read, or not-held which is absent by construction for its carried classes).
	const coveredClasses = new Set(asked.flatMap((entry) => entry.answeredClasses));
	const allCovered = items.length > 0 && items.every((item) => coveredClasses.has(item.cls));
	const surviving = asked.filter((entry) => entry.held.length > 0);
	return {
		forgetId,
		entries: items.length,
		planes,
		verdict: surviving.length > 0 ? "survivors" : allCovered && configured.every((plane) => plane.confirmed) ? "confirmed" : "incomplete",
		events: [...surviving.map((entry) => consistencyEvent({ check: "forget", plane: entry.row.plane, code: "survivor", count: entry.held.length, ids: idsOf(entry.held) })), ...failures("forget", asked)],
	};
}
