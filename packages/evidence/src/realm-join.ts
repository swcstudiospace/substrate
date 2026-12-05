/**
 * Cross-anchor verifier for one graph (S2, Program II T2): does a graph's
 * published Realm roots cover the same windows its Substrate hourly roots
 * cover, for the same sandbox sessions?
 *
 * Realm is READ, never called: every Realm input is a published root record
 * (`realm anchor --publish` — session id, line count, root, time; content
 * never leaves Realm), and every Substrate input is the hourly `anchors`
 * row the evidence bundle already carries (`AnchorEvidence`: `period_start`,
 * `period_end`, `root`, `tx_sig`, `explorer_url`). Nothing here reads a
 * ledger, an RPC or a store, adds an EVENT_KIND, or adds a SURFACE — the
 * verdict lives in this package, so check:phase-close is not engaged.
 *
 * The verifier is pure and total: a malformed root or an unparseable window
 * is a verdict, never a throw, and a verdict of `consistent` means coverage
 * overlaps, session identity matches, and there are no gaps. Anything else
 * names its failure (`gap`, `identity-mismatch`, `window-non-overlap`,
 * `malformed-root`) — never coerced to pass.
 */
import type { AnchorEvidence } from "./report.ts";

/** 64 lowercase-hex root, the form both anchor records publish. */
export type RealmRootHex = string;

/**
 * What the loop record says and what the verdict says, kept distinct:
 * `consistent` is the only pass; `not-applicable` is absent sandbox
 * execution (named, never fabricated); the rest name the failure.
 */
export type RealmJoinStatus =
	| "consistent"
	| "not-applicable"
	| "gap"
	| "identity-mismatch"
	| "window-non-overlap"
	| "malformed-root";

/**
 * One Realm session's published anchor record, READ from its published
 * document — never fetched from Realm and never a live call. Field names
 * follow the Realm anchor record (session id, root, time); the OTS
 * transaction, when published, is carried the same way Substrate carries
 * `tx_sig` / `explorer_url` on an hour.
 */
export interface RealmSessionAnchor {
	/** The Realm session id. */
	session_id: string;
	/** The published 64-hex Merkle root of the session's audit log. */
	root: RealmRootHex;
	/**
	 * R1 `anchor-record-v2` graph id, when the record carries one. Consumed
	 * as an exact join key when present; when absent the join is the
	 * session + window join this module falls back to.
	 */
	graph_id?: string;
	/** Start of the window the record covers (ISO 8601). */
	window_start: string;
	/** End of the window the record covers (ISO 8601). */
	window_end: string;
	/** Devnet OTS anchor transaction, when published. */
	tx_sig?: string;
	/** Devnet explorer page for `tx_sig`, when published. */
	explorer_url?: string;
}

/** The Substrate side, by the identifiers the hourly `anchors` row already uses. */
export type RealmSubstrateHour = Pick<AnchorEvidence, "period_start" | "period_end" | "root" | "tx_sig" | "explorer_url">;

export interface RealmJoinInput {
	/** The graph, in the stored form the evidence bundle names (`EvidenceInput.graph_id`). */
	graph_id: string;
	/** One entry per Substrate hour covering the graph — the bundle's `anchors`. */
	substrate: readonly RealmSubstrateHour[];
	/** The graph's published Realm session anchors, for every sandbox session. */
	realm: readonly RealmSessionAnchor[];
	/**
	 * The loop record's sandbox session ids, when the caller has them. Absent
	 * (or `null`) falls back to the explicit Realm session list itself, so
	 * identity is checked against the list handed in.
	 */
	sandboxSessionIds?: readonly string[] | null;
}

/** One joined session, as the bundle states it. */
export interface RealmSessionEvidence {
	session_id: string;
	root: RealmRootHex;
	window_start: string;
	window_end: string;
	tx_sig?: string;
	explorer_url?: string;
	/** Whether the Substrate hours fully cover this window (false when the join failed). */
	covered: boolean;
}

export interface RealmJoinResult {
	graph_id: string;
	status: RealmJoinStatus;
	/** Why, in one sentence, naming the failure when there is one. */
	reason: string;
	/** Sandbox session ids the join was run against (loop record or explicit list). */
	sandbox_session_ids: string[];
	/** Published Realm roots, in session order. */
	realm_roots: RealmRootHex[];
	/** Substrate hourly roots covering the join, in hour order (null when an hour has none). */
	substrate_roots: (RealmRootHex | null)[];
	sessions: RealmSessionEvidence[];
}

const ROOT_RE = /^[0-9a-f]{64}$/;

function isRoot(value: string | null | undefined): boolean {
	return typeof value === "string" && ROOT_RE.test(value);
}

/** Milliseconds for an ISO window bound; NaN when unparseable. */
function ms(value: string): number {
	return Date.parse(value);
}

/**
 * Whether merged Substrate coverage fully covers `[start, end)`. Touching
 * hours (`end === start`) count as continuous, because hours are half-open
 * and abut by construction.
 */
function coveredEnd(start: number, end: number, merged: Array<[number, number]>): number | null {
	let cursor = start;
	for (const [ivStart, ivEnd] of merged) {
		if (ivEnd <= cursor) continue;
		if (ivStart > cursor) return null;
		cursor = Math.max(cursor, ivEnd);
		if (cursor >= end) return cursor;
	}
	return cursor >= end ? cursor : null;
}

/**
 * Verify the Realm ↔ Substrate join for one graph.
 *
 * Order is deliberate and fail-closed: malformed evidence is named before
 * identity is checked, identity before overlap, overlap before gaps — so the
 * named failure is always the first thing that is actually wrong, and
 * `consistent` is reached only when every check passed. Never throws.
 */
export function verifyRealmJoin(input: RealmJoinInput): RealmJoinResult {
	const graph_id = input.graph_id;
	const substrateRoots = input.substrate.map((hour) => hour.root ?? null);
	const sandboxSessionIds = [...(input.sandboxSessionIds ?? input.realm.map((session) => session.session_id))];
	const realmRoots = input.realm.map((session) => session.root);
	const evidence: RealmSessionEvidence[] = input.realm.map((session) => ({
		session_id: session.session_id,
		root: session.root,
		window_start: session.window_start,
		window_end: session.window_end,
		...(session.tx_sig ? { tx_sig: session.tx_sig } : {}),
		...(session.explorer_url ? { explorer_url: session.explorer_url } : {}),
		covered: false,
	}));

	const finish = (status: RealmJoinStatus, reason: string): RealmJoinResult => ({
		graph_id,
		status,
		reason,
		sandbox_session_ids: sandboxSessionIds,
		realm_roots: realmRoots,
		substrate_roots: substrateRoots,
		sessions: evidence,
	});

	// No Realm sessions is absent sandbox execution. It is named
	// `not-applicable` — never a pass, never a failure invented from nothing.
	if (input.realm.length === 0) {
		return finish("not-applicable", "no sandbox execution is recorded for this graph: the Realm join does not apply");
	}

	// Malformed evidence is a verdict. A root that is not 64 lower-hex can
	// never be compared, so it is named before anything else is judged.
	for (const session of input.realm) {
		if (!isRoot(session.root)) {
			return finish(
				"malformed-root",
				`Realm session ${session.session_id} published a root that is not 64 lowercase hex: ${JSON.stringify(session.root)}`,
			);
		}
	}
	for (const hour of input.substrate) {
		if (hour.root != null && !isRoot(hour.root)) {
			return finish(
				"malformed-root",
				`Substrate hour ${hour.period_start} carries a root that is not 64 lowercase hex: ${JSON.stringify(hour.root)}`,
			);
		}
	}

	// Identity: the loop record's sandbox ids against the Realm session ids,
	// plus the R1 exact join when a record carries the graph id.
	const expected = new Set(sandboxSessionIds);
	const actual = new Set(input.realm.map((session) => session.session_id));
	const missing = [...expected].filter((id) => !actual.has(id));
	const extra = [...actual].filter((id) => !expected.has(id));
	if (missing.length > 0 || extra.length > 0) {
		const detail = [
			...(missing.length > 0 ? [`no published Realm root for sandbox session(s) ${missing.join(", ")}`] : []),
			...(extra.length > 0 ? [`Realm root(s) for session(s) outside the sandbox set: ${extra.join(", ")}`] : []),
		].join("; ");
		return finish("identity-mismatch", `session identity does not match: ${detail}`);
	}
	for (const session of input.realm) {
		if (session.graph_id !== undefined && session.graph_id !== graph_id) {
			return finish(
				"identity-mismatch",
				`Realm session ${session.session_id} names graph ${session.graph_id} in its anchor record, not ${graph_id}`,
			);
		}
	}

	// Window overlap: every Realm window must overlap at least one
	// Substrate hour. Unparseable bounds name a non-overlap, not a throw.
	const hours = input.substrate.map((hour) => ({
		start: ms(hour.period_start),
		end: ms(hour.period_end),
		root: hour.root ?? null,
		startText: hour.period_start,
	}));
	for (const session of input.realm) {
		const start = ms(session.window_start);
		const end = ms(session.window_end);
		const sessionEvidence = evidence.find((row) => row.session_id === session.session_id);
		if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
			return finish(
				"window-non-overlap",
				`Realm session ${session.session_id} window ${session.window_start}..${session.window_end} is not a parseable time range`,
			);
		}
		const overlapping = hours.filter(
			(hour) => Number.isFinite(hour.start) && Number.isFinite(hour.end) && start < hour.end && hour.start < end,
		);
		if (overlapping.length === 0) {
			return finish(
				"window-non-overlap",
				`Realm session ${session.session_id} window ${session.window_start}..${session.window_end} overlaps no Substrate hour`,
			);
		}
		// An overlapping hour with no root covers nothing: its window is a gap.
		const anchorless = overlapping.find((hour) => hour.root === null);
		if (anchorless) {
			return finish(
				"gap",
				`Realm session ${session.session_id} window ${session.window_start}..${session.window_end} overlaps Substrate hour ${anchorless.startText}, which has no root`,
			);
		}
		if (sessionEvidence) sessionEvidence.covered = true;
	}

	// Gaps: merged Substrate coverage must cover each Realm window whole.
	const validHours = hours
		.filter((hour) => Number.isFinite(hour.start) && Number.isFinite(hour.end) && hour.end > hour.start)
		.map((hour) => [hour.start, hour.end] as [number, number])
		.sort((a, b) => a[0] - b[0]);
	const merged: Array<[number, number]> = [];
	for (const interval of validHours) {
		const last = merged.length > 0 ? merged[merged.length - 1] : undefined;
		if (last && interval[0] <= last[1]) {
			last[1] = Math.max(last[1], interval[1]);
		} else {
			merged.push([interval[0], interval[1]]);
		}
	}
	for (const session of input.realm) {
		if (coveredEnd(ms(session.window_start), ms(session.window_end), merged) === null) {
			return finish(
				"gap",
				`Realm session ${session.session_id} window ${session.window_start}..${session.window_end} is not fully covered by the Substrate hours`,
			);
		}
	}

	return finish(
		"consistent",
		`${input.realm.length} Realm session(s) covered by ${input.substrate.length} Substrate hour(s): session identity matches and there are no gaps`,
	);
}
