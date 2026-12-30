/** Shadow grants (CF-SESSIONS-01), the gap-free follow cursor (02) and the observed-session notice (03). */
import { z } from "zod";
import { scopeRepoId } from "../../../event.ts";
import { redact } from "../../../redact.ts";
import { SHADOW_WINDOW, shadowAllowed, shadowLimit, shadowPage, type ShadowEvent } from "../../../session-shadow.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { action, creation, feature, query, walkLedger, walkRecords, writerOf, type CreateContext, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { actsFor, DAY_MS, Empty, findEvent, isSurfaceItself, IsoInput, Id, keyPart, RepoName, SessionId, SESSION_WALK_MAX, Short, SurfaceName, text } from "./shared.ts";

const GRANT = "CF-SESSIONS-01";
const FOLLOW = "CF-SESSIONS-02";
const NOTICE = "CF-SESSIONS-03";

// CF-SESSIONS-01 -------------------------------------------------------------

export interface GrantData {
	readonly targetSurface: Surface;
	readonly grantee: Surface;
	readonly repo: string;
	readonly reason: string;
	readonly expiresAt: string;
	readonly decidedBy?: string;
	readonly revokedBy?: string;
	readonly revokeReason?: string;
	readonly revokedAt?: string;
}

const GrantInput = z.strictObject({
	target_surface: SurfaceName,
	/** Only an operator names a grantee other than itself. */
	grantee: SurfaceName.optional(),
	repo: RepoName,
	reason: Short,
	expires_at: IsoInput,
	request_id: z.string().min(1).max(64).regex(/^[A-Za-z0-9._:-]+$/),
});
type GrantInput = z.infer<typeof GrantInput>;

const grantPrefix = (grantee: Surface, target: Surface, repo: string): string => `${grantee}|${target}|${keyPart(scopeRepoId(repo))}|`;

const expired = (context: ServerContext, iso: string): boolean => context.deps.now().getTime() >= Date.parse(iso);

/**
 * Whether a stored grant lets `grantee` read `target`'s sessions in `repo` now. The stored expiry is checked here, so a
 * grant the sweep has not moved is already refused; a store that cannot answer refuses.
 */
export async function shadowGrantAllows(context: ServerContext, grantee: Surface, target: Surface, repo: string): Promise<boolean> {
	try {
		for await (const record of walkRecords<GrantData>(context, GRANT, { state: "active", keyPrefix: grantPrefix(grantee, target, repo) })) {
			if (!expired(context, record.data.expiresAt)) return true;
		}
		return false;
	} catch {
		return false;
	}
}

const grants = feature<GrantData>({
	id: GRANT,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.grantee || actor.surface === record.data.targetSurface,
	create: creation<GrantData, GrantInput>({
		role: "surface",
		input: GrantInput,
		event: "sessions.shadow.requested",
		key: (input, actor) => `${grantPrefix(input.grantee ?? actor.surface, input.target_surface, input.repo)}${input.request_id}`,
		repo: (input) => scopeRepoId(input.repo),
		guard(context) {
			const { input, actor } = context;
			if (input.grantee !== undefined && !actsFor(actor, input.grantee)) return "a surface requests a grant only for itself";
			return expired(context, input.expires_at) ? "the grant would already have expired" : null;
		},
		data: ({ input, actor }) => ({ targetSurface: input.target_surface, grantee: input.grantee ?? actor.surface, repo: scopeRepoId(input.repo), reason: input.reason, expiresAt: new Date(input.expires_at).toISOString() }),
	}),
	actions: {
		approve: action<GrantData, { expires_at?: string | undefined }>({
			from: ["requested"],
			to: "active",
			role: "operator",
			input: z.strictObject({ expires_at: IsoInput.optional() }),
			event: "sessions.shadow.granted",
			guard(context) {
				const { record, actor, input } = context;
				if (actor.surface === record.data.grantee) return "the grantee may not approve its own grant";
				return expired(context, input.expires_at ?? record.data.expiresAt) ? "approval needs an expiry in the future" : null;
			},
			data: ({ record, actor, input }) => ({ ...record.data, expiresAt: new Date(input.expires_at ?? record.data.expiresAt).toISOString(), decidedBy: actor.surface }),
		}),
		deny: action<GrantData, Record<string, never>>({
			from: ["requested"],
			to: "denied",
			role: "operator",
			input: Empty,
			event: "sessions.shadow.denied",
			data: ({ record, actor }) => ({ ...record.data, decidedBy: actor.surface }),
		}),
		revoke: action<GrantData, { reason: string }>({
			from: ["active"],
			to: "revoked",
			role: "surface",
			input: z.strictObject({ reason: Short }),
			event: "sessions.shadow.revoked",
			guard: ({ record, actor }) => (actsFor(actor, record.data.targetSurface) ? null : "only an operator or the target surface may revoke"),
			data: ({ record, actor, input, deps }) => ({ ...record.data, revokedBy: actor.surface, revokeReason: input.reason, revokedAt: deps.now().toISOString() }),
		}),
		expire: action<GrantData, Record<string, never>>({
			from: ["active", "requested"],
			to: "expired",
			role: "server",
			input: Empty,
			event: "sessions.shadow.expired",
			guard: (context) => (expired(context, context.record.data.expiresAt) ? null : "the stored expiry has not passed"),
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for await (const record of walkRecords<GrantData>(context, GRANT, { state: ["active", "requested"] })) {
				if (expired(context, record.data.expiresAt)) await context.features.act(GRANT, record.key, "expire");
			}
		},
	},
});

// CF-SESSIONS-02 -------------------------------------------------------------

export interface FollowData {
	readonly kind: "follow" | "page";
	readonly targetSessionId: string;
	readonly targetSurface: Surface;
	readonly observer: Surface;
	readonly repo: string;
	/** 0 for the follow itself; page `n` starts after page `n - 1`. */
	readonly ordinal: number;
	readonly lastEventId: string | null;
	readonly delivered: number;
	readonly events: readonly ShadowEvent[];
}

const FollowInput = z.strictObject({ target_session_id: SessionId, page: z.number().int().min(1).optional(), limit: z.number().int().min(1).max(100).optional() });
type FollowInput = z.infer<typeof FollowInput>;

export const followKey = (observer: Surface, target: string): string => `${observer}|${keyPart(target)}`;

export interface Access {
	readonly targetSurface: Surface;
	readonly repo: string;
}

/** The shadow read's gates: shadowing on, the target live in a granted repository, the grant in force. Throws when the registry cannot answer. */
export async function followAccess(context: ServerContext, observer: Surface, target: string): Promise<Access | null> {
	const judge = await followJudge(context, observer);
	return judge === null ? null : judge(target);
}

/**
 * `followAccess` for several targets of one observer: the registry is read once, here, and every target is judged against
 * that snapshot. Null when no target can pass; throws when the registry cannot answer.
 */
export async function followJudge(context: ServerContext, observer: Surface): Promise<((target: string) => Promise<Access | null>) | null> {
	const { substrate, config } = context.deps;
	if (!config.sessionShadow.enabled) return null;
	const registry = await substrate.sessionRegistrySnapshot({ repo: null }, observer);
	if (!registry.ok) return null;
	if (registry.snapshot.degraded) throw new Error("the session registry could not answer");
	const { entries } = registry.snapshot;
	return async (target) => {
		const live = entries.find((entry) => entry.session_id === target);
		if (live === undefined || live.surface === null || live.repo === null) return null;
		if ((await substrate.scopedRepoRefusal("session_shadow_read", observer, live.repo, false)) !== null) return null;
		const allowed = shadowAllowed(config.sessionShadow.seed, observer, live.surface, live.repo) || (await shadowGrantAllows(context, observer, live.surface, live.repo));
		return allowed ? { targetSurface: live.surface, repo: live.repo } : null;
	};
}

/** The newest page of a follow, found by probing its ordinals. */
async function headPage(context: ServerContext, root: string): Promise<FeatureRecord<FollowData> | null> {
	const page = (n: number) => context.features.get<FollowData>(FOLLOW, `${root}|${n}`);
	let found = await page(1);
	if (found === null) return null;
	let low = 1;
	let high = 2;
	for (let next = await page(high); next !== null; next = await page(high)) {
		found = next;
		low = high;
		high *= 2;
	}
	while (high - low > 1) {
		const middle = Math.floor((low + high) / 2);
		const next = await page(middle);
		if (next === null) high = middle;
		else {
			found = next;
			low = middle;
		}
	}
	return found;
}

/** The session's events newer than `cursor`, oldest first. Throws when the ledger cannot be read back to the cursor. */
async function eventsAfter(context: ServerContext, sessionId: string, cursor: string | null): Promise<SubstrateEvent[]> {
	const newer: SubstrateEvent[] = [];
	for await (const event of walkLedger(context.deps, { session_id: sessionId }, SESSION_WALK_MAX)) {
		if (event.id === cursor) return newer.reverse();
		newer.push(event);
	}
	if (cursor !== null) throw new Error("the ledger did not reach the stored cursor; nothing was delivered");
	return newer.reverse();
}

/** Whether the cursor has fallen out of the newest window a shadow read pages. */
async function beyondWindow(context: ServerContext, sessionId: string, cursor: string | null): Promise<boolean> {
	if (cursor === null) return false;
	let seen = 0;
	for await (const event of walkLedger(context.deps, { session_id: sessionId }, SHADOW_WINDOW)) {
		if (event.id === cursor) return false;
		seen += 1;
	}
	return seen >= SHADOW_WINDOW;
}

/** Tells the watched session it is observed; false when the note was not stored, so nothing may be read. */
export async function noteObserved(context: ServerContext, observer: Surface, target: string, access: Access): Promise<boolean> {
	if (observer === access.targetSurface) return true;
	const now = context.deps.now().getTime();
	// One note per five minutes, whether or not the ledger deduplicates idempotency keys.
	const recent = await findEvent(context.deps, { session_id: target, action: "session.shadow-observed", since: new Date(now - 300_000).toISOString() }, (event) => writerOf(event) === "server" && text(event, "observer") === observer);
	if (recent !== null) return true;
	const window = Math.floor(now / 300_000);
	const noted = await context.deps.substrate.emit(
		{
			surface: observer,
			kind: "note",
			summary: `session observed by ${observer}`,
			session_id: target,
			repo: access.repo,
			payload: { action: "session.shadow-observed", observer, target_surface: access.targetSurface, repo: access.repo },
			idempotency_key: `shadow-observed.${keyPart(observer, target)}.${window}`,
		},
		{ writer: "server" },
	);
	return noted.stored;
}

interface Page extends Access {
	readonly ordinal: number;
	readonly events: readonly ShadowEvent[];
	readonly next: string;
}

const pending = new WeakMap<object, Page | Access>();

const follows = feature<FollowData>({
	id: FOLLOW,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.observer,
	create: creation<FollowData, FollowInput>({
		role: "surface",
		input: FollowInput,
		key: (input, actor) => `${followKey(actor.surface, input.target_session_id)}${input.page === undefined ? "" : `|${input.page}`}`,
		lock: ({ input, actor }) => `sessions.follow:${followKey(actor.surface, input.target_session_id)}`,
		async guard(context: CreateContext<FollowInput>) {
			const { input, actor } = context;
			const target = input.target_session_id;
			const access = await followAccess(context, actor.surface, target);
			if (access === null) return "not-found";
			if (input.page === undefined) {
				pending.set(context, access);
				return null;
			}
			const root = followKey(actor.surface, target);
			const follow = await context.features.get<FollowData>(FOLLOW, root);
			if (follow === null) return "open the follow first";
			if (follow.state === "closed") return "the follow is closed";
			const head = await headPage(context, root);
			const ordinal = (head?.data.ordinal ?? 0) + 1;
			if (input.page !== ordinal) return `the next page is ${ordinal}`;
			const cursor = head?.data.lastEventId ?? null;
			// The notes this follow itself causes are not the target's activity.
			const newer = (await eventsAfter(context, target, cursor)).filter((event) => !(text(event, "observer") === actor.surface && text(event, "action") === "session.shadow-observed"));
			const page = shadowPage(newer, undefined, shadowLimit(input.limit), redact);
			if (page.next === null) return "no new events";
			if (!(await noteObserved(context, actor.surface, target, access))) return "the observation could not be recorded, so nothing was read";
			if (newer.length >= SHADOW_WINDOW && follow.state === "following") await context.features.act(FOLLOW, root, "gap");
			pending.set(context, { ...access, ordinal, events: page.events, next: page.next });
			return null;
		},
		data(context) {
			const { input, actor } = context;
			const found = pending.get(context);
			if (found === undefined) throw new Error("the follow guard did not run");
			const base = { targetSessionId: input.target_session_id, targetSurface: found.targetSurface, observer: actor.surface, repo: found.repo };
			return "ordinal" in found
				? { ...base, kind: "page" as const, ordinal: found.ordinal, lastEventId: found.next, delivered: found.events.length, events: found.events }
				: { ...base, kind: "follow" as const, ordinal: 0, lastEventId: null, delivered: 0, events: [] };
		},
		async effect(context) {
			const { record, actor } = context;
			if (record.data.kind === "page") {
				await context.features.act(FOLLOW, followKey(actor.surface, record.data.targetSessionId), "recover");
				return;
			}
			await context.deps.substrate.emit(
				{ surface: actor.surface, kind: "note", summary: `${FOLLOW} opened`, session_id: `dataplane:${FOLLOW}:${record.key}`, repo: record.data.repo, payload: { action: "sessions.follow.opened", feature: FOLLOW, key: record.key } },
				{ writer: "server" },
			);
		},
	}),
	actions: {
		gap: action<FollowData, Record<string, never>>({
			from: ["following"],
			to: "gapped",
			role: "server",
			input: Empty,
			event: "sessions.follow.gapped",
			async guard(context) {
				const head = await headPage(context, context.record.key);
				return (await beyondWindow(context, context.record.data.targetSessionId, head?.data.lastEventId ?? null)) ? null : "the cursor is still inside the read window";
			},
		}),
		recover: action<FollowData, Record<string, never>>({
			from: ["gapped"],
			to: "following",
			role: "server",
			input: Empty,
			event: "sessions.follow.recovered",
			async guard(context) {
				const head = await headPage(context, context.record.key);
				return (await beyondWindow(context, context.record.data.targetSessionId, head?.data.lastEventId ?? null)) ? "events between the cursor and the window are still undelivered" : null;
			},
			async data(context) {
				const head = await headPage(context, context.record.key);
				return { ...context.record.data, lastEventId: head?.data.lastEventId ?? null };
			},
		}),
		close: action<FollowData, Record<string, never>>({
			from: ["following"],
			to: "closed",
			role: "surface",
			input: Empty,
			event: "sessions.follow.closed",
			async guard(context) {
				const { record, actor } = context;
				if (record.data.kind !== "follow" || !isSurfaceItself(actor, record.data.observer)) return "only the observer closes its follow";
				return (await followAccess(context, record.data.observer, record.data.targetSessionId)) === null ? null : "the target is live and the grant is active";
			},
		}),
		"close-gapped": action<FollowData, Record<string, never>>({
			from: ["gapped"],
			to: "closed",
			role: "surface",
			input: Empty,
			event: "sessions.follow.closed",
			async guard(context) {
				const { record, actor, deps } = context;
				if (!isSurfaceItself(actor, record.data.observer)) return "only the observer closes its follow";
				const { observer, targetSurface, repo } = record.data;
				const active = shadowAllowed(deps.config.sessionShadow.seed, observer, targetSurface, repo) || (await shadowGrantAllows(context, observer, targetSurface, repo));
				return active ? "the grant is still active" : null;
			},
		}),
	},
	queries: {
		next_page: query<{ target_session_id: string }>({
			role: "surface",
			input: z.strictObject({ target_session_id: SessionId }),
			async run(context) {
				const head = await headPage(context, followKey(context.actor.surface, context.input.target_session_id));
				return { page: (head?.data.ordinal ?? 0) + 1, cursor: head?.data.lastEventId ?? null };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for await (const record of walkRecords<FollowData>(context, FOLLOW, { state: ["following", "gapped"] })) {
				if (record.data.kind === "follow") await context.features.act(FOLLOW, record.key, record.state === "gapped" ? "close-gapped" : "close");
			}
		},
	},
});

// CF-SESSIONS-03 -------------------------------------------------------------

export interface NoticeData {
	readonly targetSessionId: string;
	/** The watched surface; the only one that reads and acknowledges. */
	readonly surface: Surface;
	readonly observer: string;
	readonly repo: string;
	readonly sourceEventId: string;
	readonly observedAt: string;
	readonly deliveredAt?: string;
}

const NoticeInput = z.strictObject({ event_id: Id, session_id: SessionId, surface: SurfaceName, observer: SurfaceName, repo: z.string().max(200), observed_at: IsoInput });
type NoticeInput = z.infer<typeof NoticeInput>;

const noticePrefix = (sessionId: string): string => `${keyPart(sessionId)}|`;

async function sessionEnded(context: ServerContext, sessionId: string, surface: Surface): Promise<boolean> {
	return (await findEvent(context.deps, { session_id: sessionId, kind: "session.end" }, (event) => writerOf(event) === "server" || writerOf(event) === surface)) !== null;
}

/** Whether an undelivered notice's session has expired: a day old and no longer in an answering registry. */
async function sessionGone(context: ServerContext, data: NoticeData): Promise<boolean> {
	if (context.deps.now().getTime() - Date.parse(data.observedAt) < DAY_MS) return false;
	const registry = await context.deps.substrate.sessionRegistrySnapshot({ repo: data.repo }, data.surface);
	return registry.ok && !registry.snapshot.degraded && !registry.snapshot.entries.some((entry) => entry.session_id === data.targetSessionId);
}

/**
 * The observation lines a brief or session context of `sessionId` carries, moving each carried pending notice to
 * delivered. A store that cannot answer adds nothing and leaves the notices pending.
 */
export async function observationLines(context: ServerContext, surface: Surface, sessionId: string): Promise<string[]> {
	// One line per observer: a follow opens a notice every few minutes.
	const observers = new Map<string, { count: number; last: string }>();
	try {
		for await (const record of walkRecords<NoticeData>(context, NOTICE, { state: ["pending", "delivered"], keyPrefix: noticePrefix(sessionId) })) {
			if (record.data.surface !== surface) continue;
			const { observer, observedAt } = record.data;
			const seen = observers.get(observer);
			if (seen === undefined) observers.set(observer, { count: 1, last: observedAt });
			else {
				seen.count += 1;
				if (observedAt > seen.last) seen.last = observedAt;
			}
			if (record.state === "pending") await context.features.act(NOTICE, record.key, "deliver");
		}
	} catch {
		return [];
	}
	return [...observers].map(([observer, { count, last }]) => `Your session was observed by ${observer} ${count === 1 ? "at" : `${count} times, last at`} ${last}.`);
}

async function lapse(context: ServerContext, record: FeatureRecord<NoticeData>): Promise<void> {
	await context.features.act(NOTICE, record.key, "lapse");
}

const notices = feature<NoticeData>({
	id: NOTICE,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.surface,
	create: creation<NoticeData, NoticeInput>({
		role: "server",
		input: NoticeInput,
		event: "sessions.observation.pending",
		key: (input) => `${noticePrefix(input.session_id)}${input.event_id}`,
		data: ({ input }) => ({ targetSessionId: input.session_id, surface: input.surface, observer: input.observer, repo: input.repo, sourceEventId: input.event_id, observedAt: input.observed_at }),
	}),
	actions: {
		deliver: action<NoticeData, Record<string, never>>({
			from: ["pending"],
			to: "delivered",
			role: "server",
			input: Empty,
			event: "sessions.observation.delivered",
			data: ({ record, deps }) => ({ ...record.data, deliveredAt: deps.now().toISOString() }),
		}),
		acknowledge: action<NoticeData, Record<string, never>>({
			from: ["delivered"],
			to: "acknowledged",
			role: "surface",
			input: Empty,
			event: "sessions.observation.acknowledged",
			guard: ({ record, actor }) => (isSurfaceItself(actor, record.data.surface) ? null : "only the watched surface acknowledges"),
		}),
		lapse: action<NoticeData, Record<string, never>>({
			from: ["pending", "delivered"],
			to: "lapsed",
			role: "server",
			input: Empty,
			event: "sessions.observation.lapsed",
			async guard(context) {
				const { data } = context.record;
				if (await sessionEnded(context, data.targetSessionId, data.surface)) return null;
				return context.record.state === "pending" && (await sessionGone(context, data)) ? null : "the session has neither ended nor expired";
			},
		}),
	},
	observe: {
		wants: (event) => event.kind === "session.end" || event.payload["action"] === "session.shadow-observed",
		async handle(event, context) {
			if (event.session_id === null) return;
			if (event.kind === "session.end") {
				for await (const record of walkRecords<NoticeData>(context, NOTICE, { state: ["pending", "delivered"], keyPrefix: noticePrefix(event.session_id) })) await lapse(context, record);
				return;
			}
			// The server opens notices only from its own observation notes.
			if (writerOf(event) !== "server") return;
			const surface = SurfaceName.safeParse(text(event, "target_surface"));
			const observer = SurfaceName.safeParse(text(event, "observer"));
			if (!surface.success || !observer.success) return;
			await context.features.create(NOTICE, { event_id: event.id, session_id: event.session_id, surface: surface.data, observer: observer.data, repo: text(event, "repo") ?? "", observed_at: event.ts });
		},
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for await (const record of walkRecords<NoticeData>(context, NOTICE, { state: ["pending", "delivered"] })) await lapse(context, record);
		},
	},
});

export const shadowModules: readonly FeatureModule[] = [grants, follows, notices];
