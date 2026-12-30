/** CF-COLLECTORS-05 to 08: unended sessions, cross-source identity, commit gaps and duplicate captures. */
import { z } from "zod";
import { canonicalJson, IDEMPOTENCY_PAYLOAD_KEY } from "../../../event.ts";
import { SURFACES, type SubstrateEvent, type Surface } from "../../../types.ts";
import type { CollectorCommitGap, CollectorDuplicateGroup, CollectorOpenSession, CollectorSessionLink } from "../../catalogue/collectors.ts";
import { action, creation, feature, query, WALK_MAX, WRITER_FIELD, writerOf, type FeatureApi, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { all, append, Empty, events, Iso, liveLease, Name, Reason, RepoName, reportsOf, sha256, surfaceOrOperator } from "./shared.ts";

const OPEN = "CF-COLLECTORS-05";
const LINK = "CF-COLLECTORS-06";
const GAP = "CF-COLLECTORS-07";
const DUPLICATE = "CF-COLLECTORS-08";

export const SNAPSHOT_REPORT = "collector.session.snapshot";
export const MISSES_TO_CLOSE = 3;
/** Sessions a collector invents itself; a harness's own session ids never start with these. */
export const OBSERVER_PREFIXES = ["herdr:"];

// ── 05 unended sessions ──────────────────────────────────────────────────────

export interface OpenSessionData extends CollectorOpenSession {
	readonly host: string;
	readonly sessionSurface: Surface;
}

const isObserver = (sessionId: string): boolean => OBSERVER_PREFIXES.some((prefix) => sessionId.startsWith(prefix));

const OpenInput = z.strictObject({ host: Name, collector: Name, instanceId: Name, sessionId: Name });

const sessionEvent = async (context: ServerContext, sessionId: string, kind: "session.start" | "session.end"): Promise<SubstrateEvent | null> => {
	const found = await context.deps.ledger({ session_id: sessionId, kind, limit: 1 });
	return found[0] ?? null;
};

/** The newest snapshots the holder sent for this host and collector since the record was made. */
async function snapshotsOf(context: ServerContext, record: FeatureRecord<OpenSessionData>): Promise<string[][]> {
	const reports = await reportsOf(context, SNAPSHOT_REPORT, record.owner, record.createdAt, 50);
	return reports
		.filter((event) => event.payload["host"] === record.data.host && event.payload["collector"] === record.data.collector)
		.map((event) => (Array.isArray(event.payload["sessions"]) ? (event.payload["sessions"] as string[]) : []));
}

/** How many of the newest snapshots in a row omit the session. */
const misses = (snapshots: string[][], sessionId: string): number => {
	const seen = snapshots.findIndex((sessions) => sessions.includes(sessionId));
	return seen === -1 ? snapshots.length : seen;
};

const openSessions = feature<OpenSessionData>({
	id: OPEN,
	create: creation<OpenSessionData, z.infer<typeof OpenInput>>({
		role: "surface",
		input: OpenInput,
		key: (input) => input.sessionId,
		async guard(context) {
			const { input, actor } = context;
			if ((await liveLease(context, input.host, input.collector, actor.surface, input.instanceId)) === null) return "only the lease holder reports sessions";
			// A harness's own session is never ended for it: only one this collector named, on this host, under this surface.
			if (!isObserver(input.sessionId)) return "only a session the collector named itself is reconciled";
			const starts = await context.deps.ledger({ session_id: input.sessionId, kind: "session.start", limit: 500 });
			if (starts.length === 0 || starts.some((start) => writerOf(start) === null)) return "the ledger shows no session.start for this session";
			// Every start must agree, so a later start cannot claim another collector's session.
			if (!starts.every((start) => start.payload["runtime"] === input.collector && start.payload["host"] === input.host && start.payload["reporter"] === actor.surface)) {
				return "the session.start does not name this collector, host and surface";
			}
			return (await sessionEvent(context, input.sessionId, "session.end")) === null ? null : "the session has already ended";
		},
		async data(context) {
			const { input, deps } = context;
			const start = await sessionEvent(context, input.sessionId, "session.start");
			if (start === null) throw new Error("the session.start is not readable");
			return { host: input.host, collector: input.collector, sessionId: input.sessionId, startEventId: start.id, sessionSurface: start.surface, missedSnapshots: 0, lastSeenAt: deps.now().toISOString() };
		},
	}),
	actions: {
		miss: action<OpenSessionData, Record<string, never>>({
			from: ["open"],
			to: "suspect",
			role: "server",
			input: Empty,
			event: "collectors.session.suspect",
			async guard(context) {
				return misses(await snapshotsOf(context, context.record), context.record.data.sessionId) > 0 ? null : "the latest snapshot lists the session";
			},
			data: ({ record }) => ({ ...record.data, missedSnapshots: 1 }),
		}),
		seen: action<OpenSessionData, Record<string, never>>({
			from: ["suspect"],
			to: "open",
			role: "server",
			input: Empty,
			data: ({ record, deps }) => ({ ...record.data, missedSnapshots: 0, lastSeenAt: deps.now().toISOString() }),
		}),
		close: action<OpenSessionData, Record<string, never>>({
			from: ["suspect"],
			to: "closed",
			role: "owner",
			input: Empty,
			event: "collectors.session.closed",
			async guard(context) {
				const { record, actor } = context;
				if (!actor.isServer && !actor.isOperator) return "only the server or an operator closes a session";
				if (!actor.isOperator) {
					if ((await liveLease(context, record.data.host, record.data.collector, record.owner)) === null) return "no live lease, so nothing is closed";
					if (misses(await snapshotsOf(context, record), record.data.sessionId) < MISSES_TO_CLOSE) return `fewer than ${MISSES_TO_CLOSE} consecutive snapshots omit the session`;
				}
				return (await sessionEvent(context, record.data.sessionId, "session.end")) === null ? null : "the session.end has arrived";
			},
			async data(context) {
				const { record } = context;
				const { sessionId, sessionSurface } = record.data;
				await context.lock(`collectors:session:${sessionId}`, async () => {
					if ((await sessionEvent(context, sessionId, "session.end")) !== null) throw new Error("the session.end has arrived");
					await append(context, { surface: sessionSurface, kind: "session.end", session_id: sessionId, summary: "session closed by reconciliation", payload: { reconciled: true }, idempotency_key: `collectors.end.${sha256(sessionId).slice(0, 32)}` }, "server");
				});
				return record.data;
			},
		}),
		end: action<OpenSessionData, Record<string, never>>({
			from: ["open", "suspect"],
			to: "ended",
			role: "server",
			input: Empty,
			async guard(context) {
				const end = await sessionEvent(context, context.record.data.sessionId, "session.end");
				return end === null || end.payload["reconciled"] === true ? "the ledger holds no session.end of the session" : null;
			},
		}),
	},
	observe: {
		wants: (event) => event.kind === "session.end" || (event.action ?? event.payload["action"]) === SNAPSHOT_REPORT,
		async handle(event, context) {
			if (event.kind === "session.end") {
				if (event.session_id !== null && event.payload["reconciled"] !== true) await context.features.act(OPEN, event.session_id, "end", {});
				return;
			}
			const writer = writerOf(event);
			const { host, collector, instanceId } = event.payload;
			if (writer === null || writer === "server" || typeof host !== "string" || typeof collector !== "string" || typeof instanceId !== "string") return;
			if ((await liveLease(context, host, collector, writer, instanceId)) === null) return;
			for (const record of await all<OpenSessionData>(context, OPEN, { state: ["open", "suspect"], owner: writer })) {
				if (record.data.host !== host || record.data.collector !== collector) continue;
				const missed = misses(await snapshotsOf(context, record), record.data.sessionId);
				if (missed === 0) {
					if (record.state === "suspect") await context.features.act(OPEN, record.key, "seen", {});
					continue;
				}
				if (record.state === "open") await context.features.act(OPEN, record.key, "miss", {});
				if (missed >= MISSES_TO_CLOSE) await context.features.act(OPEN, record.key, "close", {});
			}
		},
	},
});

// ── 06 cross-source identity ─────────────────────────────────────────────────

export interface LinkData extends CollectorSessionLink {
	readonly reason?: string;
}

const LinkInput = z.strictObject({ observerSessionId: Name, nativeSessionId: Name });
interface Span {
	readonly sessionId: string;
	readonly surface: Surface;
	readonly repo: string;
	readonly branch: string | null;
	readonly from: number;
	readonly to: number;
}

/** Every session with events in the last day that names a repository, with the time it covers. */
async function spans(context: ServerContext): Promise<Map<string, Span>> {
	const since = new Date(context.deps.now().getTime() - 86_400_000).toISOString();
	const found = new Map<string, Span>();
	for (const event of await events(context, { since })) {
		const id = event.session_id;
		if (id === null || event.repo === null || id.startsWith("dataplane:") || writerOf(event) === null) continue;
		const at = Date.parse(event.ts);
		const span = found.get(id);
		if (span === undefined) found.set(id, { sessionId: id, surface: event.surface, repo: event.repo, branch: event.branch, from: at, to: at });
		else found.set(id, { ...span, from: Math.min(span.from, at), to: Math.max(span.to, at) });
	}
	return found;
}

function candidatesFor(observer: Span, sessions: ReadonlyMap<string, Span>): Span[] {
	return [...sessions.values()].filter(
		(other) => !isObserver(other.sessionId) && other.surface === observer.surface && other.repo === observer.repo && other.branch === observer.branch && other.from <= observer.to && other.to >= observer.from,
	);
}

const linkedTo = async (context: ServerContext, observerSessionId: string): Promise<boolean> =>
	(await all<LinkData>(context, LINK, { keyPrefix: `${observerSessionId}|`, state: "linked" })).length > 0;

const links = feature<LinkData>({
	id: LINK,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.surface,
	create: creation<LinkData, z.infer<typeof LinkInput>>({
		role: "server",
		input: LinkInput,
		key: (input) => `${input.observerSessionId}|${input.nativeSessionId}`,
		async guard(context) {
			const sessions = await spans(context);
			const observer = sessions.get(context.input.observerSessionId);
			if (observer === undefined || !isObserver(observer.sessionId)) return "no observer session of that id";
			return candidatesFor(observer, sessions).some((other) => other.sessionId === context.input.nativeSessionId) ? null : "the sessions do not overlap in one surface, repository and branch";
		},
		async data(context) {
			const sessions = await spans(context);
			const observer = sessions.get(context.input.observerSessionId);
			const candidates = observer === undefined ? [] : candidatesFor(observer, sessions);
			const native = candidates.find((other) => other.sessionId === context.input.nativeSessionId);
			if (observer === undefined || native === undefined) throw new Error("the pair is no longer readable");
			return { ...context.input, surface: observer.surface, repo: observer.repo, branch: observer.branch, overlapSeconds: Math.round((Math.min(observer.to, native.to) - Math.max(observer.from, native.from)) / 1000), candidates: candidates.length };
		},
	}),
	actions: {
		link: action<LinkData, Record<string, never>>({
			from: ["proposed"],
			to: "linked",
			role: "surface",
			input: Empty,
			event: "collectors.session.linked",
			lock: ({ record }) => `collectors:link:${record.data.observerSessionId}`,
			async guard(context) {
				const { record, actor } = context;
				const denied = surfaceOrOperator(actor, record.data.surface);
				if (denied !== null) return denied;
				if (await linkedTo(context, record.data.observerSessionId)) return "the observer session is already linked";
				if (!actor.isServer) return null;
				const sessions = await spans(context);
				const observer = sessions.get(record.data.observerSessionId);
				const candidates = observer === undefined ? [] : candidatesFor(observer, sessions);
				return candidates.length === 1 && candidates[0]?.sessionId === record.data.nativeSessionId ? null : `${candidates.length} native sessions overlap, so the owner must confirm one`;
			},
		}),
		reject: action<LinkData, { reason: string }>({
			from: ["proposed"],
			to: "rejected",
			role: "surface",
			input: z.strictObject({ reason: Reason }),
			guard: ({ record, actor }) => surfaceOrOperator(actor, record.data.surface),
			data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
		}),
		unlink: action<LinkData, Record<string, never>>({ from: ["linked"], to: "unlinked", role: "operator", input: Empty, event: "collectors.session.unlinked" }),
		restore: action<LinkData, { reason: string }>({
			from: ["unlinked"],
			to: "linked",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			event: "collectors.session.linked",
			guard: async (context) => ((await linkedTo(context, context.record.data.observerSessionId)) ? "the observer session is already linked" : null),
			data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
		}),
	},
	queries: {
		events: query<{ sessionId: string }>({
			role: "surface",
			input: z.strictObject({ sessionId: Name }),
			async run(context) {
				const { sessionId } = context.input;
				const linked = await all<LinkData>(context, LINK, { state: "linked" });
				const ids = new Set([sessionId]);
				for (const { data } of linked) {
					if (surfaceOrOperator(context.actor, data.surface) !== null) continue;
					if (data.observerSessionId === sessionId) ids.add(data.nativeSessionId);
					if (data.nativeSessionId === sessionId) ids.add(data.observerSessionId);
				}
				const found = await Promise.all([...ids].map((id) => context.deps.ledger({ session_id: id, limit: 200 })));
				return { sessions: [...ids], events: found.flat().sort((a, b) => a.ts.localeCompare(b.ts)) };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			const sessions = await spans(context);
			for (const observer of sessions.values()) {
				if (!isObserver(observer.sessionId) || (await linkedTo(context, observer.sessionId))) continue;
				const candidates = candidatesFor(observer, sessions);
				for (const native of candidates) {
					const made = await context.features.create<LinkData>(LINK, { observerSessionId: observer.sessionId, nativeSessionId: native.sessionId });
					if (made.ok && candidates.length === 1) await context.features.act(LINK, made.record.key, "link", {});
				}
			}
		},
	},
});

// ── 07 commit gaps ───────────────────────────────────────────────────────────

export interface GapData extends CollectorCommitGap {
	readonly actor: "agent" | "human";
	readonly reason?: string;
}

const GapInput = z.strictObject({
	repo: RepoName,
	sha: z.string().regex(/^[0-9a-f]{40}$/),
	branch: z.string().max(200),
	committedAt: Iso,
	subject: z.string().max(400),
	files: z.array(z.string().max(512)).max(50),
	filesTruncated: z.boolean(),
	actor: z.enum(["agent", "human"]).default("human"),
});

/** The ledger's commit of the record's sha; throws when the window cannot be read to its end. */
async function commitOf(context: ServerContext, data: GapData): Promise<SubstrateEvent | null> {
	const since = new Date(Date.parse(data.committedAt) - 3_600_000).toISOString();
	const found = await events(context, { repo: data.repo, kind: "commit", since });
	// The post-commit hook records the short sha.
	const match = found.find((event) => {
		const sha = event.payload["sha"];
		return typeof sha === "string" && sha.length >= 7 && data.sha.startsWith(sha);
	});
	if (match !== undefined) return match;
	if (found.length >= WALK_MAX) throw new Error("the ledger read was truncated");
	return null;
}

const gaps = feature<GapData>({
	id: GAP,
	create: creation<GapData, z.infer<typeof GapInput>>({
		role: "surface",
		input: GapInput,
		key: (input) => `${input.repo}|${input.sha}`,
		repo: (input) => input.repo,
		data: ({ input }) => input,
	}),
	actions: {
		miss: action<GapData, Record<string, never>>({
			from: ["listed"],
			to: "missing",
			role: "server",
			input: Empty,
			event: "collectors.commit.missing",
			guard: async (context) => ((await commitOf(context, context.record.data)) === null ? null : "the ledger holds the commit"),
		}),
		present: action<GapData, Record<string, never>>({
			from: ["listed", "missing"],
			to: "present",
			role: "server",
			input: Empty,
			guard: async (context) => ((await commitOf(context, context.record.data)) === null ? "the ledger does not hold the commit" : null),
		}),
		backfill: action<GapData, Record<string, never>>({
			from: ["missing"],
			to: "backfilled",
			role: "owner",
			input: Empty,
			event: "collectors.commit.backfilled",
			async data(context) {
				const { record } = context;
				const { data } = record;
				await context.lock(`collectors:commit:${record.key}`, async () => {
					if ((await commitOf(context, data)) !== null) throw new Error("the ledger holds the commit already");
					await append(
						context,
						{
							surface: record.owner,
							actor: data.actor,
							kind: "commit",
							repo: data.repo,
							branch: data.branch,
							ts: data.committedAt,
							summary: `commit ${data.sha.slice(0, 7)} ${data.subject}`,
							payload: { sha: data.sha, files: data.files, backfilled: true },
							idempotency_key: `collectors.commit.${data.sha}`,
						},
						record.owner,
					);
				});
				return data;
			},
		}),
		dismiss: action<GapData, { reason: string }>({
			from: ["missing"],
			to: "dismissed",
			role: "owner",
			input: z.strictObject({ reason: Reason }),
			data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for (const record of await all<GapData>(context, GAP, { state: ["listed", "missing"] })) {
				const present = await context.features.act(GAP, record.key, "present", {});
				if (present.ok) continue;
				await context.features.act(GAP, record.key, record.state === "listed" ? "miss" : "backfill", {});
			}
		},
	},
});

// ── 08 duplicate captures ────────────────────────────────────────────────────

/** Payload fields that name a source position: excluded from the fingerprint, and telling apart when they differ. */
const POSITION_FIELDS = ["tool_call_id", "offset", "source_position", IDEMPOTENCY_PAYLOAD_KEY];

export function fingerprintOf(event: SubstrateEvent): string {
	const payload = Object.fromEntries(Object.entries(event.payload).filter(([key]) => key !== WRITER_FIELD && !POSITION_FIELDS.includes(key)));
	return sha256(canonicalJson([event.surface, event.session_id, event.kind, event.ts, event.summary, payload]));
}

const differs = (rows: readonly SubstrateEvent[]): boolean =>
	POSITION_FIELDS.some((field) => new Set(rows.flatMap((event) => (event.payload[field] === undefined ? [] : [String(event.payload[field])]))).size > 1);

export interface DuplicateData extends CollectorDuplicateGroup {
	readonly ts: string;
	readonly sessionId: string | null;
	readonly reason?: string;
}

const DuplicateInput = z.strictObject({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/), ts: Iso, eventIds: z.array(Name).min(2).max(100) });

async function rowsOf(context: ServerContext, ts: string, ids: readonly string[]): Promise<SubstrateEvent[]> {
	const found = await events(context, { since: ts, until: ts });
	return found.filter((event) => ids.includes(event.id));
}

/** Records a group of rows with one fingerprint and adjudicates it; a further copy of a confirmed group is added to it. */
async function adjudicate(context: ServerContext, fingerprint: string, rows: readonly SubstrateEvent[]): Promise<void> {
	const first = rows[0];
	if (first === undefined || rows.length < 2) return;
	const made = await context.features.create<DuplicateData>(DUPLICATE, { fingerprint, ts: first.ts, eventIds: rows.slice(0, 100).map((event) => event.id) });
	if (!made.ok) return;
	if (made.record.state === "candidate") {
		await context.features.act(DUPLICATE, made.record.key, differs(rows) ? "distinguish" : "confirm", {});
	} else if (made.record.state === "confirmed") {
		const known = new Set(made.record.data.eventIds);
		const eventIds = rows.flatMap((event) => (known.has(event.id) ? [] : [event.id])).slice(0, 100);
		if (eventIds.length > 0) await context.features.act(DUPLICATE, made.record.key, "extend", { eventIds });
	}
}

const duplicates = feature<DuplicateData>({
	id: DUPLICATE,
	read: "surface",
	create: creation<DuplicateData, z.infer<typeof DuplicateInput>>({
		role: "server",
		input: DuplicateInput,
		key: (input) => input.fingerprint,
		async data(context) {
			const rows = await rowsOf(context, context.input.ts, context.input.eventIds);
			const first = rows.at(-1);
			if (rows.length < 2 || first === undefined || rows.some((row) => fingerprintOf(row) !== context.input.fingerprint)) throw new Error("the rows do not share one fingerprint");
			const collector = first.payload["collector"];
			return { ts: first.ts, sessionId: first.session_id, fingerprint: context.input.fingerprint, eventIds: rows.map((event) => event.id), keptEventId: first.id, collector: typeof collector === "string" ? collector : first.surface };
		},
	}),
	actions: {
		confirm: action<DuplicateData, Record<string, never>>({
			from: ["candidate"],
			to: "confirmed",
			role: "operator",
			input: Empty,
			event: "collectors.duplicate.confirmed",
			async guard(context) {
				if (context.actor.isOperator) return null;
				return differs(await rowsOf(context, context.record.data.ts, context.record.data.eventIds)) ? "a source position or tool call id differs" : null;
			},
		}),
		extend: action<DuplicateData, { eventIds: string[] }>({
			from: ["confirmed"],
			to: "confirmed",
			role: "server",
			input: z.strictObject({ eventIds: z.array(Name).min(1).max(100) }),
			event: "collectors.duplicate.confirmed",
			repeat: "move",
			async guard(context) {
				const { data } = context.record;
				const rows = await rowsOf(context, data.ts, [...data.eventIds, ...context.input.eventIds]);
				const added = rows.filter((row) => context.input.eventIds.includes(row.id));
				return added.length > 0 && added.every((row) => fingerprintOf(row) === data.fingerprint) && !differs(rows) ? null : "the rows are not further copies of the group";
			},
			data: ({ record, input }) => ({ ...record.data, eventIds: [...new Set([...record.data.eventIds, ...input.eventIds])] }),
		}),
		distinguish: action<DuplicateData, Record<string, never>>({
			from: ["candidate"],
			to: "distinct",
			role: "server",
			input: Empty,
			guard: async (context) => (differs(await rowsOf(context, context.record.data.ts, context.record.data.eventIds)) ? null : "no source position or tool call id differs"),
		}),
		restore: action<DuplicateData, { reason: string }>({
			from: ["confirmed"],
			to: "restored",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			event: "collectors.duplicate.restored",
			data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
		}),
		override: action<DuplicateData, { reason: string }>({
			from: ["distinct"],
			to: "confirmed",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			event: "collectors.duplicate.confirmed",
			data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			const since = new Date(context.deps.now().getTime() - 86_400_000).toISOString();
			const groups = new Map<string, SubstrateEvent[]>();
			for (const event of await events(context, { since })) {
				if (event.session_id?.startsWith("dataplane:") === true || !(SURFACES as readonly string[]).includes(event.surface)) continue;
				const print = fingerprintOf(event);
				const group = groups.get(print);
				if (group === undefined) groups.set(print, [event]);
				else group.push(event);
			}
			for (const [fingerprint, rows] of groups) await adjudicate(context, fingerprint, rows);
		},
	},
	// The sweep reads a day of event time; a line backfilled with an older one is judged as it is stored.
	observe: {
		wants: (event) => event.session_id?.startsWith("dataplane:") !== true && (SURFACES as readonly string[]).includes(event.surface) && Date.now() - Date.parse(event.ts) > 82_800_000,
		async handle(event, context) {
			const print = fingerprintOf(event);
			const rows = await events(context, { since: event.ts, until: event.ts });
			await adjudicate(context, print, rows.filter((row) => fingerprintOf(row) === print));
		},
	},
});

/** The event ids readers skip: every confirmed duplicate but the kept row. */
export async function suppressedEventIds(features: Pick<FeatureApi, "list">): Promise<Set<string>> {
	const suppressed = new Set<string>();
	let after: Pick<FeatureRecord, "updatedAt" | "key"> | undefined;
	for (;;) {
		const page = await features.list<DuplicateData>(DUPLICATE, { state: "confirmed", limit: 500, ...(after === undefined ? {} : { after }) });
		for (const { data } of page) for (const id of data.eventIds) if (id !== data.keptEventId) suppressed.add(id);
		if (page.length < 500) return suppressed;
		after = page.at(-1);
	}
}

/** `rows` without the suppressed duplicates; every row when the suppression records cannot be read. */
export async function withoutSuppressed<E extends { readonly id: string }>(features: Pick<FeatureApi, "list">, rows: readonly E[]): Promise<readonly E[]> {
	try {
		const suppressed = await suppressedEventIds(features);
		return suppressed.size === 0 ? rows : rows.filter((row) => !suppressed.has(row.id));
	} catch {
		return rows;
	}
}

export const sessionModules: readonly FeatureModule[] = [openSessions, links, gaps, duplicates];
